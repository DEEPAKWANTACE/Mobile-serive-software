import {
  ROLES,
  SALES_ADJUST_ROLES,
  SALES_BILLING_ROLES,
  type Paginated,
  type SalesAdjustData,
  type SalesLedgerQuery,
  type SalesLedgerRow,
  type SalesTransferData,
  type SalesTransferDto,
  type SalesTransferQuery,
  type SalesUnitDto,
  type SalesUnitQuery,
} from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { optionalBusinessRange } from '../../lib/business-date.ts';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { addPhones, assertRole, audit, lockRow, moveStock, nextSeriesNumber, pieceCost, recordCost, seesCost, viewBranch, workBranch } from './core.ts';
import { productSearch } from './products.service.ts';
import { salesSettings } from './settings.service.ts';

const branchRef = { select: { id: true, code: true, name: true } } as const;

// ─── Phones (IMEI-wise stock) ───────────────────────────────────────────────

export async function listUnits(q: SalesUnitQuery, actor: Actor): Promise<SalesUnitDto[]> {
  const branchId = viewBranch(actor, q.branchId);
  const cost = seesCost(actor);
  const rows = await prisma.salesUnit.findMany({
    where: {
      ...(branchId && { branchId }),
      ...(q.productId && { productId: q.productId }),
      ...(q.status && { status: q.status }),
      ...(q.search && {
        OR: [
          { imei1: { contains: q.search } }, { imei2: { contains: q.search } },
          { product: { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { code: { contains: q.search, mode: 'insensitive' } }] } },
        ],
      }),
    },
    include: {
      branch: branchRef,
      product: { select: { code: true, name: true, sellingPrice: true } },
      invoiceLines: { where: { invoice: { status: 'ACTIVE' } }, orderBy: { invoice: { createdAt: 'desc' } }, take: 1, select: { invoice: { select: { id: true, invoiceNumber: true, customerName: true } } } },
    },
    orderBy: { createdAt: 'desc' },
    take: 500,
  });
  return rows.map((u) => {
    const sold = u.status === 'SOLD' ? u.invoiceLines[0]?.invoice : undefined;
    return {
      id: u.id, productId: u.productId, code: u.product.code, name: u.product.name, imei1: u.imei1, imei2: u.imei2, status: u.status, branch: u.branch,
      sellingPrice: (u.sellingPrice ?? u.product.sellingPrice).toNumber(), ownPrice: !!u.sellingPrice, cost: cost ? u.cost.toNumber() : null,
      createdAt: u.createdAt.toISOString(),
      sale: sold ? { invoiceId: sold.id, invoiceNumber: sold.invoiceNumber, customer: sold.customerName } : null,
    };
  });
}

/** Own selling rate for one phone (second-hand phones differ from each other). */
export async function setUnitPrice(id: string, sellingPrice: number | null, actor: Actor) {
  assertRole(actor, SALES_ADJUST_ROLES);
  const unit = await prisma.salesUnit.findUnique({ where: { id }, select: { branchId: true, status: true, imei1: true, sellingPrice: true } });
  if (!unit) throw HttpError.notFound('Phone not found');
  if (actor.role === ROLES.BRANCH_MANAGER && unit.branchId !== actor.branchId) throw HttpError.forbidden();
  if (unit.status !== 'IN_STOCK') throw HttpError.conflict('This phone is not in stock');
  await prisma.$transaction(async (tx) => {
    await tx.salesUnit.update({ where: { id }, data: { sellingPrice } });
    await audit(tx, actor, unit.branchId, 'phone_price_changed', 'sales_unit', id, { imei: unit.imei1, from: unit.sellingPrice?.toNumber() ?? null, to: sellingPrice });
  });
}

// ─── Adjustments ────────────────────────────────────────────────────────────

export async function adjust(data: SalesAdjustData, actor: Actor) {
  assertRole(actor, SALES_ADJUST_ROLES);
  const branchId = await workBranch(actor, data.branchId);
  const product = await prisma.salesProduct.findUnique({ where: { id: data.productId }, select: { id: true, code: true, name: true, category: true, latestCost: true, averageCost: true } });
  if (!product) throw HttpError.badRequest('Invalid request', { productId: ['Select a product'] });
  const isMobile = product.category === 'MOBILE';
  const adding = data.quantity > 0;
  if (isMobile && adding && data.phones.length !== data.quantity) throw HttpError.badRequest('Invalid request', { phones: [`Enter the IMEI of all ${data.quantity} phones`] });
  if (isMobile && !adding && data.unitIds.length !== -data.quantity) throw HttpError.badRequest('Invalid request', { unitIds: ['Tick the phones to remove'] });
  if (data.opening && !adding) throw HttpError.badRequest('Invalid request', { quantity: ['Opening stock is added, not removed'] });
  const cost = data.unitCost || pieceCost(product, (await salesSettings()).costMethod);
  if (adding && !cost) throw HttpError.badRequest('Invalid request', { unitCost: ['Enter the purchase rate per piece'] });

  await prisma.$transaction(async (tx) => {
    let imeis = data.phones.map((p) => p.imei1);
    if (adding) {
      await recordCost(tx, product.id, data.quantity, cost);
      if (isMobile) await addPhones(tx, { productId: product.id, branchId, phones: data.phones, cost });
    } else if (isMobile) {
      const where = { id: { in: data.unitIds }, productId: product.id, branchId, status: 'IN_STOCK' as const };
      imeis = (await tx.salesUnit.findMany({ where, select: { imei1: true } })).map((u) => u.imei1);
      const { count } = await tx.salesUnit.updateMany({ where, data: { status: 'REMOVED', activeImei: null } });
      if (count !== -data.quantity) throw HttpError.conflict('One of these phones is no longer in stock. Refresh and try again.');
    }
    await moveStock(tx, {
      productId: product.id, branchId, type: data.opening ? 'OPENING' : 'ADJUSTMENT', quantity: data.quantity, unitCost: adding ? cost : null,
      imeis: isMobile ? imeis : [], note: data.reason, actorId: actor.sub,
    });
    await audit(tx, actor, branchId, data.opening ? 'opening_stock_added' : 'stock_adjusted', 'sales_stock', product.id, { code: product.code, quantity: data.quantity, reason: data.reason, ...(isMobile && { imeis }) });
  });
}

// ─── Ledger ─────────────────────────────────────────────────────────────────

export async function ledger(q: SalesLedgerQuery, actor: Actor): Promise<Paginated<SalesLedgerRow>> {
  const branchId = viewBranch(actor, q.branchId);
  const cost = seesCost(actor);
  const where: Prisma.SalesMovementWhereInput = {
    ...(branchId && { branchId }),
    ...(q.productId && { productId: q.productId }),
    ...(q.type && { type: q.type }),
    ...((q.from || q.to) && { createdAt: optionalBusinessRange(q.from, q.to) }),
    ...(q.search && {
      OR: [
        { product: { AND: productSearch(q.search) } },
        { reference: { contains: q.search, mode: 'insensitive' } },
        { note: { contains: q.search, mode: 'insensitive' } },
        { imeis: { has: q.search } },
      ],
    }),
  };
  const [total, rows] = await Promise.all([
    prisma.salesMovement.count({ where }),
    prisma.salesMovement.findMany({
      where,
      include: { product: { select: { code: true, name: true } }, branch: { select: { code: true } }, createdBy: { select: { name: true } } },
      // The id is time-ordered, so it settles rows written in the same moment.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  return {
    total, page: q.page, pageSize: q.pageSize,
    items: rows.map((m) => ({
      id: m.id, at: m.createdAt.toISOString(), type: m.type, code: m.product.code, name: m.product.name, branch: m.branch.code, quantity: m.quantity,
      balanceAfter: m.balanceAfter, unitCost: cost ? (m.unitCost?.toNumber() ?? null) : null, imeis: m.imeis, reference: m.reference, note: m.note, by: m.createdBy.name,
    })),
  };
}

// ─── Sending stock between the Main Store and branches ──────────────────────

const transferInclude = {
  fromBranch: branchRef,
  toBranch: branchRef,
  sentBy: { select: { name: true } },
  receivedBy: { select: { name: true } },
  lines: { include: { product: { select: { code: true, name: true, category: true } } } },
} satisfies Prisma.SalesTransferInclude;
type TransferRow = Prisma.SalesTransferGetPayload<{ include: typeof transferInclude }>;

/** Is this branch the actor's own side of a transfer? The Central Storekeeper stands for the Central Store. */
async function ownSide(actor: Actor) {
  if (actor.role === ROLES.SUPER_ADMIN) return () => true;
  const own = actor.branchId ?? (actor.role === ROLES.CENTRAL_STOREKEEPER ? await workBranch(actor) : null);
  return (branchId: string) => branchId === own;
}
const RECEIVE_ROLES = [...SALES_BILLING_ROLES, ROLES.CENTRAL_STOREKEEPER];

const toTransferDto = (t: TransferRow, actor: Actor, isOwn: (id: string) => boolean): SalesTransferDto => ({
  id: t.id, transferNumber: t.transferNumber, status: t.status, from: t.fromBranch, to: t.toBranch, note: t.note, sentBy: t.sentBy.name, sentAt: t.sentAt.toISOString(),
  receivedBy: t.receivedBy?.name ?? null, receivedAt: t.receivedAt?.toISOString() ?? null,
  canReceive: t.status === 'SENT' && RECEIVE_ROLES.includes(actor.role) && isOwn(t.toBranchId),
  canCancel: t.status === 'SENT' && SALES_ADJUST_ROLES.includes(actor.role) && isOwn(t.fromBranchId),
  lines: t.lines.map((l) => ({ code: l.product.code, name: l.product.name, category: l.product.category, quantity: l.quantity, imeis: l.imeis })),
});

export async function listTransfers(q: SalesTransferQuery, actor: Actor): Promise<Paginated<SalesTransferDto>> {
  const branchId = viewBranch(actor, q.branchId);
  const where: Prisma.SalesTransferWhereInput = {
    AND: [
      branchId ? { OR: [{ fromBranchId: branchId }, { toBranchId: branchId }] } : {},
      q.search
        ? {
            OR: [
              { transferNumber: { contains: q.search, mode: 'insensitive' } },
              { lines: { some: { OR: [{ imeis: { has: q.search } }, { product: { AND: productSearch(q.search) } }] } } },
            ],
          }
        : {},
    ],
    ...(q.status && { status: q.status }),
    ...((q.from || q.to) && { sentAt: optionalBusinessRange(q.from, q.to) }),
  };
  const [total, rows, isOwn] = await Promise.all([
    prisma.salesTransfer.count({ where }),
    prisma.salesTransfer.findMany({ where, include: transferInclude, orderBy: { sentAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ownSide(actor),
  ]);
  return { total, page: q.page, pageSize: q.pageSize, items: rows.map((t) => toTransferDto(t, actor, isOwn)) };
}

export async function sendTransfer(data: SalesTransferData, actor: Actor) {
  assertRole(actor, SALES_ADJUST_ROLES, 'Only the Main Store or the Branch Manager can send stock');
  const fromBranchId = await workBranch(actor, data.fromBranchId);
  if (fromBranchId === data.toBranchId) throw HttpError.badRequest('Invalid request', { toBranchId: ['Select a different branch'] });
  const to = await prisma.branch.findUnique({ where: { id: data.toBranchId }, select: { isActive: true, name: true } });
  if (!to?.isActive) throw HttpError.badRequest('Invalid request', { toBranchId: ['Select an active branch'] });
  const products = new Map((await prisma.salesProduct.findMany({ where: { id: { in: data.lines.map((l) => l.productId) } }, select: { id: true, code: true, name: true, category: true } })).map((p) => [p.id, p]));
  // Same product order everywhere, so two transfers at once cannot block each other.
  const lines = [...data.lines].sort((a, b) => a.productId.localeCompare(b.productId));

  return prisma.$transaction(async (tx) => {
    const transferNumber = await nextSeriesNumber(tx, 'ST');
    const created: Prisma.SalesTransferLineCreateWithoutTransferInput[] = [];
    for (const l of lines) {
      const p = products.get(l.productId);
      if (!p) throw HttpError.badRequest('A selected product no longer exists');
      let imeis: string[] = [];
      if (p.category === 'MOBILE') {
        if (new Set(l.unitIds).size !== l.quantity) throw HttpError.badRequest(`Select the IMEI of every ${p.name}`);
        const where = { id: { in: l.unitIds }, productId: p.id, branchId: fromBranchId, status: 'IN_STOCK' as const };
        imeis = (await tx.salesUnit.findMany({ where, select: { imei1: true } })).map((u) => u.imei1);
        const { count } = await tx.salesUnit.updateMany({ where, data: { status: 'IN_TRANSIT' } });
        if (count !== l.quantity) throw HttpError.conflict(`A selected ${p.name} is no longer in stock. Refresh and try again.`);
      }
      await moveStock(tx, { productId: p.id, branchId: fromBranchId, type: 'TRANSFER_OUT', quantity: -l.quantity, imeis, reference: transferNumber, note: `To ${to.name}`, actorId: actor.sub });
      created.push({ product: { connect: { id: p.id } }, quantity: l.quantity, unitIds: p.category === 'MOBILE' ? l.unitIds : [], imeis });
    }
    const row = await tx.salesTransfer.create({ data: { transferNumber, fromBranchId, toBranchId: data.toBranchId, note: data.note ?? null, sentById: actor.sub, lines: { create: created } }, select: { id: true } });
    await audit(tx, actor, fromBranchId, 'stock_sent', 'sales_transfer', row.id, { transferNumber, to: to.name, pieces: lines.reduce((s, l) => s + l.quantity, 0) });
    return { id: row.id, transferNumber };
  }, { timeout: 30_000 });
}

/** Receive at the branch, or call the stock back: either way the pieces arrive in one branch's stock. */
async function settle(id: string, actor: Actor, outcome: 'RECEIVED' | 'CANCELLED') {
  const isOwn = await ownSide(actor);
  await prisma.$transaction(async (tx) => {
    await lockRow(tx, 'sales_transfers', id);
    const t = await tx.salesTransfer.findUnique({ where: { id }, include: transferInclude });
    if (!t) throw HttpError.notFound('Transfer not found');
    const dto = toTransferDto(t, actor, isOwn);
    if (t.status !== 'SENT') throw HttpError.conflict(`This stock was already ${t.status === 'RECEIVED' ? 'received' : 'called back'}`);
    if (outcome === 'RECEIVED' ? !dto.canReceive : !dto.canCancel) throw HttpError.forbidden();
    const branchId = outcome === 'RECEIVED' ? t.toBranchId : t.fromBranchId;
    for (const l of [...t.lines].sort((a, b) => a.productId.localeCompare(b.productId))) {
      if (l.unitIds.length) await tx.salesUnit.updateMany({ where: { id: { in: l.unitIds }, status: 'IN_TRANSIT' }, data: { status: 'IN_STOCK', branchId } });
      await moveStock(tx, {
        productId: l.productId, branchId, type: 'TRANSFER_IN', quantity: l.quantity, imeis: l.imeis, reference: t.transferNumber,
        note: outcome === 'RECEIVED' ? `From ${t.fromBranch.name}` : 'Called back', actorId: actor.sub,
      });
    }
    await tx.salesTransfer.update({ where: { id }, data: { status: outcome, receivedById: actor.sub, receivedAt: new Date() } });
    await audit(tx, actor, branchId, outcome === 'RECEIVED' ? 'stock_received' : 'stock_called_back', 'sales_transfer', id, { transferNumber: t.transferNumber });
  }, { timeout: 30_000 });
}
export const receiveTransfer = (id: string, actor: Actor) => settle(id, actor, 'RECEIVED');
export const cancelTransfer = (id: string, actor: Actor) => settle(id, actor, 'CANCELLED');
