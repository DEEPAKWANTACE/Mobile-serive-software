import { ROLES, roundMoney, type SalesMovementType, type SalesPermission, type SalesPhoneData } from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { businessToday } from '../../lib/business-date.ts';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor as BaseActor } from '../../lib/request-context.ts';
import { recordAudit } from '../audit/audit.service.ts';

export type Tx = Prisma.TransactionClient;
/** Someone working in Sales, with what their role may do (Sales Role Settings). */
export type Actor = BaseActor & { can: ReadonlySet<SalesPermission> };

// ─── Access ─────────────────────────────────────────────────────────────────

/** At least one of these. */
export function assertCan(actor: Actor, need: SalesPermission | SalesPermission[], message?: string) {
  if (![need].flat().some((k) => actor.can.has(k))) throw HttpError.forbidden(message);
}
export const seesCost = (actor: Actor) => actor.can.has('cost');

export async function centralBranchId() {
  const central = await prisma.branch.findFirst({ where: { type: 'CENTRAL_STORE', isActive: true }, select: { id: true } });
  if (!central) throw HttpError.conflict('No active Central Store branch is set up');
  return central.id;
}

/** Branch whose records are shown; undefined = every branch (Super Admin and the Central Storekeeper only). */
export function viewBranch(actor: Actor, requested?: string | null): string | undefined {
  if (actor.role === ROLES.SUPER_ADMIN || actor.role === ROLES.CENTRAL_STOREKEEPER) return requested || undefined;
  if (!actor.branchId) throw HttpError.forbidden('User is not assigned to a branch');
  return actor.branchId;
}

/** Branch a change is made in. */
export async function workBranch(actor: Actor, requested?: string | null): Promise<string> {
  if (actor.role === ROLES.CENTRAL_STOREKEEPER) return actor.branchId ?? centralBranchId();
  if (actor.role === ROLES.SUPER_ADMIN) {
    if (!requested) throw HttpError.badRequest('Select a branch', { branchId: ['Select a branch'] });
    return requested;
  }
  if (!actor.branchId) throw HttpError.forbidden('User is not assigned to a branch');
  return actor.branchId;
}

export const audit = (tx: Tx, actor: Actor, branchId: string | null, action: string, entityType: `sales_${string}`, entityId: string, metadata: Prisma.InputJsonValue) =>
  recordAudit({ actorId: actor.sub, action: `sales.${action}`, entityType, entityId, branchId, metadata, ip: actor.ip }, tx);

/** Every typed word must match one of the fields. */
export const searchWords = (search?: string) => (search ?? '').split(/\s+/).filter(Boolean).slice(0, 8);

// ─── Numbers ────────────────────────────────────────────────────────────────

/** "2627" for April 2026 – March 2027. */
export function financialYear(ymd = businessToday()) {
  const [y, m] = ymd.split('-').map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${String(start).slice(2)}${String(start + 1).slice(2)}`;
}

export async function nextNumber(tx: Tx, key: string) {
  const row = await tx.salesCounter.upsert({ where: { key }, create: { key, lastValue: 1 }, update: { lastValue: { increment: 1 } }, select: { lastValue: true } });
  return row.lastValue;
}
/**
 * "PREFIX/2627/0001": one running series per prefix and financial year. At most 16 characters (the GST limit) for
 * a 6-character prefix. Branches that share a prefix share the series, so a number is never given twice.
 */
export const seriesNumber = (prefix: string, fy: string, n: number) => `${prefix}/${fy}/${String(n).padStart(4, '0')}`;
export async function nextSeriesNumber(tx: Tx, prefix: string) {
  const fy = financialYear();
  return seriesNumber(prefix, fy, await nextNumber(tx, `${prefix}/${fy}`));
}

// ─── Stock ──────────────────────────────────────────────────────────────────

type Movement = {
  productId: string;
  branchId: string;
  type: SalesMovementType;
  /** Signed: negative takes stock out. */
  quantity: number;
  actorId: string;
  unitCost?: number | null;
  imeis?: string[];
  reference?: string | null;
  note?: string | null;
};

/**
 * The only way Sales stock changes: updates the branch quantity and adds a ledger row in the caller's transaction.
 * Taking out uses a conditional update, so stock never goes below zero even when two counters sell at once.
 */
export async function moveStock(tx: Tx, m: Movement) {
  const key = { productId_branchId: { productId: m.productId, branchId: m.branchId } };
  if (m.quantity < 0) {
    const { count } = await tx.salesStock.updateMany({
      where: { productId: m.productId, branchId: m.branchId, quantity: { gte: -m.quantity } },
      data: { quantity: { increment: m.quantity } },
    });
    if (!count) {
      const p = await tx.salesProduct.findUnique({ where: { id: m.productId }, select: { name: true, stocks: { where: { branchId: m.branchId }, select: { quantity: true } } } });
      throw HttpError.conflict(`Not enough stock of ${p?.name ?? 'this product'}: ${p?.stocks[0]?.quantity ?? 0} available`);
    }
  } else {
    await tx.salesStock.upsert({ where: key, create: { productId: m.productId, branchId: m.branchId, quantity: m.quantity }, update: { quantity: { increment: m.quantity } } });
  }
  const { quantity: balanceAfter } = await tx.salesStock.findUniqueOrThrow({ where: key, select: { quantity: true } });
  await tx.salesMovement.create({
    data: {
      productId: m.productId, branchId: m.branchId, type: m.type, quantity: m.quantity, balanceAfter, unitCost: m.unitCost ?? null,
      imeis: m.imeis ?? [], reference: m.reference ?? null, note: m.note ?? null, createdById: m.actorId,
    },
  });
}

/** Of these IMEIs, the ones that belong to a phone already in stock (or on its way between branches). */
export async function imeisInStock(db: Tx | typeof prisma, imeis: string[]) {
  if (!imeis.length) return [];
  const rows = await db.salesUnit.findMany({
    where: { activeImei: { not: null }, OR: [{ imei1: { in: imeis } }, { imei2: { in: imeis } }] },
    select: { imei1: true, imei2: true },
  });
  return imeis.filter((i) => rows.some((r) => r.imei1 === i || r.imei2 === i));
}

export const imeisOf = (phones: { imei1: string; imei2?: string | null }[]) => phones.flatMap((p) => (p.imei2 ? [p.imei1, p.imei2] : [p.imei1]));

export async function addPhones(tx: Tx, { productId, branchId, phones, cost, purchaseId }: {
  productId: string; branchId: string;
  /** `cost` of a phone overrides the common one. */
  phones: (SalesPhoneData & { cost?: number })[];
  cost: number; purchaseId?: string;
}) {
  const taken = await imeisInStock(tx, imeisOf(phones));
  if (taken.length) throw HttpError.conflict(`Already in stock: IMEI ${taken.slice(0, 5).join(', ')}`);
  await tx.salesUnit.createMany({
    data: phones.map((p) => ({
      productId, branchId, imei1: p.imei1, imei2: p.imei2 ?? null, activeImei: p.imei1, cost: p.cost ?? cost, sellingPrice: p.sellingPrice ?? null, purchaseId: purchaseId ?? null,
    })),
  });
}

/** Bring a sold phone back into stock. Fails when the same IMEI was entered again meanwhile. */
export async function restockPhone(tx: Tx, unit: { id: string; imei1: string; imei2: string | null }, branchId: string) {
  const taken = await imeisInStock(tx, imeisOf([unit]));
  if (taken.length) throw HttpError.conflict(`IMEI ${taken[0]} is already in stock again`);
  await tx.salesUnit.update({ where: { id: unit.id }, data: { status: 'IN_STOCK', activeImei: unit.imei1, branchId } });
}

/** Newest and average purchase cost after `quantity` pieces come in at `cost`. Call before the stock is added. */
export async function recordCost(tx: Tx, productId: string, quantity: number, cost: number) {
  const [p, held] = await Promise.all([
    tx.salesProduct.findUniqueOrThrow({ where: { id: productId }, select: { averageCost: true } }),
    tx.salesStock.aggregate({ where: { productId }, _sum: { quantity: true } }),
  ]);
  const before = held._sum.quantity ?? 0;
  const average = (before * p.averageCost.toNumber() + quantity * cost) / (before + quantity);
  await tx.salesProduct.update({ where: { id: productId }, data: { latestCost: cost, averageCost: roundMoney(average) } });
}

/** Cost of one piece that is not tracked by IMEI, by the method chosen in Sales Settings. */
export const pieceCost = (p: { latestCost: Prisma.Decimal; averageCost: Prisma.Decimal }, method: string) => (method === 'AVERAGE' ? p.averageCost : p.latestCost).toNumber();

/** Serialises changes to one row (invoice, credit note) for the rest of the transaction. */
export async function lockRow(tx: Tx, table: 'sales_invoices' | 'sales_returns' | 'sales_transfers' | 'sales_purchases', id: string) {
  // `table` is one of the fixed names above, never user input.
  await tx.$queryRawUnsafe(`SELECT id FROM ${table} WHERE id = $1::uuid FOR UPDATE`, id);
}

export const sum = (values: number[]) => roundMoney(values.reduce((a, b) => a + b, 0));
