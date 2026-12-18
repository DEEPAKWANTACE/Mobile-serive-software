import {
  ROLES,
  roundMoney,
  SALES_PAY_MODE_LABELS,
  SALES_PAY_MODES,
  SALES_REPORTS,
  salesReportsFor,
  type Paginated,
  type SalesAuditRow,
  type SalesBranchOverview,
  type SalesDashboardDto,
  type SalesPayMode,
  type SalesReportColumn,
  type SalesReportDto,
  type SalesReportKey,
  type SalesReportQuery,
} from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { businessRange, businessToday, optionalBusinessRange } from '../../lib/business-date.ts';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import { assertCan, pieceCost, seesCost, sum, viewBranch, type Actor } from './core.ts';
import { categoryNames } from './categories.service.ts';
import { salesSettings } from './settings.service.ts';

type Row = Record<string, string | number | null>;
const col = (key: string, label: string, type: SalesReportColumn['type'] = 'text'): SalesReportColumn => ({ key, label, type });
const n = (d: Prisma.Decimal | null | undefined) => d?.toNumber() ?? 0;

// ─── Filters ────────────────────────────────────────────────────────────────

const productFilter = (q: SalesReportQuery): Prisma.SalesProductWhereInput => ({
  ...(q.category && { category: q.category }),
  ...(q.subcategoryId && { subcategoryId: q.subcategoryId }),
  ...(q.productId && { id: q.productId }),
  ...(q.brand && { brand: { equals: q.brand, mode: 'insensitive' } }),
  ...(q.condition && { condition: q.condition }),
});
const hasProductFilter = (q: SalesReportQuery) => !!(q.category || q.subcategoryId || q.productId || q.brand || q.condition);
const invoiceFilter = (q: SalesReportQuery, branchId?: string): Prisma.SalesInvoiceWhereInput => ({
  status: 'ACTIVE',
  ...(branchId && { branchId }),
  ...(q.gst !== undefined && { isGst: q.gst }),
  ...(q.mode && { payments: { some: { kind: 'RECEIPT', mode: q.mode } } }),
});

// ─── Sales, less what came back ─────────────────────────────────────────────

const invoiceSelect = {
  id: true, invoiceNumber: true, createdAt: true, customerName: true, customerPhone: true, isGst: true, isInterState: true, total: true, paid: true, due: true, branch: { select: { code: true } },
} satisfies Prisma.SalesInvoiceSelect;

type Entry = {
  at: Date;
  invoice: Prisma.SalesInvoiceGetPayload<{ select: typeof invoiceSelect }>;
  line: { category: string; subcategory: string | null; code: string; name: string; brand: string | null; model: string | null; gstRate: number };
  sold: number; returned: number; gross: number; discount: number; sales: number; returns: number;
  /** Net of returns, without GST. */
  taxable: number; gst: number; cost: number;
};

/**
 * Sales of the period by bill date and returns by the date the goods came back. Cancelled invoices are left out
 * altogether. A damaged return gives the customer's money back but its cost stays.
 */
async function entries(q: SalesReportQuery, branchId?: string): Promise<Entry[]> {
  const range = businessRange(q.from, q.to);
  const product = productFilter(q);
  const [sold, back] = await Promise.all([
    prisma.salesInvoiceLine.findMany({ where: { product, invoice: { ...invoiceFilter(q, branchId), createdAt: range } }, include: { invoice: { select: invoiceSelect } }, orderBy: { invoice: { createdAt: 'asc' } } }),
    prisma.salesReturnLine.findMany({
      where: { return: { createdAt: range }, invoiceLine: { product, invoice: invoiceFilter(q, branchId) } },
      include: { return: { select: { createdAt: true } }, invoiceLine: { include: { invoice: { select: invoiceSelect } } } },
    }),
  ]);
  const lineOf = (l: (typeof sold)[number]): Entry['line'] => ({ category: l.category, subcategory: l.subcategory, code: l.code, name: l.name, brand: l.brand, model: l.model, gstRate: n(l.gstRate) });
  return [
    ...sold.map((l) => ({
      at: l.invoice.createdAt, invoice: l.invoice, line: lineOf(l), sold: l.quantity, returned: 0, gross: roundMoney(n(l.rate) * l.quantity), discount: n(l.discount), sales: n(l.amount), returns: 0,
      taxable: n(l.taxable), gst: n(l.gstAmount), cost: roundMoney(n(l.unitCost) * l.quantity),
    })),
    ...back.map((r) => ({
      at: r.return.createdAt, invoice: r.invoiceLine.invoice, line: lineOf(r.invoiceLine), sold: 0, returned: r.quantity, gross: 0, discount: 0, sales: 0, returns: n(r.amount),
      taxable: -n(r.taxable), gst: -n(r.gstAmount), cost: r.restocked ? -roundMoney(n(r.invoiceLine.unitCost) * r.quantity) : 0,
    })),
  ];
}

const SALES_COLUMNS = [
  col('sold', 'Qty sold', 'number'), col('returned', 'Qty returned', 'number'), col('gross', 'Gross', 'money'), col('discount', 'Discount', 'money'), col('gst', 'GST (net)', 'money'),
  col('sales', 'Sales', 'money'), col('returns', 'Returns', 'money'), col('net', 'Net sales', 'money'),
];

function group(list: Entry[], keyOf: (e: Entry) => string, head: (e: Entry) => Row) {
  const map = new Map<string, Row & Record<'sold' | 'returned' | 'gross' | 'discount' | 'gst' | 'sales' | 'returns' | 'net' | 'taxable' | 'cost', number>>();
  for (const e of list) {
    const key = keyOf(e);
    const r = map.get(key) ?? { ...head(e), sold: 0, returned: 0, gross: 0, discount: 0, gst: 0, sales: 0, returns: 0, net: 0, taxable: 0, cost: 0 };
    for (const k of ['sold', 'returned', 'gross', 'discount', 'gst', 'sales', 'returns', 'taxable', 'cost'] as const) r[k] = roundMoney(r[k] + e[k]);
    r.net = roundMoney(r.sales - r.returns);
    map.set(key, r);
  }
  return [...map.values()];
}
const bySales = (rows: ReturnType<typeof group>) => rows.sort((a, b) => b.net - a.net);

// ─── Each report ────────────────────────────────────────────────────────────

type Result = { columns: SalesReportColumn[]; rows: Row[]; note?: string; noTotal?: string[] };

async function money(q: SalesReportQuery, branchId: string | undefined, mode?: SalesPayMode) {
  return prisma.salesPayment.findMany({
    where: {
      ...(branchId && { branchId }), createdAt: businessRange(q.from, q.to), ...((mode ?? q.mode) && { mode: mode ?? q.mode }),
      invoice: { ...(q.gst !== undefined && { isGst: q.gst }), ...(hasProductFilter(q) && { lines: { some: { product: productFilter(q) } } }) },
    },
    include: { invoice: { select: { invoiceNumber: true, customerName: true, customerPhone: true } }, receivedBy: { select: { name: true } }, branch: { select: { code: true } } },
    orderBy: { createdAt: 'asc' },
  });
}

async function collectionOf(mode: 'CASH' | 'UPI', q: SalesReportQuery, branchId?: string): Promise<Result> {
  const rows = await money(q, branchId, mode);
  return {
    columns: [
      col('date', 'Date', 'date'), col('branch', 'Branch'), col('invoice', 'Invoice'), col('customer', 'Customer'), col('phone', 'Mobile'), col('reference', 'Reference'), col('by', 'By'),
      col('received', 'Received', 'money'), col('refunded', 'Refunded', 'money'), col('net', 'Net', 'money'),
    ],
    rows: rows.map((p) => {
      const amount = n(p.amount);
      const back = p.kind === 'REFUND';
      return {
        date: businessToday(p.createdAt), branch: p.branch.code, invoice: p.invoice.invoiceNumber, customer: p.invoice.customerName, phone: p.invoice.customerPhone, reference: p.reference, by: p.receivedBy.name,
        received: back ? 0 : amount, refunded: back ? amount : 0, net: back ? -amount : amount,
      };
    }),
  };
}

const PRODUCT_HEAD = [col('code', 'Part code'), col('name', 'Product'), col('brand', 'Brand'), col('model', 'Model')];
const productHead = (e: Entry): Row => ({ code: e.line.code, name: e.line.name, brand: e.line.brand, model: e.line.model });

async function stockReport(q: SalesReportQuery, branchId: string | undefined, cost: boolean): Promise<Result> {
  const branch = branchId ? { branchId } : {};
  const range = businessRange(q.from, q.to);
  const [products, before, during, settings, categoryName] = await Promise.all([
    prisma.salesProduct.findMany({ where: productFilter(q), orderBy: [{ category: 'asc' }, { name: 'asc' }] }),
    prisma.salesMovement.groupBy({ by: ['productId'], where: { ...branch, createdAt: { lt: range.gte } }, _sum: { quantity: true } }),
    prisma.salesMovement.groupBy({ by: ['productId', 'type'], where: { ...branch, createdAt: range }, _sum: { quantity: true } }),
    salesSettings(),
    categoryNames(),
  ]);
  const opening = new Map(before.map((r) => [r.productId, r._sum.quantity ?? 0]));
  const moved = new Map<string, Record<string, number>>();
  for (const r of during) moved.set(r.productId, { ...moved.get(r.productId), [r.type]: r._sum.quantity ?? 0 });
  return {
    columns: [
      col('category', 'Category'), ...PRODUCT_HEAD, col('opening', 'Opening', 'number'), col('in', 'Purchase / opening entry', 'number'), col('transfer', 'Sent (−) / received (+)', 'number'), col('sold', 'Sold', 'number'),
      col('returned', 'Returned', 'number'), col('other', 'Old phones / adjusted', 'number'), col('closing', 'Closing', 'number'), ...(cost ? [col('cost', 'Purchase rate', 'money'), col('costValue', 'Stock at cost', 'money')] : []),
      col('rate', 'Selling rate', 'money'), col('saleValue', 'Stock at selling rate', 'money'),
    ],
    noTotal: ['cost', 'rate'],
    note: cost ? 'Stock at cost uses the product’s purchase rate. For phones, the exact cost of each piece is on the Stock page.' : undefined,
    rows: products.flatMap((p) => {
      const m = moved.get(p.id) ?? {};
      const get = (...types: string[]) => types.reduce((s, t) => s + (m[t] ?? 0), 0);
      const start = opening.get(p.id) ?? 0;
      const closing = start + Object.values(m).reduce((a, b) => a + b, 0);
      if (!start && !Object.keys(m).length) return [];
      const rate = pieceCost(p, settings.costMethod);
      return [{
        category: categoryName(p.category), code: p.code, name: p.name, brand: p.brand, model: p.model, opening: start, in: get('OPENING', 'PURCHASE', 'PURCHASE_CANCEL'), transfer: get('TRANSFER_IN', 'TRANSFER_OUT'),
        sold: -get('SALE', 'SALE_CANCEL'), returned: get('RETURN'), other: get('EXCHANGE_IN', 'EXCHANGE_OUT', 'ADJUSTMENT'), closing, ...(cost && { cost: rate, costValue: roundMoney(rate * closing) }),
        rate: n(p.sellingPrice), saleValue: roundMoney(n(p.sellingPrice) * closing),
      }];
    }),
  };
}

async function purchaseReport(q: SalesReportQuery, branchId?: string): Promise<Result> {
  const categoryName = await categoryNames();
  const items = await prisma.salesPurchaseItem.findMany({
    where: { product: productFilter(q), purchase: { cancelledAt: null, purchaseDate: { gte: q.from, lte: q.to }, ...(branchId && { branchId }) } },
    include: { product: { select: { code: true, name: true, category: true, brand: true, model: true } }, purchase: { select: { purchaseDate: true, billNumber: true, supplier: { select: { name: true, gstin: true } } } } },
    orderBy: { purchase: { purchaseDate: 'asc' } },
  });
  return {
    columns: [
      col('date', 'Date', 'date'), col('supplier', 'Supplier'), col('gstin', 'GSTIN'), col('bill', 'Bill no.'), col('category', 'Category'), ...PRODUCT_HEAD, col('quantity', 'Qty', 'number'), col('rate', 'Rate after discount', 'money'),
      col('taxable', 'Taxable', 'money'), col('gst', 'GST', 'money'), col('total', 'Total', 'money'),
    ],
    noTotal: ['rate'],
    rows: items.map((i) => {
      const taxable = roundMoney(n(i.unitCost) * i.quantity);
      const gst = roundMoney((taxable * n(i.gstRate)) / 100);
      return {
        date: i.purchase.purchaseDate, supplier: i.purchase.supplier.name, gstin: i.purchase.supplier.gstin, bill: i.purchase.billNumber, category: categoryName(i.product.category), code: i.product.code, name: i.product.name,
        brand: i.product.brand, model: i.product.model, quantity: i.quantity, rate: n(i.unitCost), taxable, gst, total: roundMoney(taxable + gst),
      };
    }),
  };
}

async function build(key: SalesReportKey, q: SalesReportQuery, branchId: string | undefined, actor: Actor): Promise<Result> {
  switch (key) {
    case 'cash': return collectionOf('CASH', q, branchId);
    case 'upi': return collectionOf('UPI', q, branchId);
    case 'stock': return stockReport(q, branchId, seesCost(actor));
    case 'purchase': return purchaseReport(q, branchId);
    case 'collection': {
      const days = new Map<string, Row>();
      for (const p of await money(q, branchId)) {
        const date = businessToday(p.createdAt);
        const r = days.get(date) ?? { date, ...Object.fromEntries(SALES_PAY_MODES.map((m) => [m, 0])), total: 0 };
        const amount = (p.kind === 'REFUND' ? -1 : 1) * n(p.amount);
        r[p.mode] = roundMoney((r[p.mode] as number) + amount);
        r.total = roundMoney((r.total as number) + amount);
        days.set(date, r);
      }
      return { columns: [col('date', 'Date', 'date'), ...SALES_PAY_MODES.map((m) => col(m, SALES_PAY_MODE_LABELS[m], 'money')), col('total', 'Total', 'money')], rows: [...days.values()], note: 'Received less refunded.' };
    }
    case 'outstanding': {
      const rows = await prisma.salesInvoice.findMany({
        where: { ...invoiceFilter(q, branchId), due: { gt: 0 }, createdAt: businessRange(q.from, q.to), ...(hasProductFilter(q) && { lines: { some: { product: productFilter(q) } } }) },
        select: { ...invoiceSelect, returnAdjusted: true },
        orderBy: { createdAt: 'asc' },
      });
      return {
        columns: [
          col('date', 'Date', 'date'), col('branch', 'Branch'), col('invoice', 'Invoice'), col('customer', 'Customer'), col('phone', 'Mobile'), col('total', 'Bill', 'money'), col('paid', 'Received', 'money'),
          col('returned', 'Less returns', 'money'), col('due', 'Balance due', 'money'), col('days', 'Days', 'number'),
        ],
        noTotal: ['days'],
        rows: rows.map((i) => ({
          date: businessToday(i.createdAt), branch: i.branch.code, invoice: i.invoiceNumber, customer: i.customerName, phone: i.customerPhone, total: n(i.total), paid: n(i.paid), returned: n(i.returnAdjusted), due: n(i.due),
          days: Math.round((Date.parse(businessToday()) - Date.parse(businessToday(i.createdAt))) / 86_400_000),
        })),
      };
    }
  }

  const [list, categoryName] = await Promise.all([entries(q, branchId), categoryNames()]);
  const simple = (label: string, keyOf: (e: Entry) => string): Result => ({ columns: [col('label', label), ...SALES_COLUMNS], rows: bySales(group(list, keyOf, (e) => ({ label: keyOf(e) }))) });
  switch (key) {
    case 'daily':
      return {
        columns: [col('date', 'Date', 'date'), col('branch', 'Branch'), col('invoice', 'Invoice'), col('customer', 'Customer'), col('phone', 'Mobile'), col('type', 'Bill'), ...SALES_COLUMNS, col('due', 'Balance due', 'money')],
        rows: group(list, (e) => `${e.invoice.id}|${e.sold ? 'S' : businessToday(e.at)}`, (e) => ({
          date: businessToday(e.at), branch: e.invoice.branch.code, invoice: e.invoice.invoiceNumber, customer: e.invoice.customerName, phone: e.invoice.customerPhone, type: e.sold ? (e.invoice.isGst ? 'GST' : 'Non-GST') : 'Return',
          due: e.sold ? n(e.invoice.due) : 0,
        })).sort((a, b) => String(a.date).localeCompare(String(b.date))),
      };
    case 'date':
      return { columns: [col('date', 'Date', 'date'), ...SALES_COLUMNS], rows: group(list, (e) => businessToday(e.at), (e) => ({ date: businessToday(e.at) })).sort((a, b) => String(a.date).localeCompare(String(b.date))) };
    case 'product': return { columns: [col('name', 'Product'), col('brand', 'Brand'), col('model', 'Model'), ...SALES_COLUMNS], rows: bySales(group(list, (e) => e.line.name, productHead)) };
    case 'code': return { columns: [...PRODUCT_HEAD, ...SALES_COLUMNS], rows: group(list, (e) => e.line.code, productHead).sort((a, b) => String(a.code).localeCompare(String(b.code))) };
    case 'category': return simple('Category', (e) => categoryName(e.line.category));
    case 'subcategory': return simple('Subcategory', (e) => `${categoryName(e.line.category)} › ${e.line.subcategory ?? 'None'}`);
    case 'brand': return simple('Brand', (e) => e.line.brand ?? 'No brand');
    case 'model': return simple('Model', (e) => [e.line.brand, e.line.model].filter(Boolean).join(' ') || 'No model');
    case 'customer':
      return {
        columns: [col('customer', 'Customer'), col('phone', 'Mobile'), col('bills', 'Bills', 'number'), ...SALES_COLUMNS],
        rows: bySales(group(list, (e) => e.invoice.customerPhone, (e) => ({
          customer: e.invoice.customerName, phone: e.invoice.customerPhone, bills: new Set(list.filter((x) => x.sold && x.invoice.customerPhone === e.invoice.customerPhone).map((x) => x.invoice.id)).size,
        }))),
      };
    case 'gst': {
      const rows = new Map<string, Row>();
      for (const e of list) {
        const type = !e.invoice.isGst ? 'Non-GST' : e.invoice.isInterState ? 'GST (other state)' : 'GST';
        const k = `${type}|${e.line.gstRate}`;
        const r = rows.get(k) ?? { type, rate: e.line.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
        const put = (f: string, v: number) => { r[f] = roundMoney((r[f] as number) + v); };
        put('taxable', e.taxable);
        if (e.invoice.isInterState) put('igst', e.gst);
        else (put('cgst', e.gst / 2), put('sgst', e.gst / 2));
        put('total', e.taxable + e.gst);
        rows.set(k, r);
      }
      return {
        columns: [col('type', 'Bill type'), col('rate', 'GST %', 'percent'), col('taxable', 'Taxable', 'money'), col('cgst', 'CGST', 'money'), col('sgst', 'SGST', 'money'), col('igst', 'IGST', 'money'), col('total', 'Total', 'money')],
        rows: [...rows.values()].sort((a, b) => String(a.type).localeCompare(String(b.type)) || (a.rate as number) - (b.rate as number)),
        note: 'Net of returns received in this period.',
      };
    }
    case 'profit':
      return {
        columns: [...PRODUCT_HEAD, col('sold', 'Qty sold', 'number'), col('returned', 'Qty returned', 'number'), col('taxable', 'Net sales without GST', 'money'), col('cost', 'Cost of goods sold', 'money'), col('profit', 'Gross profit', 'money'), col('margin', 'Margin', 'percent')],
        rows: group(list, (e) => e.line.code, productHead).map((r) => ({ ...r, profit: roundMoney(r.taxable - r.cost), margin: r.taxable > 0 ? roundMoney(((r.taxable - r.cost) / r.taxable) * 100) : null })).sort((a, b) => b.profit - a.profit),
        note: 'Net sales (after discount and returns, without GST) − purchase cost. Expenses are in the Cash Book.',
      };
  }
  throw HttpError.notFound('Report not found');
}

export async function report(key: string, q: SalesReportQuery, actor: Actor): Promise<SalesReportDto> {
  if (!(key in SALES_REPORTS)) throw HttpError.notFound('Report not found');
  const k = key as SalesReportKey;
  if (!salesReportsFor(actor.can).includes(k)) throw HttpError.forbidden('Your role does not have access to this report');
  if (q.from > q.to) throw HttpError.badRequest('From date is after To date');
  const { columns, rows, note, noTotal = [] } = await build(k, q, viewBranch(actor, q.branchId), actor);
  const summed = columns.filter((c) => (c.type === 'money' || c.type === 'number') && !noTotal.includes(c.key));
  const totals = Object.fromEntries(summed.map((c) => [c.key, sum(rows.map((r) => Number(r[c.key] ?? 0)))]));
  if (k === 'profit' && totals.taxable! > 0) totals.margin = roundMoney((totals.profit! / totals.taxable!) * 100);
  // Only the columns on show leave the server.
  const keys = columns.map((c) => c.key);
  return { title: SALES_REPORTS[k], columns, rows: rows.map((r) => Object.fromEntries(keys.map((x) => [x, r[x] ?? null]))), totals, note: note ?? null };
}

// ─── Dashboard ──────────────────────────────────────────────────────────────

export async function dashboard(actor: Actor, requested?: string): Promise<SalesDashboardDto> {
  const branchId = viewBranch(actor, requested);
  const branch = branchId ? { branchId } : {};
  const today = businessToday();
  const [month, payments, due, products, stocks, phones, incoming, settings] = await Promise.all([
    entries({ from: `${today.slice(0, 8)}01`, to: today }, branchId),
    prisma.salesPayment.groupBy({ by: ['mode', 'kind'], where: { ...branch, createdAt: businessRange(today, today) }, _sum: { amount: true } }),
    prisma.salesInvoice.aggregate({ where: { ...branch, status: 'ACTIVE', due: { gt: 0 } }, _sum: { due: true }, _count: { _all: true } }),
    prisma.salesProduct.findMany({ where: { isActive: true }, select: { id: true, sellingPrice: true, reorderLevel: true, latestCost: true, averageCost: true } }),
    prisma.salesStock.groupBy({ by: ['productId'], where: branch, _sum: { quantity: true } }),
    prisma.salesUnit.groupBy({ by: ['productId'], where: { ...branch, status: 'IN_STOCK' }, _sum: { cost: true } }),
    prisma.salesTransfer.count({ where: { status: 'SENT', ...(branchId && { toBranchId: branchId }) } }),
    salesSettings(),
  ]);
  const money = actor.can.has('salesFigures');
  const day = month.filter((e) => businessToday(e.at) === today);
  const bills = (list: Entry[]) => new Set(list.filter((e) => e.sold).map((e) => e.invoice.id)).size;
  const held = new Map(stocks.map((s) => [s.productId, s._sum.quantity ?? 0]));
  const phoneCost = new Map(phones.map((p) => [p.productId, n(p._sum.cost)]));
  const collected = Object.fromEntries(SALES_PAY_MODES.map((m) => [m, sum(payments.filter((p) => p.mode === m).map((p) => (p.kind === 'REFUND' ? -1 : 1) * n(p._sum.amount)))])) as Record<SalesPayMode, number>;
  return {
    today: money ? { bills: bills(day), sales: sum(day.map((e) => e.sales)), returns: sum(day.map((e) => e.returns)), collected } : null,
    month: money ? { bills: bills(month), sales: sum(month.map((e) => e.sales - e.returns)), profit: actor.can.has('profit') ? sum(month.map((e) => e.taxable - e.cost)) : null } : null,
    due: money ? { bills: due._count._all, amount: n(due._sum.due) } : null,
    stock: {
      pieces: [...held.values()].reduce((a, b) => a + b, 0),
      // Products this branch has handled and is about to run out of.
      low: products.filter((p) => held.has(p.id) && held.get(p.id)! <= p.reorderLevel).length,
      saleValue: sum(products.map((p) => (held.get(p.id) ?? 0) * n(p.sellingPrice))),
      costValue: seesCost(actor) ? sum(products.map((p) => phoneCost.get(p.id) ?? (held.get(p.id) ?? 0) * pieceCost(p, settings.costMethod))) : null,
    },
    incoming,
  };
}

// ─── Branch overview ────────────────────────────────────────────────────────

/** Every branch that bills customers, with whether it can start (GSTIN entered). Super Admin only. */
export async function branchOverview(actor: Actor): Promise<SalesBranchOverview[]> {
  if (actor.role !== ROLES.SUPER_ADMIN) throw HttpError.forbidden('Only the Super Admin can see all branches');
  const today = businessToday();
  const [branches, settings, month, due, last, stock, incoming] = await Promise.all([
    prisma.branch.findMany({
      where: { isActive: true, type: { not: 'CENTRAL_STORE' } },
      select: { id: true, code: true, name: true, users: { where: { isActive: true, role: { in: [ROLES.BRANCH_MANAGER, ROLES.CCO] } }, select: { name: true }, orderBy: { name: 'asc' } } },
      orderBy: { name: 'asc' },
    }),
    prisma.salesBranchSettings.findMany({ select: { branchId: true, gstin: true } }),
    prisma.salesInvoice.groupBy({ by: ['branchId'], where: { status: 'ACTIVE', createdAt: businessRange(`${today.slice(0, 8)}01`, today) }, _sum: { total: true }, _count: { _all: true } }),
    prisma.salesInvoice.groupBy({ by: ['branchId'], where: { status: 'ACTIVE' }, _sum: { due: true } }),
    prisma.salesInvoice.groupBy({ by: ['branchId'], _max: { createdAt: true } }),
    prisma.salesStock.groupBy({ by: ['branchId'], _sum: { quantity: true } }),
    prisma.salesTransfer.groupBy({ by: ['toBranchId'], where: { status: 'SENT' }, _count: { _all: true } }),
  ]);
  return branches.map(({ users, ...b }) => {
    const of = <T extends { branchId: string }>(rows: T[]) => rows.find((r) => r.branchId === b.id);
    return {
      ...b, gstin: of(settings)?.gstin ?? null, staff: users.map((u) => u.name), monthBills: of(month)?._count._all ?? 0, monthSales: n(of(month)?._sum.total), due: n(of(due)?._sum.due),
      pieces: of(stock)?._sum.quantity ?? 0, incoming: incoming.find((t) => t.toBranchId === b.id)?._count._all ?? 0, lastBillAt: of(last)?._max.createdAt?.toISOString() ?? null,
    };
  });
}

// ─── Audit history ──────────────────────────────────────────────────────────

const describe = (v: unknown): string =>
  Array.isArray(v) ? v.map(describe).join(', ') : v && typeof v === 'object' ? Object.entries(v).filter(([, x]) => x !== null && x !== '').map(([k, x]) => `${k}: ${describe(x)}`).join(' · ') : String(v);

export async function auditHistory(q: { search?: string; from?: string; to?: string; branchId?: string; page: number; pageSize: number }, actor: Actor): Promise<Paginated<SalesAuditRow>> {
  assertCan(actor, 'history');
  const branchId = viewBranch(actor, q.branchId);
  const where: Prisma.AuditLogWhereInput = {
    entityType: { startsWith: 'sales_' },
    ...(branchId && { branchId }),
    ...((q.from || q.to) && { createdAt: optionalBusinessRange(q.from, q.to) }),
    ...(q.search && { OR: [{ action: { contains: q.search.replace(/\s+/g, '_'), mode: 'insensitive' } }, { actor: { name: { contains: q.search, mode: 'insensitive' } } }] }),
  };
  const [total, rows] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({ where, include: { actor: { select: { name: true } } }, orderBy: { id: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  const branches = new Map((await prisma.branch.findMany({ select: { id: true, code: true } })).map((b) => [b.id, b.code]));
  return {
    total, page: q.page, pageSize: q.pageSize,
    items: rows.map((r) => ({
      id: String(r.id), at: r.createdAt.toISOString(), action: r.action.replace(/^sales\./, '').replaceAll('_', ' '), by: r.actor?.name ?? '', branch: r.branchId ? (branches.get(r.branchId) ?? null) : null, details: describe(r.metadata ?? ''),
    })),
  };
}
