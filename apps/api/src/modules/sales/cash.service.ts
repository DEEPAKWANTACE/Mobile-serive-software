import {
  ROLES,
  roundMoney,
  SALES_CANCEL_ROLES,
  SALES_MONEY_ROLES,
  type SalesCashBookDto,
  type SalesCashQuery,
  type SalesClosingData,
  type SalesExpenseData,
  type SalesModeTotals,
  type SalesPayMode,
} from '@msm/shared';
import { businessRange, businessToday, startOfBusinessDay } from '../../lib/business-date.ts';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { assertRole, audit, viewBranch, workBranch } from './core.ts';

const empty = (): SalesModeTotals => ({ CASH: 0, UPI: 0, CARD: 0, EMI: 0, EXCHANGE: 0, CREDIT_NOTE: 0, total: 0 });
const add = (t: SalesModeTotals, mode: SalesPayMode, amount: number) => {
  t[mode] = roundMoney(t[mode] + amount);
  t.total = roundMoney(t.total + amount);
};

/** Cash that should be in the Sales drawer at the start of a business date. */
async function cashBefore(date: string, branchId?: string) {
  const branch = branchId ? { branchId } : {};
  const before = { createdAt: { lt: startOfBusinessDay(date) } };
  const [payments, expenses, suppliers] = await Promise.all([
    prisma.salesPayment.groupBy({ by: ['kind'], where: { ...branch, mode: 'CASH', ...before }, _sum: { amount: true } }),
    prisma.salesExpense.aggregate({ where: { ...branch, mode: 'CASH', voidedAt: null, expenseDate: { lt: date } }, _sum: { amount: true } }),
    prisma.salesSupplierPayment.aggregate({ where: { ...branch, mode: 'CASH', ...before }, _sum: { amount: true } }),
  ]);
  const taken = payments.reduce((s, p) => s + (p.kind === 'REFUND' ? -1 : 1) * (p._sum.amount?.toNumber() ?? 0), 0);
  return roundMoney(taken - (expenses._sum.amount?.toNumber() ?? 0) - (suppliers._sum.amount?.toNumber() ?? 0));
}

/** Money in and out of the Sales department only; the Service day book is separate. */
export async function cashBook(q: SalesCashQuery, actor: Actor): Promise<SalesCashBookDto> {
  const from = q.from ?? businessToday();
  const to = q.to ?? from;
  if (from > to) throw HttpError.badRequest('From date is after To date');
  const branchId = viewBranch(actor, q.branchId);
  const branch = branchId ? { branchId } : {};
  const createdAt = businessRange(from, to);
  const by = { select: { name: true } };
  const [payments, expenses, suppliers, openingCash, closing] = await Promise.all([
    prisma.salesPayment.findMany({ where: { ...branch, createdAt }, include: { receivedBy: by, invoice: { select: { invoiceNumber: true, customerName: true } } } }),
    prisma.salesExpense.findMany({ where: { ...branch, expenseDate: { gte: from, lte: to } }, include: { createdBy: by } }),
    prisma.salesSupplierPayment.findMany({ where: { ...branch, createdAt }, include: { createdBy: by, supplier: { select: { name: true } } } }),
    cashBefore(from, branchId),
    branchId && from === to ? prisma.salesDayClosing.findUnique({ where: { branchId_date: { branchId, date: from } }, include: { closedBy: by } }) : null,
  ]);

  const received = empty();
  const refunds = empty();
  const spent = empty();
  const supplierPayments = empty();
  for (const p of payments) add(p.kind === 'REFUND' ? refunds : received, p.mode, p.amount.toNumber());
  for (const e of expenses) if (!e.voidedAt) add(spent, e.mode, e.amount.toNumber());
  for (const s of suppliers) add(supplierPayments, s.mode, s.amount.toNumber());

  const entries: SalesCashBookDto['entries'] = [
    ...payments.map((p) => ({
      id: p.id, at: p.createdAt.toISOString(), kind: p.kind, text: `${p.invoice.invoiceNumber} · ${p.invoice.customerName}`, reference: p.reference, mode: p.mode, amount: p.amount.toNumber(),
      by: p.receivedBy.name, invoiceId: p.invoiceId, voided: null,
    })),
    ...expenses.map((e) => ({
      id: e.id, at: e.createdAt.toISOString(), kind: 'EXPENSE' as const, text: `${e.category}: ${e.description}`, reference: null, mode: e.mode, amount: e.amount.toNumber(),
      by: e.createdBy.name, invoiceId: null, voided: e.voidedAt ? (e.voidReason ?? 'Removed') : null,
    })),
    ...suppliers.map((s) => ({
      id: s.id, at: s.createdAt.toISOString(), kind: 'SUPPLIER' as const, text: s.supplier.name, reference: s.reference, mode: s.mode, amount: s.amount.toNumber(), by: s.createdBy.name, invoiceId: null, voided: null,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return {
    from, to, openingCash, received, refunds, expenses: spent, supplierPayments, entries,
    closingCash: roundMoney(openingCash + received.CASH - refunds.CASH - spent.CASH - supplierPayments.CASH),
    closing: closing && {
      expectedCash: closing.expectedCash.toNumber(), countedCash: closing.countedCash.toNumber(), difference: roundMoney(closing.countedCash.toNumber() - closing.expectedCash.toNumber()),
      note: closing.note, by: closing.closedBy.name, at: closing.closedAt.toISOString(),
    },
    canClose: !!branchId && from === to && SALES_MONEY_ROLES.includes(actor.role) && (!closing || SALES_CANCEL_ROLES.includes(actor.role)),
  };
}

/** An expense paid in several modes becomes one entry per mode. */
export async function addExpense(data: SalesExpenseData, actor: Actor) {
  assertRole(actor, SALES_MONEY_ROLES);
  const branchId = await workBranch(actor, data.branchId);
  const expenseDate = data.expenseDate ?? businessToday();
  if (expenseDate > businessToday()) throw HttpError.badRequest('Invalid request', { expenseDate: ['Date cannot be in the future'] });
  await prisma.$transaction(async (tx) => {
    for (const p of data.payments) {
      const row = await tx.salesExpense.create({ data: { branchId, category: data.category, description: data.description, amount: p.amount, mode: p.mode, expenseDate, createdById: actor.sub } });
      await audit(tx, actor, branchId, 'expense_added', 'sales_expense', row.id, { category: data.category, description: data.description, amount: p.amount, mode: p.mode, expenseDate });
    }
  });
}

export async function voidExpense(id: string, reason: string, actor: Actor) {
  assertRole(actor, [...SALES_CANCEL_ROLES, ROLES.ACCOUNTS], 'Only the Branch Manager or Accounts can remove an expense');
  const e = await prisma.salesExpense.findUnique({ where: { id }, select: { branchId: true, amount: true, category: true } });
  const scope = viewBranch(actor);
  if (!e || (scope && e.branchId !== scope)) throw HttpError.notFound('Expense not found');
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.salesExpense.updateMany({ where: { id, voidedAt: null }, data: { voidedAt: new Date(), voidedById: actor.sub, voidReason: reason } });
    if (!count) throw HttpError.conflict('This expense is already removed');
    await audit(tx, actor, e.branchId, 'expense_removed', 'sales_expense', id, { category: e.category, amount: e.amount.toNumber(), reason });
  });
}

export async function closeDay(data: SalesClosingData, actor: Actor) {
  const branchId = await workBranch(actor, data.branchId);
  if (data.date > businessToday()) throw HttpError.badRequest('This day has not started yet');
  const book = await cashBook({ branchId, from: data.date, to: data.date }, actor);
  if (!book.canClose) throw HttpError.forbidden('This day is already closed. Only the Branch Manager can close it again');
  const row = { expectedCash: book.closingCash, countedCash: data.countedCash, note: data.note ?? null, closedById: actor.sub, closedAt: new Date() };
  await prisma.$transaction(async (tx) => {
    const saved = await tx.salesDayClosing.upsert({ where: { branchId_date: { branchId, date: data.date } }, create: { branchId, date: data.date, ...row }, update: row });
    await audit(tx, actor, branchId, 'day_closed', 'sales_day_closing', saved.id, { date: data.date, expected: book.closingCash, counted: data.countedCash });
  });
}
