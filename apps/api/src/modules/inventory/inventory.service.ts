import type {
  BranchStoreDashboardDto,
  JobOrderDto,
  JobStatus,
  MovementListQuery,
  PartCatalogueQuery,
  PartRequestData,
  PartRequestDto,
  PartRequestListQuery,
  PartRequestPageDto,
  PoRowDto,
  StockAdjustmentData,
  StockAdjustmentDecisionData,
  StockAdjustmentRequestData,
  StockAdjustmentRequestDto,
  StockListQuery,
  StockLedgerDto,
  StockMovementDto,
  StockReceiptData,
  StockRowDto,
} from '@msm/shared';
import {
  PART_REQUEST_JOB_STATUSES,
  PO_TYPED_CODE,
  ROLES,
  SPARE_HOLD_STATUSES,
  STOCK_MOVEMENT_TYPES,
  STORE_ROLES,
} from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { assertBranchAccess } from '../../lib/access.ts';
import { HttpError } from '../../lib/http-error.ts';
import { contains, pageArgs, toPage } from '../../lib/pagination.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { recordAudit } from '../audit/audit.service.ts';
import { loadForAccess } from '../jobs/jobs.service.ts';
import { jobPartSelect, toJobPartDto } from './job-part.ts';
import { recordStatus } from '../jobs/history.ts';
import { publicJobNumber } from '../jobs/job-number.ts';
import { applyMovement } from './stock.ts';
import { branchPartsWhere } from './branch-part.ts';
import { branchStock, partFilterOf, searchFilter } from '../parts/parts.service.ts';
import { optionalBusinessRange } from '../../lib/business-date.ts';
import { autoCreateJobPo, notifyWaitingJobsForPart } from './spare-notify.ts';
import { anyOf } from '../../lib/query-list.ts';

/** Branch the store action applies to: own branch for branch staff; Super Admin must say which. */
function storeBranch(actor: Actor, requested?: string | null) {
  if (actor.branchId) return actor.branchId;
  if (!requested) throw HttpError.badRequest('Invalid request', { branchId: ['Select a branch'] });
  return requested;
}

/** The Central Storekeeper may look at any store's stock and ledger; changes stay with that store. */
function viewBranch(actor: Actor, requested?: string | null) {
  if (actor.role === ROLES.CENTRAL_STOREKEEPER && requested) return requested;
  const branchId = storeBranch(actor, requested);
  if (actor.role !== ROLES.CENTRAL_STOREKEEPER) assertStore(actor, branchId);
  return branchId;
}

function assertStore(actor: Actor, branchId: string) {
  if (!STORE_ROLES.includes(actor.role)) throw HttpError.forbidden();
  assertBranchAccess(actor, branchId);
}

// ─── Stock ──────────────────────────────────────────────────────────────────

/**
 * The branch's own parts list (its own parts and the shared ones it has not deleted) with the quantity there, 0 when
 * never stocked: the same list as the Parts Catalogue. Other branches keep their own copies of a part, so those are
 * left out unless this branch really holds some.
 */
export async function stock(query: StockListQuery, actor: Actor) {
  const branchId = viewBranch(actor, query.branchId);
  const where: Prisma.PartWhereInput = {
    isActive: true,
    AND: [
      branchPartsWhere(branchId),
      ...(query.search ? [{ OR: [{ code: contains(query.search) }, { name: contains(query.search) }] }] : []),
    ],
  };
  const parts = await prisma.part.findMany({
    where,
    select: {
      id: true,
      code: true,
      name: true,
      category: true,
      subcategory: true,
      color: true,
      reorderLevel: true,
      sellingPrice: true,
      branchSalePrice: true,
      costPrice: true,
      brand: { select: { name: true } },
      deviceModel: { select: { name: true } },
      stocks: { where: { branchId }, select: { quantity: true } },
    },
    orderBy: { code: 'asc' },
  });
  let rows: StockRowDto[] = parts.map(({ stocks, sellingPrice, branchSalePrice, costPrice, brand, deviceModel, ...p }) => {
    const quantity = stocks[0]?.quantity ?? 0;
    return {
      part: {
        ...p,
        brand: brand?.name ?? null,
        model: deviceModel?.name ?? null,
        sellingPrice: sellingPrice.toNumber(),
        branchSalePrice: branchSalePrice?.toNumber() ?? null,
        costPrice: costPrice?.toNumber() ?? null,
      },
      quantity,
      low: quantity <= p.reorderLevel,
    };
  });
  if (query.lowOnly) rows = rows.filter((r) => r.low);
  const start = (query.page - 1) * query.pageSize;
  return toPage(rows.slice(start, start + query.pageSize), rows.length, query);
}

/** The Stock page: filters, status tabs, colours grouped. */
export const stockList = async (query: PartCatalogueQuery, actor: Actor) => branchStock(query, viewBranch(actor, query.branchId));

async function activePart(partId: string) {
  const part = await prisma.part.findUnique({ where: { id: partId }, select: { id: true, code: true, name: true, isActive: true } });
  if (!part || !part.isActive) throw HttpError.badRequest('Invalid request', { partId: ['Select an active part'] });
  return part;
}

export async function receive(data: StockReceiptData, actor: Actor) {
  if (actor.role === ROLES.STOREKEEPER) {
    throw HttpError.forbidden('Branch Storekeepers cannot enter independent purchases. Receive stock dispatched from Main Store.');
  }
  const branchId = storeBranch(actor, data.branchId);
  assertStore(actor, branchId);
  const part = await activePart(data.partId);
  return prisma.$transaction(async (tx) => {
    const m = await applyMovement(tx, {
      partId: part.id,
      branchId,
      type: 'RECEIPT',
      quantity: data.quantity,
      unitCost: data.unitCost,
      reference: data.reference,
      note: data.note,
      actorId: actor.sub,
    });
    await notifyWaitingJobsForPart(tx, branchId, part.id, `${part.code} – ${part.name}`);
    await recordAudit(
      {
        actorId: actor.sub,
        action: 'stock.received',
        entityType: 'part',
        entityId: part.id,
        branchId,
        metadata: { code: part.code, quantity: data.quantity, balanceAfter: m.balanceAfter, reference: data.reference ?? null },
        ip: actor.ip,
      },
      tx,
    );
    return { balance: m.balanceAfter };
  });
}

export async function adjust(data: StockAdjustmentData, actor: Actor) {
  const branchId = storeBranch(actor, data.branchId);
  assertStore(actor, branchId);
  const part = await activePart(data.partId);
  return prisma.$transaction(async (tx) => {
    const m = await applyMovement(tx, {
      partId: part.id,
      branchId,
      type: 'ADJUSTMENT',
      quantity: data.quantity,
      note: data.note,
      actorId: actor.sub,
    });
    await recordAudit(
      {
        actorId: actor.sub,
        action: 'stock.adjusted',
        entityType: 'part',
        entityId: part.id,
        branchId,
        metadata: { code: part.code, quantity: data.quantity, balanceAfter: m.balanceAfter, note: data.note },
        ip: actor.ip,
      },
      tx,
    );
    return { balance: m.balanceAfter };
  });
}

/** Stock Ledger: every movement of the branch, with the counts per type and the pieces in / out under the same filters. */
export async function movements(query: MovementListQuery, actor: Actor): Promise<StockLedgerDto> {
  const base: Prisma.StockMovementWhereInput = {
    branchId: viewBranch(actor, query.branchId),
    partId: query.partId,
    part: await partFilterOf(query),
    createdAt: optionalBusinessRange(query.from, query.to),
  };
  const where = { ...base, type: anyOf(query.type) };
  const [rows, byType, total, inSum, outSum] = await Promise.all([
    prisma.stockMovement.findMany({
      where,
      select: {
        id: true,
        type: true,
        quantity: true,
        balanceAfter: true,
        unitCost: true,
        reference: true,
        note: true,
        createdAt: true,
        part: { select: { id: true, code: true, name: true, color: true, brand: { select: { name: true } }, deviceModel: { select: { name: true } } } },
        job: { select: { id: true, jobNumber: true } },
        createdBy: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...pageArgs(query),
    }),
    prisma.stockMovement.groupBy({ by: ['type'], where: base, _count: { _all: true } }),
    prisma.stockMovement.count({ where }),
    prisma.stockMovement.aggregate({ where: { AND: [where, { quantity: { gt: 0 } }] }, _sum: { quantity: true } }),
    prisma.stockMovement.aggregate({ where: { AND: [where, { quantity: { lt: 0 } }] }, _sum: { quantity: true } }),
  ]);
  const items: StockMovementDto[] = rows.map(({ part: { deviceModel, brand, ...part }, ...r }) => ({
    ...r,
    part: { ...part, brand: brand?.name ?? null, model: deviceModel?.name ?? null },
    job: r.job ? { ...r.job, jobNumber: publicJobNumber(r.job.jobNumber) } : null,
    unitCost: r.unitCost?.toNumber() ?? null,
    createdAt: r.createdAt.toISOString(),
  }));
  const counts: StockLedgerDto['counts'] = { all: 0 };
  for (const type of STOCK_MOVEMENT_TYPES) {
    counts[type] = byType.find((t) => t.type === type)?._count._all ?? 0;
    counts.all! += counts[type];
  }
  return { ...toPage(items, total, query), counts, piecesIn: inSum._sum.quantity ?? 0, piecesOut: -(outSum._sum.quantity ?? 0) };
}

// ─── Job parts ──────────────────────────────────────────────────────────────

/** Assigned engineer asks the store for a part by its code. */
export async function requestPart(jobId: string, { code, quantity, note }: PartRequestData, actor: Actor) {
  const job = await loadForAccess(jobId, actor);
  if (job.assignedEngineerId !== actor.sub) throw HttpError.forbidden('Only the assigned engineer can request parts');
  if (!(PART_REQUEST_JOB_STATUSES as readonly string[]).includes(job.status)) {
    throw HttpError.conflict('Parts cannot be requested at this stage of the job');
  }
  const part = await prisma.part.findFirst({
    where: { code, isActive: true, OR: [{ branchId: job.currentBranchId }, { branchId: null }] },
    orderBy: { branchId: { sort: 'asc', nulls: 'last' } },
    select: { id: true, code: true, name: true, sellingPrice: true, isActive: true },
  });
  if (!part || !part.isActive) throw HttpError.badRequest('Invalid request', { code: [`No active part with code ${code}`] });

  return prisma.$transaction(async (tx) => {
    const row = await tx.jobPart.create({
      data: { jobId, partId: part.id, quantity, unitPrice: part.sellingPrice, note: note ?? null, requestedById: actor.sub },
      select: jobPartSelect,
    });
    await recordAudit(
      {
        actorId: actor.sub,
        action: 'job.part_requested',
        entityType: 'job',
        entityId: jobId,
        branchId: job.branchId,
        metadata: { code: part.code, name: part.name, quantity },
        ip: actor.ip,
      },
      tx,
    );
    return toJobPartDto(row);
  });
}

const requestJobSelect = {
  id: true,
  jobNumber: true,
  status: true,
  brand: { select: { name: true } },
  deviceModel: { select: { name: true } },
  manualBrand: true,
  manualModel: true,
  jobType: true,
  accessoryName: true,
  assignedEngineer: { select: { name: true } },
  // The job's newest order that is still open (a job has at most one at a time).
  purchaseOrders: {
    where: { status: { notIn: ['DRAFT', 'REJECTED', 'CLOSED', 'RECEIVED'] } },
    select: { id: true, poNumber: true, status: true, branchId: true, lines: true },
    orderBy: { createdAt: 'desc' },
    take: 1,
  },
} satisfies Prisma.JobSelect;
type RequestJob = Prisma.JobGetPayload<{ select: typeof requestJobSelect }>;

const requestJobDto = (job: RequestJob): PartRequestDto['job'] => ({
  id: job.id,
  jobNumber: publicJobNumber(job.jobNumber),
  status: job.status,
  device: job.jobType === 'ACCESSORY'
    ? (job.accessoryName ?? 'Accessory')
    : (job.manualBrand || job.manualModel
        ? `${job.manualBrand ?? ''} ${job.manualModel ?? ''}`.trim()
        : `${job.brand?.name ?? ''} ${job.deviceModel?.name ?? ''}`.trim()) || 'Mobile',
  engineer: job.assignedEngineer?.name ?? null,
});

/** The job's open order; with `partId`, only when it is for that part. */
function jobOrderDto(job: RequestJob, partId?: string): JobOrderDto | null {
  const po = job.purchaseOrders[0];
  if (!po) return null;
  const lines = po.lines as unknown as PoRowDto[];
  if (partId && !lines.some((l) => l.partId === partId)) return null;
  return { id: po.id, poNumber: po.poNumber, status: po.status, branchId: po.branchId, typedLine: lines.find((l) => l.partCode === PO_TYPED_CODE) ?? null };
}

/** Every word must match the job: its number, phone or engineer. */
const jobWord = (w: string): Prisma.JobWhereInput => ({
  OR: [
    { jobNumber: contains(w) },
    { assignedEngineer: { name: contains(w) } },
    { brand: { name: contains(w) } },
    { deviceModel: { name: contains(w) } },
    { manualBrand: contains(w) },
    { manualModel: contains(w) },
    { accessoryName: contains(w) },
  ],
});

/**
 * Part Requests page. Open requests are read in full (they are few) because "ready" depends on the stock; finished
 * ones are paged in the database. Jobs waiting for a typed part have no request to issue and come as `holds`.
 */
export async function requests(query: PartRequestListQuery, actor: Actor): Promise<PartRequestPageDto> {
  const branchId = storeBranch(actor, query.branchId);
  assertStore(actor, branchId);
  const words = query.search?.split(/\s+/).filter(Boolean).slice(0, 6) ?? [];
  const range = optionalBusinessRange(query.from, query.to);
  const base: Prisma.JobPartWhereInput = {
    job: { currentBranchId: branchId },
    part: await partFilterOf({ ...query, search: undefined }),
    requestedAt: range,
    AND: words.map((w) => ({ OR: [{ part: { AND: searchFilter(w) } }, { job: jobWord(w) }, { requestedBy: { name: contains(w) } }] })),
  };
  const select = {
    ...jobPartSelect,
    part: { select: { id: true, code: true, name: true, color: true, brand: { select: { name: true } }, deviceModel: { select: { name: true } } } },
    job: { select: requestJobSelect },
  } satisfies Prisma.JobPartSelect;
  const OPEN: Prisma.JobPartWhereInput = { status: { in: ['REQUESTED', 'NOT_AVAILABLE'] } };
  const CLOSED: Prisma.JobPartWhereInput = { status: { in: ['RETURNED', 'CANCELLED'] } };
  const holdWhere: Prisma.JobWhereInput = {
    currentBranchId: branchId,
    status: 'SPARE_PENDING',
    parts: { none: { status: 'NOT_AVAILABLE' } },
    spareRequestedAt: range,
    // A typed part has no catalogue category; its phone is the job's.
    ...(query.links?.length && { id: { in: [] } }),
    ...(query.deviceModelId?.length ? { deviceModelId: { in: query.deviceModelId } } : query.brandId?.length && { brandId: { in: query.brandId } }),
    AND: words.map((w) => ({ OR: [...jobWord(w).OR!, { sparePart: contains(w) }] })),
  };
  const [open, issued, closed, all, typed] = await Promise.all([
    prisma.jobPart.findMany({ where: { AND: [base, OPEN] }, select, orderBy: { requestedAt: 'asc' }, take: 2000 }),
    prisma.jobPart.count({ where: { AND: [base, { status: 'ISSUED' }] } }),
    prisma.jobPart.count({ where: { AND: [base, CLOSED] } }),
    prisma.jobPart.count({ where: base }),
    prisma.job.count({ where: holdWhere }),
  ]);
  const paged = query.view === 'issued' || query.view === 'closed' || query.view === 'all';
  const found = paged
    ? await prisma.jobPart.findMany({
        where: query.view === 'all' ? base : { AND: [base, query.view === 'issued' ? { status: 'ISSUED' } : CLOSED] },
        select,
        orderBy: query.view === 'all' ? { requestedAt: 'desc' } : { handledAt: 'desc' },
        ...pageArgs(query),
      })
    : [];
  const stocks = await prisma.partStock.findMany({
    where: { branchId, partId: { in: [...new Set([...open, ...found].map((r) => r.part.id))] } },
    select: { partId: true, quantity: true },
  });
  const qty = new Map(stocks.map((s) => [s.partId, s.quantity]));
  const toDto = ({ job, part, ...r }: (typeof open)[number]): PartRequestDto => ({
    ...toJobPartDto({ ...r, part }),
    part: { id: part.id, code: part.code, name: part.name, color: part.color, brand: part.brand?.name ?? null, model: part.deviceModel?.name ?? null },
    job: requestJobDto(job),
    stock: qty.get(part.id) ?? 0,
    order: jobOrderDto(job, part.id),
  });
  const openRows = open.map(toDto);
  const ready = openRows.filter((r) => r.stock >= r.quantity);
  const waiting = openRows.filter((r) => r.status === 'NOT_AVAILABLE');
  const counts = { open: open.length, ready: ready.length, waiting: waiting.length, typed, issued, closed, all };
  const total = counts[query.view];
  if (query.view === 'typed') {
    const holds = await prisma.job.findMany({
      where: holdWhere,
      select: { ...requestJobSelect, sparePart: true, spareRequestedAt: true, statusHistory: { where: { toStatus: 'SPARE_PENDING' }, select: { remark: true }, orderBy: { id: 'desc' }, take: 1 } },
      orderBy: { spareRequestedAt: 'asc' },
      ...pageArgs(query),
    });
    return {
      ...toPage<PartRequestDto>([], total, query),
      holds: holds.map((j) => ({
        job: requestJobDto(j),
        part: j.sparePart ?? 'Spare part',
        note: j.statusHistory[0]?.remark ?? null,
        since: j.spareRequestedAt?.toISOString() ?? null,
        order: jobOrderDto(j),
      })),
      counts,
    };
  }
  const start = (query.page - 1) * query.pageSize;
  const items = paged ? found.map(toDto) : (query.view === 'ready' ? ready : query.view === 'waiting' ? waiting : openRows).slice(start, start + query.pageSize);
  return { ...toPage(items, total, query), holds: [], counts };
}

async function loadJobPart(id: string) {
  const jp = await prisma.jobPart.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      noteStatus: true,
      quantity: true,
      requestedById: true,
      part: { select: { id: true, code: true, name: true } },
      job: { select: { id: true, branchId: true, currentBranchId: true, status: true, statusBeforeHold: true, assignedEngineerId: true } },
    },
  });
  if (!jp) throw HttpError.notFound('Part request not found');
  return jp;
}

async function setStatus(
  tx: Prisma.TransactionClient,
  id: string,
  from: Prisma.EnumJobPartStatusFilter['in'],
  to: 'ISSUED' | 'NOT_AVAILABLE' | 'RETURNED' | 'CANCELLED',
  actor: Actor,
  note?: string | null,
  also?: Prisma.JobPartWhereInput,
) {
  const { count } = await tx.jobPart.updateMany({
    where: { id, status: { in: from }, ...also },
    data: { status: to, handledById: actor.sub, handledAt: new Date(), ...(note && { note }) },
  });
  if (!count) throw HttpError.conflict('This request was just updated by someone else. Refresh and try again.');
}

/** Store hands the part to the engineer. If this was the last missing part of a waiting job, the job resumes. */
export async function issue(id: string, note: string | null | undefined, actor: Actor) {
  const jp = await loadJobPart(id);
  assertStore(actor, jp.job.currentBranchId);
  if (jp.status !== 'REQUESTED' && jp.status !== 'NOT_AVAILABLE') throw HttpError.conflict('This request is already closed');
  if (jp.job.status === 'CANCEL_PENDING') throw HttpError.conflict('A cancellation is waiting for approval on this job — do not issue the part yet');

  return prisma.$transaction(async (tx) => {
    await setStatus(tx, id, ['REQUESTED', 'NOT_AVAILABLE'], 'ISSUED', actor, note);
    const m = await applyMovement(tx, {
      partId: jp.part.id,
      branchId: jp.job.currentBranchId,
      type: 'ISSUE',
      quantity: -jp.quantity,
      jobId: jp.job.id,
      actorId: actor.sub,
    });
    const audit = (action: string, metadata: Prisma.InputJsonValue) =>
      recordAudit({ actorId: actor.sub, action, entityType: 'job', entityId: jp.job.id, branchId: jp.job.branchId, metadata, ip: actor.ip }, tx);
    await audit('job.part_issued', { code: jp.part.code, name: jp.part.name, quantity: jp.quantity, stockAfter: m.balanceAfter });

    let resumed: JobStatus | null = null;
    if (jp.job.status === 'SPARE_PENDING') {
      const stillMissing = await tx.jobPart.count({ where: { jobId: jp.job.id, status: 'NOT_AVAILABLE' } });
      if (!stillMissing) {
        resumed = 'IN_REPAIR'; // the spare is here: straight to repair with the same engineer
        await tx.job.updateMany({ where: { id: jp.job.id, status: 'SPARE_PENDING' }, data: { status: resumed, statusBeforeHold: null } });
        await recordStatus(tx, { jobId: jp.job.id, from: 'SPARE_PENDING', to: resumed, actorId: actor.sub, remark: `Spare issued: ${jp.part.code} ${jp.part.name}` });
        await audit('job.spare_received', { part: `${jp.part.code} – ${jp.part.name}`, resumedTo: resumed, note: 'Issued by store' });
      }
    }
    return { stockAfter: m.balanceAfter, jobResumedTo: resumed };
  });
}

/** Store has none: the job waits as "Spare not available" (if it was being worked on). */
export async function markNotAvailable(id: string, note: string | null | undefined, actor: Actor) {
  const jp = await loadJobPart(id);
  assertStore(actor, jp.job.currentBranchId);
  if (jp.status !== 'REQUESTED') throw HttpError.conflict('Only new requests can be marked not available');

  return prisma.$transaction(async (tx) => {
    await setStatus(tx, id, ['REQUESTED'], 'NOT_AVAILABLE', actor, note);
    const label = `${jp.part.code} – ${jp.part.name}`;
    let held = false;
    if (SPARE_HOLD_STATUSES.includes(jp.job.status)) {
      const { count } = await tx.job.updateMany({
        where: { id: jp.job.id, status: jp.job.status },
        data: { status: 'SPARE_PENDING', sparePart: label, spareRequestedAt: new Date(), statusBeforeHold: jp.job.status },
      });
      held = count > 0;
      if (held) await recordStatus(tx, { jobId: jp.job.id, from: jp.job.status, to: 'SPARE_PENDING', actorId: actor.sub, remark: `Spare not available: ${label}` });
    }
    const jobRow = await tx.job.findUnique({ where: { id: jp.job.id }, select: { jobNumber: true } });
    await autoCreateJobPo(tx, {
      jobId: jp.job.id,
      jobNumber: jobRow ? publicJobNumber(jobRow.jobNumber) : jp.job.id.slice(0, 8),
      branchId: jp.job.currentBranchId,
      actorId: actor.sub,
      partId: jp.part.id,
      spareText: label,
      quantity: jp.quantity,
    });
    await recordAudit(
      {
        actorId: actor.sub,
        action: 'job.part_not_available',
        entityType: 'job',
        entityId: jp.job.id,
        branchId: jp.job.branchId,
        metadata: { part: label, note: note ?? null, jobOnHold: held },
        ip: actor.ip,
      },
      tx,
    );
    return { jobOnHold: held };
  });
}

/** Unused part comes back from the engineer to stock. */
export async function returnToStock(id: string, note: string | null | undefined, actor: Actor) {
  const jp = await loadJobPart(id);
  assertStore(actor, jp.job.currentBranchId);
  if (jp.status !== 'ISSUED') throw HttpError.conflict('Only issued parts can be returned');
  // A Return Note puts the unused pieces back itself: returning the part as well would count them twice.
  if (jp.noteStatus === 'SUBMITTED') throw HttpError.conflict('The engineer sent a return note for this part. It is waiting for the Branch Manager');
  if (jp.noteStatus === 'APPROVED') throw HttpError.conflict('The return note for this part is approved, so its unused pieces are already back in stock');

  return prisma.$transaction(async (tx) => {
    await setStatus(tx, id, ['ISSUED'], 'RETURNED', actor, note, { noteStatus: { in: ['NONE', 'REJECTED'] } });
    const m = await applyMovement(tx, {
      partId: jp.part.id,
      branchId: jp.job.currentBranchId,
      type: 'RETURN',
      quantity: jp.quantity,
      jobId: jp.job.id,
      note,
      actorId: actor.sub,
    });
    await recordAudit(
      {
        actorId: actor.sub,
        action: 'job.part_returned',
        entityType: 'job',
        entityId: jp.job.id,
        branchId: jp.job.branchId,
        metadata: { code: jp.part.code, name: jp.part.name, quantity: jp.quantity, stockAfter: m.balanceAfter },
        ip: actor.ip,
      },
      tx,
    );
    return { stockAfter: m.balanceAfter };
  });
}

// ─── Stock Adjustment Requests (Approval workflow) ──────────────────────────

export async function listAdjustmentRequests(branchId: string | undefined, status: 'PENDING' | 'APPROVED' | 'REJECTED' | undefined, actor: Actor): Promise<StockAdjustmentRequestDto[]> {
  const effectiveBranch = actor.role === ROLES.CENTRAL_STOREKEEPER || actor.role === ROLES.SUPER_ADMIN
    ? branchId
    : storeBranch(actor, branchId);
  if (effectiveBranch) assertStore(actor, effectiveBranch);
  const rows = await prisma.stockAdjustmentRequest.findMany({
    where: {
      ...(effectiveBranch && { branchId: effectiveBranch }),
      ...(status && { status }),
    },
    select: {
      id: true,
      quantity: true,
      reason: true,
      note: true,
      status: true,
      requestedAt: true,
      decidedAt: true,
      decisionNote: true,
      branch: { select: { id: true, code: true, name: true } },
      part: { select: { id: true, code: true, name: true, color: true } },
      requestedBy: { select: { name: true } },
      decidedBy: { select: { name: true } },
    },
    orderBy: { requestedAt: 'desc' },
    take: 100,
  });
  return rows.map((r) => ({
    id: r.id,
    branch: r.branch,
    part: r.part,
    quantity: r.quantity,
    reason: r.reason,
    note: r.note,
    status: r.status,
    requestedBy: r.requestedBy.name,
    requestedAt: r.requestedAt.toISOString(),
    decidedBy: r.decidedBy?.name ?? null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionNote: r.decisionNote,
  }));
}

export async function requestAdjustment(data: StockAdjustmentRequestData, actor: Actor) {
  const branchId = storeBranch(actor, data.branchId);
  assertStore(actor, branchId);
  const part = await activePart(data.partId);
  const row = await prisma.stockAdjustmentRequest.create({
    data: {
      branchId,
      partId: part.id,
      quantity: data.quantity,
      reason: data.reason,
      note: data.note,
      requestedById: actor.sub,
    },
    select: { id: true, status: true },
  });
  return row;
}

export async function decideAdjustmentRequest(id: string, data: StockAdjustmentDecisionData, actor: Actor) {
  const allowed = actor.role === ROLES.SUPER_ADMIN || actor.role === ROLES.BRANCH_MANAGER || actor.role === ROLES.CENTRAL_STOREKEEPER;
  if (!allowed) throw HttpError.forbidden('Only Branch Manager, Central Storekeeper, or Super Admin can approve adjustments');

  const reqRow = await prisma.stockAdjustmentRequest.findUnique({
    where: { id },
    select: { id: true, branchId: true, partId: true, quantity: true, reason: true, note: true, status: true, part: { select: { code: true } } },
  });
  if (!reqRow) throw HttpError.notFound('Adjustment request not found');
  if (reqRow.status !== 'PENDING') throw HttpError.conflict('Already decided');
  if (actor.role === ROLES.BRANCH_MANAGER) assertBranchAccess(actor, reqRow.branchId);

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.stockAdjustmentRequest.updateMany({
      where: { id, status: 'PENDING' },
      data: {
        status: data.decision,
        decidedById: actor.sub,
        decidedAt: new Date(),
        decisionNote: data.note ?? null,
      },
    });
    if (!count) throw HttpError.conflict('Already decided');

    let balanceAfter: number | null = null;
    if (data.decision === 'APPROVED') {
      const m = await applyMovement(tx, {
        partId: reqRow.partId,
        branchId: reqRow.branchId,
        type: 'ADJUSTMENT',
        quantity: reqRow.quantity,
        note: `[${reqRow.reason}] ${reqRow.note}${data.note ? ` — ${data.note}` : ''}`,
        actorId: actor.sub,
      });
      balanceAfter = m.balanceAfter;
    }

    await recordAudit(
      {
        actorId: actor.sub,
        action: data.decision === 'APPROVED' ? 'stock.adjustment_approved' : 'stock.adjustment_rejected',
        entityType: 'part',
        entityId: reqRow.partId,
        branchId: reqRow.branchId,
        metadata: { code: reqRow.part.code, quantity: reqRow.quantity, reason: reqRow.reason, balanceAfter },
        ip: actor.ip,
      },
      tx,
    );
    return { status: data.decision, balanceAfter };
  });
}

// ─── Branch Storekeeper Dashboard ───────────────────────────────────────────

export async function branchDashboard(branchIdParam: string | undefined, actor: Actor): Promise<BranchStoreDashboardDto> {
  const branchId = viewBranch(actor, branchIdParam);
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const [parts, stocks, pendingTransfers, todayReceivedMovements, todayIssuedMovements, pendingSpares, recentTransfers] = await Promise.all([
    prisma.part.findMany({
      where: { isActive: true, ...branchPartsWhere(branchId) },
      select: {
        id: true,
        code: true,
        name: true,
        color: true,
        reorderLevel: true,
        costPrice: true,
        branchSalePrice: true,
        sellingPrice: true,
        brand: { select: { name: true } },
        deviceModel: { select: { name: true } },
      },
      orderBy: { code: 'asc' },
    }),
    prisma.partStock.findMany({ where: { branchId }, select: { partId: true, quantity: true } }),
    prisma.stockTransfer.count({ where: { toBranchId: branchId, status: { in: ['SENT', 'PARTIALLY_RECEIVED'] } } }),
    prisma.stockMovement.aggregate({
      where: { branchId, type: { in: ['TRANSFER_IN', 'RECEIPT'] }, createdAt: { gte: startOfToday } },
      _sum: { quantity: true },
    }),
    prisma.stockMovement.aggregate({
      where: { branchId, type: 'ISSUE', createdAt: { gte: startOfToday } },
      _sum: { quantity: true },
    }),
    prisma.job.count({ where: { currentBranchId: branchId, status: 'SPARE_PENDING' } }),
    prisma.stockTransfer.findMany({
      where: { toBranchId: branchId },
      select: {
        id: true,
        quantity: true,
        status: true,
        sentAt: true,
        requestedAt: true,
        part: { select: { code: true, name: true } },
        supply: { select: { challanNumber: true } },
      },
      orderBy: { sentAt: 'desc' },
      take: 8,
    }),
  ]);

  const stockMap = new Map(stocks.map((s) => [s.partId, s.quantity]));
  let totalAvailableStock = 0;
  let stockValue = 0;
  let lowStockAlert = 0;
  let outOfStock = 0;

  const inventoryPreview = parts.slice(0, 20).map((p) => {
    const qty = stockMap.get(p.id) ?? 0;
    const status: 'In Stock' | 'Low Stock' | 'Out of Stock' = qty <= 0 ? 'Out of Stock' : qty <= p.reorderLevel ? 'Low Stock' : 'In Stock';
    return {
      partId: p.id,
      code: p.code,
      brand: p.brand?.name ?? null,
      model: p.deviceModel?.name ?? null,
      partName: p.name,
      color: p.color,
      availableQty: qty,
      status,
    };
  });

  for (const p of parts) {
    const qty = stockMap.get(p.id) ?? 0;
    totalAvailableStock += qty;
    const rate = p.branchSalePrice?.toNumber() ?? p.costPrice?.toNumber() ?? p.sellingPrice.toNumber();
    stockValue += qty * rate;
    if (qty <= 0) outOfStock += 1;
    else if (qty <= p.reorderLevel) lowStockAlert += 1;
  }

  return {
    totalAvailableStock,
    stockValue: Math.round(stockValue),
    pendingReceiving: pendingTransfers,
    todayReceived: todayReceivedMovements._sum.quantity ?? 0,
    lowStockAlert,
    outOfStock,
    todayConsumption: Math.abs(todayIssuedMovements._sum.quantity ?? 0),
    pendingSpareParts: pendingSpares,
    recentReceiving: recentTransfers.map((t) => ({
      id: t.id,
      transferNo: t.supply?.challanNumber ?? `TR-${t.id.slice(0, 6).toUpperCase()}`,
      dispatchDate: (t.sentAt ?? t.requestedAt ?? new Date()).toISOString().slice(0, 10),
      product: t.part.name,
      partCode: t.part.code,
      quantity: t.quantity,
      status: t.status,
    })),
    inventoryPreview,
  };
}

/** Withdraw a request that has not been issued (requesting engineer or store). */
export async function cancel(id: string, actor: Actor) {
  const jp = await loadJobPart(id);
  const isStore = STORE_ROLES.includes(actor.role);
  if (isStore) assertBranchAccess(actor, jp.job.currentBranchId);
  else if (!(actor.role === ROLES.ENGINEER && jp.job.assignedEngineerId === actor.sub)) throw HttpError.forbidden();
  if (jp.status !== 'REQUESTED' && jp.status !== 'NOT_AVAILABLE') throw HttpError.conflict('This request is already closed');

  await prisma.$transaction(async (tx) => {
    await setStatus(tx, id, ['REQUESTED', 'NOT_AVAILABLE'], 'CANCELLED', actor);
    await recordAudit(
      {
        actorId: actor.sub,
        action: 'job.part_cancelled',
        entityType: 'job',
        entityId: jp.job.id,
        branchId: jp.job.branchId,
        metadata: { code: jp.part.code, name: jp.part.name },
        ip: actor.ip,
      },
      tx,
    );
  });
}
