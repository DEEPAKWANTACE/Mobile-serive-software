import {
  roundMoney,
  SALES_PAY_MODE_LABELS,
  salesLineAmounts,
  salesReturnShare,
  type Paginated,
  type SalesBillingProduct,
  type SalesBillingSearch,
  type SalesCancelData,
  type SalesCategory,
  type SalesInvoiceData,
  type SalesInvoiceDto,
  type SalesInvoiceListItem,
  type SalesInvoiceQuery,
  type SalesReceiptData,
  type SalesReturnData,
  type SalesReturnListItem,
  type SalesReturnQuery,
  type SalesShop,
} from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { optionalBusinessRange } from '../../lib/business-date.ts';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import { addPhones, assertCan, audit, lockRow, moveStock, nextSeriesNumber, pieceCost, restockPhone, seesCost, sum, viewBranch, workBranch, type Tx, type Actor } from './core.ts';
import { productSearch, productSelect, stockMap, toProductDto, usedPhoneProduct } from './products.service.ts';
import { branchSettings, salesSettings } from './settings.service.ts';

const rupees = (n: number) => `₹${n.toFixed(2)}`;
const label = (p: { code: string; name: string }) => `${p.name} (${p.code})`;

// ─── Finding products and customers ─────────────────────────────────────────

export async function searchForBilling(q: SalesBillingSearch, actor: Actor): Promise<SalesBillingProduct[]> {
  const branchId = await workBranch(actor, q.branchId);
  const { costMethod } = await salesSettings();
  const rows = await prisma.salesProduct.findMany({
    where: { isActive: true, ...(q.category && { category: q.category }), AND: productSearch(q.search) },
    select: { ...productSelect, units: { where: { branchId, status: 'IN_STOCK' }, select: { id: true, imei1: true, imei2: true, sellingPrice: true }, orderBy: { createdAt: 'asc' } } },
    orderBy: { name: 'asc' },
    take: 200,
  });
  const stock = await stockMap(branchId, rows.map((r) => r.id));
  return rows
    .map(({ units, ...p }) => ({
      ...toProductDto(p, stock.get(p.id) ?? 0, seesCost(actor), costMethod),
      phones: units.map((u) => ({ id: u.id, imei1: u.imei1, imei2: u.imei2, sellingPrice: (u.sellingPrice ?? p.sellingPrice).toNumber() })),
    }))
    // What can be sold comes first.
    .sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0))
    .slice(0, 60);
}

/** Details from the customer's last sales bill, unpaid balance and unused return credit at this branch. */
export async function findCustomer(phone: string, actor: Actor, requested?: string) {
  const branchId = await workBranch(actor, requested);
  const [last, due, credits] = await Promise.all([
    prisma.salesInvoice.findFirst({ where: { customerPhone: phone, branchId }, orderBy: { createdAt: 'desc' }, select: { customerName: true, customerAddress: true, customerGstin: true } }),
    prisma.salesInvoice.aggregate({ where: { customerPhone: phone, branchId, status: 'ACTIVE' }, _sum: { due: true } }),
    prisma.salesReturn.findMany({ where: { branchId, invoice: { customerPhone: phone }, credit: { gt: 0 } }, select: { returnNumber: true, credit: true, creditUsed: true } }),
  ]);
  return {
    customer: last ? { name: last.customerName, address: last.customerAddress, gstin: last.customerGstin } : null,
    due: due._sum.due?.toNumber() ?? 0,
    credits: credits.map((c) => ({ returnNumber: c.returnNumber, left: roundMoney(c.credit.toNumber() - c.creditUsed.toNumber()) })).filter((c) => c.left > 0),
  };
}

/** Modes switched off in Sales Settings take no new money. */
async function assertPayModes(rows: SalesReceiptData) {
  const { payModesOff } = await salesSettings();
  const off = rows.find((r) => payModesOff.some((m) => m === r.mode));
  if (off) throw HttpError.badRequest('Invalid request', { payments: [`${SALES_PAY_MODE_LABELS[off.mode]} is switched off in Sales Settings`] });
}

// ─── Receiving money ────────────────────────────────────────────────────────

type OpenInvoice = { id: string; branchId: string; customerPhone: string; invoiceNumber: string; due: number; soldImeis: string[] };

/** Records a (split) payment on an invoice and lowers its balance. The caller holds the invoice's lock. */
async function receive(tx: Tx, invoice: OpenInvoice, rows: SalesReceiptData, actor: Actor) {
  const total = sum(rows.map((r) => r.amount));
  if (total > invoice.due) throw HttpError.badRequest('Invalid request', { payments: [`Payment of ${rupees(total)} is more than the amount due (${rupees(invoice.due)})`] });
  for (const r of rows) {
    let unitId: string | null = null;
    if (r.mode === 'EXCHANGE') {
      const x = r.exchange!;
      if (invoice.soldImeis.includes(x.imei1) || (x.imei2 && invoice.soldImeis.includes(x.imei2))) throw HttpError.badRequest('The old phone has the same IMEI as the phone being sold');
      const product = await usedPhoneProduct(tx, x.brand, x.model);
      await addPhones(tx, { productId: product.id, branchId: invoice.branchId, phones: [{ imei1: x.imei1, imei2: x.imei2 ?? null, sellingPrice: x.sellingPrice ?? null }], cost: r.amount });
      await moveStock(tx, { productId: product.id, branchId: invoice.branchId, type: 'EXCHANGE_IN', quantity: 1, unitCost: r.amount, imeis: [x.imei1], reference: invoice.invoiceNumber, actorId: actor.sub });
      unitId = (await tx.salesUnit.findUniqueOrThrow({ where: { activeImei: x.imei1 }, select: { id: true } })).id;
    }
    if (r.mode === 'CREDIT_NOTE') await changeCredit(tx, r.reference!.toUpperCase(), r.amount, invoice);
    await tx.salesPayment.create({
      data: {
        branchId: invoice.branchId, invoiceId: invoice.id, kind: 'RECEIPT', mode: r.mode, amount: r.amount, unitId, receivedById: actor.sub,
        reference: r.mode === 'CREDIT_NOTE' ? r.reference!.toUpperCase() : (r.reference ?? null),
      },
    });
  }
  if (rows.length) {
    await tx.salesInvoice.update({ where: { id: invoice.id }, data: { paid: { increment: total }, due: { decrement: total } } });
    await audit(tx, actor, invoice.branchId, 'payment_received', 'sales_invoice', invoice.id, { invoiceNumber: invoice.invoiceNumber, payments: rows.map((r) => ({ mode: r.mode, amount: r.amount })) });
  }
}

/** Uses (or with a negative amount gives back) credit from an earlier return of the same customer. */
async function changeCredit(tx: Tx, returnNumber: string, amount: number, invoice: Pick<OpenInvoice, 'branchId' | 'customerPhone'>) {
  const found = await tx.salesReturn.findFirst({ where: { returnNumber, branchId: invoice.branchId, invoice: { customerPhone: invoice.customerPhone } }, select: { id: true } });
  if (!found) throw HttpError.badRequest(`Credit note ${returnNumber} does not belong to this customer`);
  await lockRow(tx, 'sales_returns', found.id);
  const r = await tx.salesReturn.findUniqueOrThrow({ where: { id: found.id }, select: { credit: true, creditUsed: true } });
  const left = roundMoney(r.credit.toNumber() - r.creditUsed.toNumber());
  if (amount > left) throw HttpError.badRequest(`Credit note ${returnNumber} has only ${rupees(left)} left`);
  await tx.salesReturn.update({ where: { id: found.id }, data: { creditUsed: { increment: amount } } });
}

// ─── New bill ───────────────────────────────────────────────────────────────

export async function createInvoice(data: SalesInvoiceData, actor: Actor) {
  assertCan(actor, 'billing');
  await assertPayModes(data.payments);
  const branchId = await workBranch(actor, data.branchId);
  const [rules, settings] = await Promise.all([branchSettings(branchId), salesSettings()]);
  if (rules.branch.type === 'CENTRAL_STORE') throw HttpError.badRequest('The Main Store does not bill customers. Select a branch');
  const shop = rules.effective;
  if (data.isGst && !shop.gstin) throw HttpError.badRequest('Add the GSTIN in Sales Settings before making a GST bill');

  const placeOfSupply = data.isGst ? (data.customer.gstin?.slice(0, 2) ?? data.customer.stateCode ?? shop.stateCode) : null;
  const isInterState = data.isGst && placeOfSupply !== shop.stateCode;

  const unitIds = data.items.map((i) => i.unitId).filter((v): v is string => !!v);
  if (new Set(unitIds).size !== unitIds.length) throw HttpError.badRequest('The same phone (IMEI) is on the bill twice');
  const [products, units] = await Promise.all([
    prisma.salesProduct.findMany({ where: { id: { in: data.items.map((i) => i.productId) } }, select: productSelect }),
    prisma.salesUnit.findMany({ where: { id: { in: unitIds } } }),
  ]);
  const isCounter = isCounterOnly(actor);

  const lines = data.items.map((i, sortOrder) => {
    const p = products.find((x) => x.id === i.productId);
    if (!p?.isActive) throw HttpError.badRequest('A product on the bill no longer exists or is switched off');
    const unit = units.find((u) => u.id === i.unitId);
    if (p.category === 'MOBILE') {
      if (!unit) throw HttpError.badRequest(`Select the IMEI of ${label(p)}`);
      if (i.quantity !== 1) throw HttpError.badRequest(`Add each ${p.name} on its own line with its IMEI`);
      if (unit.productId !== p.id || unit.branchId !== branchId || unit.status !== 'IN_STOCK') throw HttpError.conflict(`IMEI ${unit.imei1} is not in stock at this branch`);
    }
    const amounts = salesLineAmounts({ rate: i.rate, quantity: i.quantity, discount: i.discount, gstRate: p.gstRate.toNumber(), taxInclusive: p.taxInclusive }, data.isGst);
    if (amounts.amount <= 0) throw HttpError.badRequest(`Discount on ${label(p)} is more than its price`);
    if (isCounter) {
      const listed = (unit?.sellingPrice ?? p.sellingPrice).toNumber();
      if (!listed) throw HttpError.badRequest(`No selling rate is set for ${label(p)}. Ask the manager to set it`);
      if (!rules.counterCanEditRate && i.rate !== listed) throw HttpError.forbidden(`The rate of ${label(p)} cannot be changed at the counter (${rupees(listed)})`);
      const lowest = roundMoney(listed * i.quantity * (1 - rules.maxDiscountPercent / 100));
      if (roundMoney(i.rate * i.quantity - i.discount) < lowest) {
        throw HttpError.forbidden(`${label(p)} cannot be sold below ${rupees(lowest)} (${rules.maxDiscountPercent}% limit). Ask the Branch Manager`);
      }
    }
    return {
      productId: p.id, unitId: unit?.id ?? null, category: p.category, subcategory: p.subcategory?.name ?? null, code: p.code, name: p.name, brand: p.brand, model: p.model,
      condition: p.condition, imei1: unit?.imei1 ?? null, imei2: unit?.imei2 ?? null, serialNumber: p.category === 'MOBILE' ? null : (i.serialNumber ?? null), hsnCode: p.hsnCode,
      gstRate: data.isGst ? p.gstRate.toNumber() : 0, quantity: i.quantity, rate: i.rate, discount: i.discount, taxable: amounts.taxable, gstAmount: amounts.gst, amount: amounts.amount,
      unitCost: unit ? unit.cost.toNumber() : pieceCost(p, settings.costMethod), warranty: i.warranty === undefined ? p.warranty : i.warranty, sortOrder, gross: amounts.gross,
    };
  });
  const total = sum(lines.map((l) => l.amount));

  return prisma.$transaction(async (tx) => {
    const invoiceNumber = await nextSeriesNumber(tx, data.isGst ? rules.gstPrefix : rules.billPrefix);
    const invoice = await tx.salesInvoice.create({
      data: {
        invoiceNumber, branchId, isGst: data.isGst, customerName: data.customer.name, customerPhone: data.customer.phone, customerAddress: data.customer.address ?? null,
        customerGstin: data.isGst ? data.customer.gstin : null, boxContents: data.boxContents ?? null, placeOfSupply, isInterState, grossAmount: sum(lines.map((l) => l.gross)), discount: sum(lines.map((l) => l.discount)),
        taxable: sum(lines.map((l) => l.taxable)), gstAmount: sum(lines.map((l) => l.gstAmount)), total, due: total, shop, createdById: actor.sub,
        lines: { create: lines.map(({ gross: _, ...l }) => l) },
      },
      select: { id: true },
    });
    if (unitIds.length) {
      const { count } = await tx.salesUnit.updateMany({ where: { id: { in: unitIds }, branchId, status: 'IN_STOCK' }, data: { status: 'SOLD', activeImei: null } });
      if (count !== unitIds.length) throw HttpError.conflict('One of these phones was just sold or moved. Refresh and try again.');
    }
    // One ledger row per product; always in the same order, so two bills at once cannot block each other.
    const byProduct = new Map<string, { quantity: number; unitCost: number; imeis: string[] }>();
    for (const l of lines) {
      const m = byProduct.get(l.productId) ?? { quantity: 0, unitCost: l.unitCost, imeis: [] };
      m.quantity += l.quantity;
      if (l.imei1) m.imeis.push(l.imei1);
      byProduct.set(l.productId, m);
    }
    for (const [productId, m] of [...byProduct].sort(([a], [b]) => a.localeCompare(b))) {
      await moveStock(tx, { productId, branchId, type: 'SALE', quantity: -m.quantity, unitCost: m.unitCost, imeis: m.imeis, reference: invoiceNumber, note: data.customer.name, actorId: actor.sub });
    }
    await audit(tx, actor, branchId, 'invoice_created', 'sales_invoice', invoice.id, { invoiceNumber, customer: data.customer.name, total, gst: data.isGst, pieces: lines.reduce((s, l) => s + l.quantity, 0) });
    await receive(
      tx,
      { id: invoice.id, branchId, customerPhone: data.customer.phone, invoiceNumber, due: total, soldImeis: lines.flatMap((l) => [l.imei1, l.imei2].filter((v): v is string => !!v)) },
      data.payments,
      actor,
    );
    return { id: invoice.id, invoiceNumber, total };
  }, { timeout: 30_000 });
}

// ─── Reading bills ──────────────────────────────────────────────────────────

export async function listInvoices(q: SalesInvoiceQuery, actor: Actor): Promise<Paginated<SalesInvoiceListItem>> {
  const branchId = viewBranch(actor, q.branchId);
  const has = q.search ? { contains: q.search, mode: 'insensitive' as const } : undefined;
  const where: Prisma.SalesInvoiceWhereInput = {
    ...(branchId && { branchId }),
    ...((q.from || q.to) && { createdAt: optionalBusinessRange(q.from, q.to) }),
    ...(q.gst !== undefined && { isGst: q.gst }),
    ...(q.status === 'ACTIVE' || q.status === 'CANCELLED' ? { status: q.status } : q.status === 'DUE' ? { status: 'ACTIVE', due: { gt: 0 } } : q.status === 'RETURNED' ? { returns: { some: {} } } : {}),
    ...(has && {
      OR: [
        { invoiceNumber: has }, { customerName: has }, { customerPhone: has },
        { lines: { some: { OR: [{ code: has }, { name: has }, { imei1: has }, { imei2: has }, { serialNumber: has }] } } },
      ],
    }),
  };
  const [total, rows] = await Promise.all([
    prisma.salesInvoice.count({ where }),
    prisma.salesInvoice.findMany({
      where,
      include: { branch: { select: { code: true } }, createdBy: { select: { name: true } }, lines: { select: { name: true, quantity: true }, orderBy: { sortOrder: 'asc' } }, returns: { select: { total: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  return {
    total, page: q.page, pageSize: q.pageSize,
    items: rows.map((i) => ({
      id: i.id, invoiceNumber: i.invoiceNumber, createdAt: i.createdAt.toISOString(), customerName: i.customerName, customerPhone: i.customerPhone, branch: i.branch.code, isGst: i.isGst,
      items: i.lines.map((l) => (l.quantity > 1 ? `${l.name} ×${l.quantity}` : l.name)).join(', '), total: i.total.toNumber(), paid: i.paid.toNumber(), due: i.due.toNumber(),
      returned: sum(i.returns.map((r) => r.total.toNumber())), status: i.status, createdBy: i.createdBy.name,
    })),
  };
}

const invoiceInclude = {
  branch: { select: { id: true, code: true, name: true } },
  createdBy: { select: { name: true } },
  cancelledBy: { select: { name: true } },
  lines: { orderBy: { sortOrder: 'asc' } },
  payments: { include: { receivedBy: { select: { name: true } }, unit: { select: { id: true, imei1: true, imei2: true, status: true, branchId: true, productId: true, product: { select: { name: true } } } } }, orderBy: { createdAt: 'asc' } },
  returns: { include: { createdBy: { select: { name: true } }, lines: { include: { invoiceLine: { select: { name: true } } } } }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.SalesInvoiceInclude;
type InvoiceRow = Prisma.SalesInvoiceGetPayload<{ include: typeof invoiceInclude }>;

/** What cancelling gives back: money, return credit, and old phones that are still in stock here. */
function cancelPlan(inv: InvoiceRow) {
  const receipts = inv.payments.filter((p) => p.kind === 'RECEIPT');
  const phones = receipts.filter((p) => p.mode === 'EXCHANGE' && p.unit?.status === 'IN_STOCK' && p.unit.branchId === inv.branchId);
  const credits = receipts.filter((p) => p.mode === 'CREDIT_NOTE');
  const money = sum(receipts.filter((p) => !phones.includes(p) && !credits.includes(p)).map((p) => p.amount.toNumber()));
  return { money, phones, credits };
}

async function loadInvoice(db: Tx | typeof prisma, id: string, actor: Actor) {
  const inv = await db.salesInvoice.findUnique({ where: { id }, include: invoiceInclude });
  const scope = viewBranch(actor);
  if (!inv || (scope && inv.branchId !== scope)) throw HttpError.notFound('Invoice not found');
  return inv;
}

/** Bound by the branch's counter limits. */
const isCounterOnly = (actor: Actor) => !actor.can.has('overrideLimit');

export async function getInvoice(id: string, actor: Actor): Promise<SalesInvoiceDto> {
  const inv = await loadInvoice(prisma, id, actor);
  const [settings, rules] = await Promise.all([salesSettings(), branchSettings(inv.branchId)]);
  const active = inv.status === 'ACTIVE';
  const { can } = actor;
  const plan = cancelPlan(inv);
  const withWarranty = new Set(inv.lines.filter((l) => l.warranty).map((l) => l.category));
  return {
    id: inv.id, invoiceNumber: inv.invoiceNumber, createdAt: inv.createdAt.toISOString(), createdBy: inv.createdBy.name, branch: inv.branch, shop: inv.shop as unknown as SalesShop, isGst: inv.isGst,
    customer: { name: inv.customerName, phone: inv.customerPhone, address: inv.customerAddress, gstin: inv.customerGstin }, placeOfSupply: inv.placeOfSupply, isInterState: inv.isInterState, boxContents: inv.boxContents,
    grossAmount: inv.grossAmount.toNumber(), discount: inv.discount.toNumber(), taxable: inv.taxable.toNumber(), gstAmount: inv.gstAmount.toNumber(), total: inv.total.toNumber(),
    paid: inv.paid.toNumber(), returnAdjusted: inv.returnAdjusted.toNumber(), due: inv.due.toNumber(), status: inv.status,
    cancelled: inv.cancelledAt ? { at: inv.cancelledAt.toISOString(), by: inv.cancelledBy?.name ?? '', reason: inv.cancelReason } : null,
    lines: inv.lines.map((l) => ({
      id: l.id, category: l.category, code: l.code, name: l.name, brand: l.brand, model: l.model, condition: l.condition, imei1: l.imei1, imei2: l.imei2, serialNumber: l.serialNumber, hsnCode: l.hsnCode,
      gstRate: l.gstRate.toNumber(), quantity: l.quantity, rate: l.rate.toNumber(), discount: l.discount.toNumber(), taxable: l.taxable.toNumber(), gstAmount: l.gstAmount.toNumber(),
      amount: l.amount.toNumber(), warranty: l.warranty, returnedQty: l.returnedQty,
    })),
    warrantyTerms: (Object.entries(settings.categoryDefaults) as [SalesCategory, { warrantyTerms?: string | null }][]).flatMap(([category, d]) => (d.warrantyTerms && withWarranty.has(category) ? [{ category, terms: d.warrantyTerms }] : [])),
    notes: settings.invoiceNotes ?? null,
    payments: inv.payments.map((p) => ({
      id: p.id, kind: p.kind, mode: p.mode, amount: p.amount.toNumber(), reference: p.reference, at: p.createdAt.toISOString(), by: p.receivedBy.name,
      exchange: p.unit ? { name: p.unit.product.name, imei1: p.unit.imei1 } : null,
    })),
    returns: inv.returns.map((r) => ({
      id: r.id, returnNumber: r.returnNumber, at: r.createdAt.toISOString(), by: r.createdBy.name, reason: r.reason, total: r.total.toNumber(), adjustedToDue: r.adjustedToDue.toNumber(),
      refunded: r.refunded.toNumber(), credit: r.credit.toNumber(), creditUsed: r.creditUsed.toNumber(), items: r.lines.map((l) => `${l.invoiceLine.name} ×${l.quantity}${l.restocked ? '' : ' (damaged)'}`).join(', '),
    })),
    can: {
      collect: active && can.has('billing') && inv.due.toNumber() > 0,
      cancel: active && can.has('cancelInvoice') && !inv.returns.length,
      return: active && can.has('takeReturn') && (!isCounterOnly(actor) || rules.counterCanReturn) && inv.lines.some((l) => l.returnedQty < l.quantity),
    },
    cancelRefund: { money: plan.money, phones: plan.phones.map((p) => `${p.unit!.product.name} · ${p.unit!.imei1}`) },
  };
}

export async function collect(id: string, payments: SalesReceiptData, actor: Actor) {
  assertCan(actor, 'billing');
  await assertPayModes(payments);
  await prisma.$transaction(async (tx) => {
    await lockRow(tx, 'sales_invoices', id);
    const inv = await loadInvoice(tx, id, actor);
    if (inv.status !== 'ACTIVE') throw HttpError.conflict('This invoice is cancelled');
    await receive(
      tx,
      { id, branchId: inv.branchId, customerPhone: inv.customerPhone, invoiceNumber: inv.invoiceNumber, due: inv.due.toNumber(), soldImeis: inv.lines.flatMap((l) => [l.imei1, l.imei2].filter((v): v is string => !!v)) },
      payments,
      actor,
    );
  });
}

// ─── Cancelling ─────────────────────────────────────────────────────────────

export async function cancelInvoice(id: string, data: SalesCancelData, actor: Actor) {
  assertCan(actor, 'cancelInvoice', 'Your role cannot cancel invoices');
  await prisma.$transaction(async (tx) => {
    await lockRow(tx, 'sales_invoices', id);
    const inv = await loadInvoice(tx, id, actor);
    if (inv.status !== 'ACTIVE') throw HttpError.conflict('This invoice is already cancelled');
    if (inv.returns.length) throw HttpError.conflict('Goods on this invoice were already returned. Return the rest instead of cancelling');
    const plan = cancelPlan(inv);
    const refunding = sum(data.refunds.map((r) => r.amount));
    if (refunding !== plan.money) throw HttpError.badRequest('Invalid request', { refunds: [`Refund exactly ${rupees(plan.money)} (entered ${rupees(refunding)})`] });

    // The old phone goes back first: it could be the very phone whose IMEI comes back into stock below.
    for (const p of plan.phones) {
      const u = p.unit!;
      await tx.salesUnit.update({ where: { id: u.id }, data: { status: 'REMOVED', activeImei: null } });
      await moveStock(tx, { productId: u.productId, branchId: inv.branchId, type: 'EXCHANGE_OUT', quantity: -1, imeis: [u.imei1], reference: inv.invoiceNumber, note: data.reason, actorId: actor.sub });
    }
    for (const p of plan.credits) await changeCredit(tx, p.reference!, -p.amount.toNumber(), inv);

    const byProduct = new Map<string, { quantity: number; unitCost: number; imeis: string[] }>();
    for (const l of inv.lines) {
      if (l.unitId) await restockPhone(tx, { id: l.unitId, imei1: l.imei1!, imei2: l.imei2 }, inv.branchId);
      const m = byProduct.get(l.productId) ?? { quantity: 0, unitCost: l.unitCost.toNumber(), imeis: [] };
      m.quantity += l.quantity;
      if (l.imei1) m.imeis.push(l.imei1);
      byProduct.set(l.productId, m);
    }
    for (const [productId, m] of [...byProduct].sort(([a], [b]) => a.localeCompare(b))) {
      await moveStock(tx, { productId, branchId: inv.branchId, type: 'SALE_CANCEL', quantity: m.quantity, unitCost: m.unitCost, imeis: m.imeis, reference: inv.invoiceNumber, note: data.reason, actorId: actor.sub });
    }
    const refund = (r: { mode: Prisma.SalesPaymentCreateManyInput['mode']; amount: Prisma.Decimal | number; reference?: string | null; unitId?: string | null }) => ({
      branchId: inv.branchId, invoiceId: id, kind: 'REFUND' as const, mode: r.mode, amount: r.amount, reference: r.reference ?? null, unitId: r.unitId ?? null, receivedById: actor.sub,
    });
    await tx.salesPayment.createMany({ data: [...data.refunds, ...plan.phones, ...plan.credits].map(refund) });
    await tx.salesInvoice.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: actor.sub, cancelReason: data.reason, due: 0 } });
    await audit(tx, actor, inv.branchId, 'invoice_cancelled', 'sales_invoice', id, { invoiceNumber: inv.invoiceNumber, total: inv.total.toNumber(), reason: data.reason, refunds: data.refunds.map((r) => ({ mode: r.mode, amount: r.amount })) });
  }, { timeout: 30_000 });
}

// ─── Returns ────────────────────────────────────────────────────────────────

/** Goods come back: first lowers the balance due, the rest is refunded or kept as credit for the next bill. */
export async function returnGoods(id: string, data: SalesReturnData, actor: Actor) {
  assertCan(actor, 'takeReturn', 'Your role cannot take returns');
  return prisma.$transaction(async (tx) => {
    await lockRow(tx, 'sales_invoices', id);
    const inv = await loadInvoice(tx, id, actor);
    const rules = await branchSettings(inv.branchId);
    if (isCounterOnly(actor) && !rules.counterCanReturn) throw HttpError.forbidden('Only the Branch Manager can take returns at this branch');
    if (inv.status !== 'ACTIVE') throw HttpError.conflict('This invoice is cancelled');
    const picked = data.lines
      .map((r) => {
        const line = inv.lines.find((l) => l.id === r.lineId);
        if (!line) throw HttpError.badRequest('Select items of this invoice');
        if (r.quantity > line.quantity - line.returnedQty) throw HttpError.badRequest(`Only ${line.quantity - line.returnedQty} of ${line.name} can still be returned`);
        return { line, ...r, ...salesReturnShare({ quantity: line.quantity, gst: line.gstAmount.toNumber(), amount: line.amount.toNumber() }, line.returnedQty, r.quantity) };
      })
      .sort((a, b) => a.line.productId.localeCompare(b.line.productId));
    const total = sum(picked.map((p) => p.amount));
    const adjustedToDue = Math.min(inv.due.toNumber(), total);
    const toGive = roundMoney(total - adjustedToDue);
    const refunding = sum(data.refunds.map((r) => r.amount));
    if (data.asCredit ? refunding !== 0 : refunding !== toGive) {
      throw HttpError.badRequest('Invalid request', { refunds: [data.asCredit ? 'Nothing is refunded when the amount is kept as credit' : `Refund exactly ${rupees(toGive)} (entered ${rupees(refunding)})`] });
    }

    const returnNumber = await nextSeriesNumber(tx, `C${inv.branch.code}`);
    const row = await tx.salesReturn.create({
      data: {
        returnNumber, invoiceId: id, branchId: inv.branchId, reason: data.reason, taxable: sum(picked.map((p) => p.taxable)), gstAmount: sum(picked.map((p) => p.gst)), total, adjustedToDue,
        refunded: refunding, credit: data.asCredit ? toGive : 0, createdById: actor.sub,
        lines: { create: picked.map((p) => ({ invoiceLineId: p.line.id, quantity: p.quantity, taxable: p.taxable, gstAmount: p.gst, amount: p.amount, restocked: p.restock })) },
      },
      select: { id: true },
    });
    for (const p of picked) {
      await tx.salesInvoiceLine.update({ where: { id: p.line.id }, data: { returnedQty: { increment: p.quantity } } });
      // A damaged piece does not go back on sale.
      if (!p.restock) continue;
      if (p.line.unitId) await restockPhone(tx, { id: p.line.unitId, imei1: p.line.imei1!, imei2: p.line.imei2 }, inv.branchId);
      await moveStock(tx, {
        productId: p.line.productId, branchId: inv.branchId, type: 'RETURN', quantity: p.quantity, unitCost: p.line.unitCost.toNumber(), imeis: p.line.imei1 ? [p.line.imei1] : [],
        reference: returnNumber, note: `${inv.invoiceNumber}: ${data.reason}`, actorId: actor.sub,
      });
    }
    if (data.refunds.length) {
      await tx.salesPayment.createMany({
        data: data.refunds.map((r) => ({ branchId: inv.branchId, invoiceId: id, returnId: row.id, kind: 'REFUND' as const, mode: r.mode, amount: r.amount, reference: r.reference ?? null, receivedById: actor.sub })),
      });
    }
    if (adjustedToDue) await tx.salesInvoice.update({ where: { id }, data: { returnAdjusted: { increment: adjustedToDue }, due: { decrement: adjustedToDue } } });
    await audit(tx, actor, inv.branchId, 'goods_returned', 'sales_return', row.id, { returnNumber, invoiceNumber: inv.invoiceNumber, total, refunded: refunding, credit: data.asCredit ? toGive : 0, reason: data.reason });
    return { id: row.id, returnNumber, total, credit: data.asCredit ? toGive : 0 };
  }, { timeout: 30_000 });
}

export async function listReturns(q: SalesReturnQuery, actor: Actor): Promise<Paginated<SalesReturnListItem>> {
  const branchId = viewBranch(actor, q.branchId);
  const has = q.search ? { contains: q.search, mode: 'insensitive' as const } : undefined;
  const where: Prisma.SalesReturnWhereInput = {
    ...(branchId && { branchId }),
    ...((q.from || q.to) && { createdAt: optionalBusinessRange(q.from, q.to) }),
    ...(has && { OR: [{ returnNumber: has }, { invoice: { OR: [{ invoiceNumber: has }, { customerName: has }, { customerPhone: has }] } }, { lines: { some: { invoiceLine: { OR: [{ name: has }, { code: has }, { imei1: has }] } } } }] }),
  };
  const [total, rows] = await Promise.all([
    prisma.salesReturn.count({ where }),
    prisma.salesReturn.findMany({
      where,
      include: { invoice: { select: { invoiceNumber: true, customerName: true, customerPhone: true } }, createdBy: { select: { name: true } }, lines: { include: { invoiceLine: { select: { name: true } } } } },
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  return {
    total, page: q.page, pageSize: q.pageSize,
    items: rows.map((r) => ({
      id: r.id, returnNumber: r.returnNumber, at: r.createdAt.toISOString(), invoiceId: r.invoiceId, invoiceNumber: r.invoice.invoiceNumber, customerName: r.invoice.customerName, customerPhone: r.invoice.customerPhone,
      items: r.lines.map((l) => `${l.invoiceLine.name} ×${l.quantity}${l.restocked ? '' : ' (damaged)'}`).join(', '), reason: r.reason, total: r.total.toNumber(), refunded: r.refunded.toNumber(),
      adjustedToDue: r.adjustedToDue.toNumber(), credit: r.credit.toNumber(), creditLeft: roundMoney(r.credit.toNumber() - r.creditUsed.toNumber()), by: r.createdBy.name,
    })),
  };
}
