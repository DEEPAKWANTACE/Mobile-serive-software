import {
  ROLES,
  STOCK_TRANSFER_VIEWS,
  STORE_ROLES,
  type StockTransferCreateData,
  type StockTransferDto,
  type StockTransferListDto,
  type StockTransferListQuery,
  type StockTransferReceiveData,
  type StockTransferRequestData,
  type StockTransferView,
} from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { assertBranchAccess } from '../../lib/access.ts';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { optionalBusinessRange } from '../../lib/business-date.ts';
import { pageArgs, toPage } from '../../lib/pagination.ts';
import { recordAudit } from '../audit/audit.service.ts';
import { partFilterOf } from '../parts/parts.service.ts';
import { fullyReceived } from '../purchase/purchase.service.ts';
import { arrivalPart, ownCopy, sourcePart } from './branch-part.ts';
import { applyMovement } from './stock.ts';
import { notifyWaitingJobsForPart } from './spare-notify.ts';

/** Parts moving between branch stores: request -> approve -> dispatch (stock leaves) -> receive (stock arrives). */

const select = {
  id: true,
  quantity: true,
  status: true,
  note: true,
  requestedAt: true,
  approvedAt: true,
  sentAt: true,
  receivedAt: true,
  receivedQuantity: true,
  discrepancyNote: true,
  shortageResolved: true,
  shortageNote: true,
  part: {
    select: {
      id: true,
      code: true,
      name: true,
      category: true,
      subcategory: true,
      color: true,
      costPrice: true,
      branchSalePrice: true,
      sellingPrice: true,
      brand: { select: { name: true } },
      deviceModel: { select: { name: true } },
    },
  },
  fromBranch: { select: { id: true, code: true, name: true } },
  toBranch: { select: { id: true, code: true, name: true } },
  requestedBy: { select: { name: true } },
  approvedBy: { select: { name: true } },
  sentBy: { select: { name: true } },
  receivedBy: { select: { name: true } },
} satisfies Prisma.StockTransferSelect;

const toDto = (t: Prisma.StockTransferGetPayload<{ select: typeof select }>): StockTransferDto => ({
  id: t.id,
  part: {
    id: t.part.id,
    code: t.part.code,
    name: t.part.name,
    category: t.part.category,
    subcategory: t.part.subcategory,
    color: t.part.color,
    brand: t.part.brand?.name ?? null,
    model: t.part.deviceModel?.name ?? null,
    costPrice: t.part.costPrice?.toNumber() ?? null,
    branchSalePrice: t.part.branchSalePrice?.toNumber() ?? null,
    sellingPrice: t.part.sellingPrice.toNumber(),
  },
  from: t.fromBranch,
  to: t.toBranch,
  quantity: t.quantity,
  status: t.status,
  note: t.note,
  requestedBy: t.requestedBy?.name ?? null,
  requestedAt: t.requestedAt?.toISOString() ?? null,
  approvedBy: t.approvedBy?.name ?? null,
  approvedAt: t.approvedAt?.toISOString() ?? null,
  sentBy: t.sentBy?.name ?? null,
  sentAt: t.sentAt?.toISOString() ?? null,
  receivedBy: t.receivedBy?.name ?? null,
  receivedAt: t.receivedAt?.toISOString() ?? null,
  receivedQuantity: t.receivedQuantity,
  discrepancyNote: t.discrepancyNote,
  shortageResolved: t.shortageResolved,
  shortageNote: t.shortageNote,
});

function assertStore(actor: Actor, branchId: string) {
  if (!STORE_ROLES.includes(actor.role)) throw HttpError.forbidden();
  assertBranchAccess(actor, branchId);
}

const isCentral = (actor: Actor) => actor.role === ROLES.CENTRAL_STOREKEEPER;

export async function send(data: StockTransferCreateData, actor: Actor) {
  // A recall: the Central Storekeeper moves stock from a branch back into the Central Store.
  const recall = isCentral(actor) && !!data.fromBranchId && data.fromBranchId !== actor.branchId;
  const fromBranchId = recall ? data.fromBranchId! : (actor.branchId ?? data.fromBranchId);
  if (!fromBranchId) throw HttpError.badRequest('Invalid request', { fromBranchId: ['Select the sending branch'] });
  if (recall) {
    if (data.toBranchId !== actor.branchId) throw HttpError.forbidden('Stock can only be recalled into the Central Store');
  } else {
    // Central supplies branches on a challan, so every dispatch shows in the supply records.
    if (isCentral(actor)) throw HttpError.conflict('Use “Supply” to send stock to a branch');
    assertStore(actor, fromBranchId);
  }
  if (data.toBranchId === fromBranchId) throw HttpError.badRequest('Invalid request', { toBranchId: ['Choose a different branch'] });
  const [to, part] = await Promise.all([
    prisma.branch.findUnique({ where: { id: data.toBranchId }, select: { id: true, code: true, isActive: true } }),
    prisma.part.findUnique({ where: { id: data.partId }, select: { id: true, code: true, isActive: true } }),
  ]);
  if (!to?.isActive) throw HttpError.badRequest('Invalid request', { toBranchId: ['Select an active branch'] });
  if (!part?.isActive) throw HttpError.badRequest('Invalid request', { partId: ['Select an active part'] });

  return prisma.$transaction(async (tx) => {
    const row = await tx.stockTransfer.create({
      data: { partId: part.id, fromBranchId, toBranchId: to.id, quantity: data.quantity, note: data.note ?? null, sentById: actor.sub },
      select,
    });
    const m = await applyMovement(tx, {
      partId: part.id,
      branchId: fromBranchId,
      type: 'TRANSFER_OUT',
      quantity: -data.quantity,
      reference: recall ? `Recalled to ${to.code}` : `To ${to.code}`,
      note: data.note,
      actorId: actor.sub,
    });
    await recordAudit(
      {
        actorId: actor.sub,
        action: 'stock.transfer_sent',
        entityType: 'part',
        entityId: part.id,
        branchId: fromBranchId,
        metadata: { code: part.code, quantity: data.quantity, to: to.code, transferId: row.id, stockAfter: m.balanceAfter },
        ip: actor.ip,
      },
      tx,
    );
    return toDto(row);
  });
}

async function loadSent(id: string) {
  const t = await prisma.stockTransfer.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      partId: true,
      quantity: true,
      fromBranchId: true,
      toBranchId: true,
      supplyId: true,
      supply: { select: { purchaseOrderId: true } },
      fromBranch: { select: { code: true } },
      toBranch: { select: { code: true } },
      part: { select: { code: true, name: true } },
    },
  });
  if (!t) throw HttpError.notFound('Transfer not found');
  if (t.status !== 'SENT') throw HttpError.conflict('This transfer was already received or cancelled');
  return t;
}

async function close(id: string, status: 'RECEIVED' | 'CANCELLED', actor: Actor, tally?: StockTransferReceiveData) {
  const t = await loadSent(id);
  const receiving = status === 'RECEIVED';
  const counted = receiving ? (tally?.receivedQuantity ?? t.quantity) : t.quantity;
  if (counted > t.quantity) throw HttpError.badRequest('Invalid request', { receivedQuantity: [`Cannot receive more than the ${t.quantity} sent`] });
  const discrepancy = receiving && counted !== t.quantity;
  if (discrepancy && !tally?.note) throw HttpError.badRequest('Invalid request', { note: ['Explain the difference in quantity'] });
  // Receiving branch confirms receipt; the sending branch may cancel while it is still in transit.
  // The Central Store may also withdraw a recall it started.
  const cancellingRecall = !receiving && isCentral(actor) && t.toBranchId === actor.branchId;
  if (!cancellingRecall) assertStore(actor, receiving ? t.toBranchId : t.fromBranchId);

  const finalStatus = receiving && discrepancy ? 'PARTIALLY_RECEIVED' : status;

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.stockTransfer.updateMany({
      where: { id, status: 'SENT' },
      data: {
        status: finalStatus,
        receivedById: receiving ? actor.sub : null,
        receivedAt: new Date(),
        ...(receiving && { receivedQuantity: counted, discrepancyNote: discrepancy ? (tally?.note ?? null) : null }),
      },
    });
    if (!count) throw HttpError.conflict('This transfer was already received or cancelled');
    // Arriving stock goes on the receiver's own copy of the part. Cancelled stock goes back where it came from: a
    // challan line names the branch's part (as on its order), although it left the Central Store's copy.
    const partId = receiving
      ? await arrivalPart(tx, t.partId, t.toBranchId)
      : t.supplyId
        ? ((await ownCopy(tx, t.partId, t.fromBranchId)) ?? t.partId)
        : t.partId;
    const m = await applyMovement(tx, {
      partId,
      branchId: receiving ? t.toBranchId : t.fromBranchId,
      type: 'TRANSFER_IN',
      quantity: counted,
      reference: receiving ? `From ${t.fromBranch.code}${discrepancy ? ` (sent ${t.quantity}, counted ${counted})` : ''}` : `Cancelled transfer to ${t.toBranch.code}`,
      actorId: actor.sub,
    });
    if (receiving && counted > 0) {
      await notifyWaitingJobsForPart(tx, t.toBranchId, partId, `${t.part.code} – ${t.part.name}`);
    }
    if (receiving && t.supply?.purchaseOrderId) {
      const poId = t.supply.purchaseOrderId;
      const po = await tx.purchaseOrder.findUnique({ where: { id: poId }, select: { status: true } });
      if (po && !['REJECTED', 'CLOSED'].includes(po.status)) {
        // The order is finished only when everything ordered has arrived; otherwise the rest can still be supplied.
        const nextPoStatus = (await fullyReceived(poId, tx)) ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
        await tx.purchaseOrder.update({ where: { id: poId }, data: { status: nextPoStatus } });
        await tx.poStatusHistory.create({
          data: {
            purchaseOrderId: poId,
            fromStatus: po.status,
            toStatus: nextPoStatus,
            note: discrepancy ? `Partial receipt: ${counted} of ${t.quantity} (${tally?.note})` : `Received ${counted} units`,
            changedById: actor.sub,
          },
        });
      }
    }
    await recordAudit(
      {
        actorId: actor.sub,
        action: receiving ? 'stock.transfer_received' : 'stock.transfer_cancelled',
        entityType: 'part',
        entityId: t.partId,
        branchId: receiving ? t.toBranchId : t.fromBranchId,
        metadata: { code: t.part.code, quantity: t.quantity, receivedQuantity: counted, discrepancy, note: tally?.note ?? null, transferId: id, stockAfter: m.balanceAfter },
        ip: actor.ip,
      },
      tx,
    );
    return { stockAfter: m.balanceAfter };
  });
}

export const receive = (id: string, actor: Actor, tally?: StockTransferReceiveData) => close(id, 'RECEIVED', actor, tally);
export const cancel = (id: string, actor: Actor) => close(id, 'CANCELLED', actor);

// ─── Branch-to-Branch Transfer Request -> Approval -> Dispatch ────────────────

export async function requestTransfer(data: StockTransferRequestData, actor: Actor) {
  const toBranchId = actor.branchId ?? data.toBranchId;
  if (!toBranchId) throw HttpError.badRequest('Invalid request', { toBranchId: ['Select receiving branch'] });
  assertStore(actor, toBranchId);
  if (data.fromBranchId === toBranchId) throw HttpError.badRequest('Invalid request', { fromBranchId: ['Choose a different branch'] });
  const [from, part] = await Promise.all([
    prisma.branch.findUnique({ where: { id: data.fromBranchId }, select: { id: true, isActive: true } }),
    prisma.part.findUnique({ where: { id: data.partId }, select: { id: true, isActive: true } }),
  ]);
  if (!from?.isActive) throw HttpError.badRequest('Invalid request', { fromBranchId: ['Select an active branch'] });
  if (!part?.isActive) throw HttpError.badRequest('Invalid request', { partId: ['Select an active part'] });
  const row = await prisma.stockTransfer.create({
    data: {
      partId: part.id,
      fromBranchId: from.id,
      toBranchId,
      quantity: data.quantity,
      status: 'REQUESTED',
      note: data.note ?? null,
      requestedById: actor.sub,
      requestedAt: new Date(),
      sentAt: null,
    },
    select,
  });
  return toDto(row);
}

export async function approveRequest(id: string, approve: boolean, actor: Actor, note?: string) {
  const t = await prisma.stockTransfer.findUnique({ where: { id }, select: { id: true, status: true, fromBranchId: true } });
  if (!t) throw HttpError.notFound('Transfer request not found');
  if (t.status !== 'REQUESTED') throw HttpError.conflict('Transfer request already decided');
  if (actor.role !== ROLES.SUPER_ADMIN && actor.role !== ROLES.CENTRAL_STOREKEEPER) {
    assertStore(actor, t.fromBranchId);
  }
  const row = await prisma.stockTransfer.update({
    where: { id },
    data: {
      status: approve ? 'APPROVED' : 'REJECTED',
      approvedById: actor.sub,
      approvedAt: new Date(),
      ...(note && { note }),
    },
    select,
  });
  return toDto(row);
}

export async function dispatchApproved(id: string, actor: Actor) {
  const t = await prisma.stockTransfer.findUnique({
    where: { id },
    select: { id: true, status: true, partId: true, fromBranchId: true, toBranchId: true, quantity: true, note: true, toBranch: { select: { code: true } }, part: { select: { code: true } } },
  });
  if (!t) throw HttpError.notFound('Transfer not found');
  if (t.status !== 'APPROVED') throw HttpError.conflict('Transfer must be approved before dispatch');
  if (actor.role !== ROLES.SUPER_ADMIN && actor.role !== ROLES.CENTRAL_STOREKEEPER) {
    assertStore(actor, t.fromBranchId);
  }
  return prisma.$transaction(async (tx) => {
    // The request names the asking branch's part; the stock leaves our own copy of it.
    const partId = await sourcePart(tx, t.partId, t.fromBranchId, t.quantity);
    // Status checked again here, so two people pressing "Send" cannot send it twice.
    const { count } = await tx.stockTransfer.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'SENT', partId, sentById: actor.sub, sentAt: new Date() } });
    if (!count) throw HttpError.conflict('This transfer was already sent');
    const row = await tx.stockTransfer.findUniqueOrThrow({ where: { id }, select });
    await applyMovement(tx, {
      partId,
      branchId: t.fromBranchId,
      type: 'TRANSFER_OUT',
      quantity: -t.quantity,
      reference: `To ${t.toBranch.code} (Approved Request)`,
      note: t.note,
      actorId: actor.sub,
    });
    return toDto(row);
  });
}

export async function resolveShortage(id: string, note: string | undefined, actor: Actor) {
  const t = await prisma.stockTransfer.findUnique({ where: { id }, select: { id: true, status: true, toBranchId: true, fromBranchId: true } });
  if (!t) throw HttpError.notFound('Transfer not found');
  if (t.status !== 'PARTIALLY_RECEIVED') throw HttpError.conflict('Only partially received transfers have pending shortages');
  if (actor.role !== ROLES.SUPER_ADMIN && actor.role !== ROLES.CENTRAL_STOREKEEPER) {
    assertStore(actor, t.toBranchId);
  }
  const row = await prisma.stockTransfer.update({
    where: { id },
    data: { shortageResolved: true, shortageNote: note ?? 'Shortage resolved', status: 'RECEIVED' },
    select,
  });
  return toDto(row);
}

/** Stock Transfers page: one tab of the branch's transfers, with the number waiting in each tab. */
export async function list(query: StockTransferListQuery, actor: Actor): Promise<StockTransferListDto> {
  if (!STORE_ROLES.includes(actor.role)) throw HttpError.forbidden();
  const branch = isCentral(actor) ? (query.branchId ?? actor.branchId) : (actor.branchId ?? query.branchId);
  if (!branch) throw HttpError.badRequest('Invalid request', { branchId: ['Select a branch'] });
  const tabs: Record<StockTransferView, Prisma.StockTransferWhereInput> = {
    receive: { status: 'SENT', toBranchId: branch },
    answer: { status: { in: ['REQUESTED', 'APPROVED'] }, fromBranchId: branch },
    sent: { status: 'SENT', fromBranchId: branch },
    asked: { status: { in: ['REQUESTED', 'APPROVED'] }, toBranchId: branch },
    short: { status: 'PARTIALLY_RECEIVED', OR: [{ toBranchId: branch }, { fromBranchId: branch }] },
    all: { OR: [{ fromBranchId: branch }, { toBranchId: branch }] },
  };
  const range = optionalBusinessRange(query.from, query.to);
  const base: Prisma.StockTransferWhereInput = {
    part: await partFilterOf(query),
    // A request has no sent date until it is dispatched.
    ...(range && { OR: [{ sentAt: range }, { sentAt: null, requestedAt: range }] }),
  };
  const where = { AND: [base, tabs[query.view]] };
  const [rows, ...totals] = await Promise.all([
    // Newest first: ids are time-ordered.
    prisma.stockTransfer.findMany({ where, select, orderBy: { id: 'desc' }, ...pageArgs(query) }),
    ...STOCK_TRANSFER_VIEWS.map((v) => prisma.stockTransfer.count({ where: { AND: [base, tabs[v]] } })),
  ]);
  const counts = Object.fromEntries(STOCK_TRANSFER_VIEWS.map((v, i) => [v, totals[i]!])) as StockTransferListDto['counts'];
  return { ...toPage(rows.map(toDto), counts[query.view], query), counts };
}
