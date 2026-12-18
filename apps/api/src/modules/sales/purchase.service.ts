import {
  roundMoney,
  SALES_STOCK_ROLES,
  type Paginated,
  type SalesPurchaseData,
  type SalesPurchaseDto,
  type SalesPurchaseQuery,
  type SalesSupplierData,
  type SalesSupplierDto,
  type SalesSupplierLedgerDto,
  type SalesSupplierPaymentData,
} from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { businessToday } from '../../lib/business-date.ts';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { addPhones, assertRole, audit, centralBranchId, lockRow, moveStock, recordCost, sum, viewBranch, type Tx } from './core.ts';
import { productSearch } from './products.service.ts';

// ─── Suppliers ──────────────────────────────────────────────────────────────

export async function listSuppliers(): Promise<SalesSupplierDto[]> {
  const [rows, bought, paid] = await Promise.all([
    prisma.salesSupplier.findMany({ orderBy: { name: 'asc' } }),
    prisma.salesPurchase.groupBy({ by: ['supplierId'], where: { cancelledAt: null }, _sum: { total: true } }),
    prisma.salesSupplierPayment.groupBy({ by: ['supplierId'], _sum: { amount: true } }),
  ]);
  const purchased = new Map(bought.map((r) => [r.supplierId, r._sum.total?.toNumber() ?? 0]));
  const given = new Map(paid.map((r) => [r.supplierId, r._sum.amount?.toNumber() ?? 0]));
  return rows.map(({ createdAt: _, ...s }) => {
    const p = purchased.get(s.id) ?? 0;
    const g = given.get(s.id) ?? 0;
    return { ...s, purchased: p, paid: g, balance: roundMoney(p - g) };
  });
}

async function assertFreeName(name: string, exceptId?: string) {
  const taken = await prisma.salesSupplier.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId && { id: { not: exceptId } }) }, select: { id: true } });
  if (taken) throw HttpError.badRequest('Invalid request', { name: ['This supplier already exists'] });
}

export async function createSupplier(data: SalesSupplierData, actor: Actor) {
  assertRole(actor, SALES_STOCK_ROLES);
  await assertFreeName(data.name);
  return prisma.$transaction(async (tx) => {
    const row = await tx.salesSupplier.create({ data, select: { id: true, name: true } });
    await audit(tx, actor, null, 'supplier_created', 'sales_supplier', row.id, { name: row.name });
    return row;
  });
}

export async function updateSupplier(id: string, data: Partial<SalesSupplierData> & { isActive?: boolean }, actor: Actor) {
  assertRole(actor, SALES_STOCK_ROLES);
  if (data.name) await assertFreeName(data.name, id);
  await prisma.$transaction(async (tx) => {
    const row = await tx.salesSupplier.update({ where: { id }, data, select: { name: true } });
    await audit(tx, actor, null, 'supplier_updated', 'sales_supplier', id, { name: row.name, fields: Object.keys(data) });
  });
}

export async function supplierLedger(id: string): Promise<SalesSupplierLedgerDto> {
  const supplier = (await listSuppliers()).find((s) => s.id === id);
  if (!supplier) throw HttpError.notFound('Supplier not found');
  const [purchases, payments] = await Promise.all([
    prisma.salesPurchase.findMany({ where: { supplierId: id, cancelledAt: null }, include: { createdBy: { select: { name: true } } } }),
    prisma.salesSupplierPayment.findMany({ where: { supplierId: id }, include: { createdBy: { select: { name: true } }, purchase: { select: { billNumber: true } } } }),
  ]);
  return {
    supplier,
    entries: [
      ...purchases.map((p) => ({ id: p.id, at: p.createdAt.toISOString(), kind: 'PURCHASE' as const, text: `Bill ${p.billNumber}`, amount: p.total.toNumber(), by: p.createdBy.name })),
      ...payments.map((p) => ({
        id: p.id, at: p.createdAt.toISOString(), kind: 'PAYMENT' as const,
        text: [`Paid by ${p.mode}`, p.reference, p.purchase && `bill ${p.purchase.billNumber}`].filter(Boolean).join(' · '), amount: p.amount.toNumber(), by: p.createdBy.name,
      })),
    ].sort((a, b) => b.at.localeCompare(a.at)),
  };
}

async function writePayments(tx: Tx, actor: Actor, p: { supplierId: string; supplierName: string; purchaseId: string | null; branchId: string; payments: SalesSupplierPaymentData['payments'] }) {
  if (!p.payments.length) return;
  await tx.salesSupplierPayment.createMany({
    data: p.payments.map((x) => ({ supplierId: p.supplierId, purchaseId: p.purchaseId, branchId: p.branchId, mode: x.mode, amount: x.amount, reference: x.reference ?? null, createdById: actor.sub })),
  });
  await audit(tx, actor, p.branchId, 'supplier_paid', 'sales_supplier', p.supplierId, { supplier: p.supplierName, payments: p.payments.map((x) => ({ mode: x.mode, amount: x.amount })) });
}

export async function paySupplier(id: string, data: SalesSupplierPaymentData, actor: Actor) {
  assertRole(actor, SALES_STOCK_ROLES);
  const supplier = await prisma.salesSupplier.findUnique({ where: { id }, select: { name: true } });
  if (!supplier) throw HttpError.notFound('Supplier not found');
  if (data.purchaseId && !(await prisma.salesPurchase.findFirst({ where: { id: data.purchaseId, supplierId: id, cancelledAt: null }, select: { id: true } }))) throw HttpError.badRequest('Select a bill of this supplier');
  const branchId = await centralBranchId();
  await prisma.$transaction((tx) => writePayments(tx, actor, { supplierId: id, supplierName: supplier.name, purchaseId: data.purchaseId ?? null, branchId, payments: data.payments }));
}

// ─── Purchases ──────────────────────────────────────────────────────────────

const purchaseInclude = {
  supplier: { select: { id: true, name: true } },
  branch: { select: { code: true, name: true } },
  createdBy: { select: { name: true } },
  items: { include: { product: { select: { code: true, name: true, category: true } } } },
  units: { select: { imei1: true, imei2: true, product: { select: { code: true } } } },
  payments: { select: { amount: true } },
} satisfies Prisma.SalesPurchaseInclude;

const toPurchaseDto = (p: Prisma.SalesPurchaseGetPayload<{ include: typeof purchaseInclude }>): SalesPurchaseDto => ({
  id: p.id, billNumber: p.billNumber, supplier: p.supplier, branch: p.branch, purchaseDate: p.purchaseDate, subtotal: p.subtotal.toNumber(), discount: p.discount.toNumber(),
  gstAmount: p.gstAmount.toNumber(), total: p.total.toNumber(), paid: sum(p.payments.map((x) => x.amount.toNumber())), note: p.note,
  cancelled: p.cancelledAt ? { at: p.cancelledAt.toISOString(), reason: p.cancelReason } : null, createdBy: p.createdBy.name, createdAt: p.createdAt.toISOString(),
  items: p.items.map((i) => ({
    id: i.id, code: i.product.code, name: i.product.name, category: i.product.category, quantity: i.quantity, rate: i.rate.toNumber(), gstRate: i.gstRate.toNumber(),
    unitCost: i.unitCost.toNumber(), lineTotal: i.lineTotal.toNumber(),
  })),
  phones: p.units.map((u) => ({ productCode: u.product.code, imei1: u.imei1, imei2: u.imei2 })),
});

export async function listPurchases(q: SalesPurchaseQuery, actor: Actor): Promise<Paginated<SalesPurchaseDto>> {
  const branchId = viewBranch(actor, q.branchId);
  const where: Prisma.SalesPurchaseWhereInput = {
    ...(branchId && { branchId }),
    ...(q.supplierId && { supplierId: q.supplierId }),
    ...((q.from || q.to) && { purchaseDate: { ...(q.from && { gte: q.from }), ...(q.to && { lte: q.to }) } }),
    ...(q.search && {
      OR: [
        { billNumber: { contains: q.search, mode: 'insensitive' } },
        { supplier: { name: { contains: q.search, mode: 'insensitive' } } },
        { items: { some: { product: { AND: productSearch(q.search) } } } },
        { units: { some: { OR: [{ imei1: q.search }, { imei2: q.search }] } } },
      ],
    }),
  };
  const [total, rows] = await Promise.all([
    prisma.salesPurchase.count({ where }),
    prisma.salesPurchase.findMany({ where, include: purchaseInclude, orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  return { total, page: q.page, pageSize: q.pageSize, items: rows.map(toPurchaseDto) };
}

export async function createPurchase(data: SalesPurchaseData, actor: Actor) {
  assertRole(actor, SALES_STOCK_ROLES);
  const branchId = await centralBranchId();
  const purchaseDate = data.purchaseDate ?? businessToday();
  if (purchaseDate > businessToday()) throw HttpError.badRequest('Invalid request', { purchaseDate: ['Date cannot be in the future'] });
  const supplier = await prisma.salesSupplier.findUnique({ where: { id: data.supplierId }, select: { id: true, name: true, isActive: true } });
  if (!supplier?.isActive) throw HttpError.badRequest('Invalid request', { supplierId: ['Select an active supplier'] });
  const repeat = await prisma.salesPurchase.findFirst({ where: { supplierId: supplier.id, cancelledAt: null, billNumber: { equals: data.billNumber, mode: 'insensitive' } }, select: { id: true } });
  if (repeat) throw HttpError.badRequest('Invalid request', { billNumber: ['This bill of the supplier is already entered'] });

  const products = new Map((await prisma.salesProduct.findMany({ where: { id: { in: data.items.map((i) => i.productId) }, isActive: true }, select: { id: true, name: true, category: true } })).map((p) => [p.id, p]));
  for (const i of data.items) {
    const p = products.get(i.productId);
    if (!p) throw HttpError.badRequest('A selected product no longer exists or is switched off');
    if (p.category === 'MOBILE' && i.phones.length !== i.quantity) throw HttpError.badRequest(`Enter the IMEI of all ${i.quantity} pieces of ${p.name} (${i.phones.length} entered)`);
  }

  const subtotal = sum(data.items.map((i) => i.quantity * i.rate));
  if (data.discount >= subtotal) throw HttpError.badRequest('Invalid request', { discount: ['Discount must be less than the bill'] });
  // The bill discount lowers every line in proportion, and GST is charged on what is left.
  const keep = 1 - data.discount / subtotal;
  const items = data.items
    .map((i) => ({ ...i, gst: roundMoney((i.quantity * i.rate * keep * i.gstRate) / 100), unitCost: roundMoney(i.rate * keep), lineTotal: roundMoney(i.quantity * i.rate) }))
    .sort((a, b) => a.productId.localeCompare(b.productId));
  const gstAmount = sum(items.map((i) => i.gst));
  const total = roundMoney(subtotal - data.discount + gstAmount);
  if (sum(data.payments.map((p) => p.amount)) > total) throw HttpError.badRequest('Invalid request', { payments: [`Payment is more than the bill (₹${total.toFixed(2)})`] });

  return prisma.$transaction(async (tx) => {
    const purchase = await tx.salesPurchase.create({
      data: {
        billNumber: data.billNumber, supplierId: supplier.id, branchId, purchaseDate, subtotal, discount: data.discount, gstAmount, total, note: data.note ?? null, createdById: actor.sub,
        items: { create: items.map((i) => ({ productId: i.productId, quantity: i.quantity, rate: i.rate, gstRate: i.gstRate, unitCost: i.unitCost, lineTotal: i.lineTotal })) },
      },
      select: { id: true },
    });
    for (const i of items) {
      await recordCost(tx, i.productId, i.quantity, i.unitCost);
      if (i.sellingPrice) await tx.salesProduct.update({ where: { id: i.productId }, data: { sellingPrice: i.sellingPrice } });
      const isMobile = products.get(i.productId)!.category === 'MOBILE';
      if (isMobile) await addPhones(tx, { productId: i.productId, branchId, phones: i.phones, cost: i.unitCost, purchaseId: purchase.id });
      await moveStock(tx, {
        productId: i.productId, branchId, type: 'PURCHASE', quantity: i.quantity, unitCost: i.unitCost, imeis: isMobile ? i.phones.map((p) => p.imei1) : [],
        reference: `Bill ${data.billNumber}`, note: supplier.name, actorId: actor.sub,
      });
    }
    await audit(tx, actor, branchId, 'purchase_created', 'sales_purchase', purchase.id, { billNumber: data.billNumber, supplier: supplier.name, total, pieces: items.reduce((s, i) => s + i.quantity, 0) });
    await writePayments(tx, actor, { supplierId: supplier.id, supplierName: supplier.name, purchaseId: purchase.id, branchId, payments: data.payments });
    return { id: purchase.id, total };
  }, { timeout: 60_000 });
}

/**
 * Undo a purchase entered by mistake, while all of it is still in the store. Money already paid stays recorded and
 * shows as an advance with the supplier.
 */
export async function cancelPurchase(id: string, reason: string, actor: Actor) {
  assertRole(actor, SALES_STOCK_ROLES);
  await prisma.$transaction(async (tx) => {
    await lockRow(tx, 'sales_purchases', id);
    const p = await tx.salesPurchase.findUnique({ where: { id }, include: purchaseInclude });
    if (!p) throw HttpError.notFound('Purchase not found');
    if (p.cancelledAt) throw HttpError.conflict('This purchase is already cancelled');
    const { count } = await tx.salesUnit.updateMany({ where: { purchaseId: id, branchId: p.branchId, status: 'IN_STOCK' }, data: { status: 'REMOVED', activeImei: null } });
    if (count !== p.units.length) throw HttpError.conflict('Some of these phones were already sent or sold, so this purchase cannot be cancelled');
    for (const i of [...p.items].sort((a, b) => a.productId.localeCompare(b.productId))) {
      const [product, held] = await Promise.all([
        tx.salesProduct.findUniqueOrThrow({ where: { id: i.productId }, select: { averageCost: true } }),
        tx.salesStock.aggregate({ where: { productId: i.productId }, _sum: { quantity: true } }),
      ]);
      const before = held._sum.quantity ?? 0;
      await moveStock(tx, {
        productId: i.productId, branchId: p.branchId, type: 'PURCHASE_CANCEL', quantity: -i.quantity, unitCost: i.unitCost.toNumber(),
        imeis: p.units.filter((u) => u.product.code === i.product.code).map((u) => u.imei1), reference: `Bill ${p.billNumber}`, note: reason, actorId: actor.sub,
      });
      // Take this bill back out of the costs: the newest rate is again the one of the bill before it.
      const previous = await tx.salesPurchaseItem.findFirst({ where: { productId: i.productId, purchaseId: { not: id }, purchase: { cancelledAt: null } }, orderBy: { purchase: { createdAt: 'desc' } }, select: { unitCost: true } });
      const left = before - i.quantity;
      const average = left > 0 ? (before * product.averageCost.toNumber() - i.quantity * i.unitCost.toNumber()) / left : 0;
      await tx.salesProduct.update({ where: { id: i.productId }, data: { ...(previous && { latestCost: previous.unitCost }), ...(average > 0 && { averageCost: roundMoney(average) }) } });
    }
    await tx.salesPurchase.update({ where: { id }, data: { cancelledAt: new Date(), cancelReason: reason } });
    await audit(tx, actor, p.branchId, 'purchase_cancelled', 'sales_purchase', id, { billNumber: p.billNumber, supplier: p.supplier.name, total: p.total.toNumber(), reason });
  }, { timeout: 60_000 });
}
