import {
  PO_TYPED_CODE,
  PO_VIEWS,
  SUPPLY_VIEWS,
  supplyCounted,
  supplyState,
  roundMoney,
  ROLES,
  type CentralOverviewDto,
  type ManualPoData,
  type PoChoosePartData,
  type PoPageDto,
  type PoPageQuery,
  type PoProgressDto,
  type PoPartSearchRowDto,
  type PoRemarkData,
  type PoRowDto,
  type PoStage,
  type PoView,
  type PurchaseOrderDto,
  type SupplyCreateData,
  type SupplyDto,
  type SupplyPageDto,
  type SupplyPageQuery,
  type SupplyState,
  type SupplyTotals,
  type SupplyView,
} from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { businessToday, optionalBusinessRange } from '../../lib/business-date.ts';
import { HttpError } from '../../lib/http-error.ts';
import { assertCan } from '../../lib/permissions.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { recordAudit } from '../audit/audit.service.ts';
import { sourcePart } from '../inventory/branch-part.ts';
import { applyMovement } from '../inventory/stock.ts';
import { partFilterOf, searchFilter } from '../parts/parts.service.ts';

/**
 * Branch purchase orders and the Central Store that supplies them. A dispatch is a supply challan whose lines
 * are ordinary stock transfers: stock leaves Central on dispatch and reaches the branch when it counts it in.
 */

const isCentral = (actor: Actor) => actor.role === ROLES.CENTRAL_STOREKEEPER;
/** The supplier side: the Central Storekeeper (or Super Admin). */
const seesAllOrders = (actor: Actor) => isCentral(actor) || actor.role === ROLES.SUPER_ADMIN;

function assertSupplier(actor: Actor) {
  if (!seesAllOrders(actor)) throw HttpError.forbidden('Only the Central Storekeeper can do this');
}

export async function centralStore() {
  const store = await prisma.branch.findFirst({ where: { type: 'CENTRAL_STORE', isActive: true }, select: { id: true, code: true, name: true } });
  if (!store) throw HttpError.conflict('No Central Store yet — the Super Admin must add a branch of type "Central Store"');
  return store;
}

/** A branch orders for itself; Super Admin says which branch. The Central Store does not order from itself. */
export function orderingBranch(actor: Actor, requested?: string) {
  if (isCentral(actor)) throw HttpError.forbidden('The Central Store receives purchase orders; it does not raise them');
  const branchId = actor.branchId ?? requested;
  if (!branchId) throw HttpError.badRequest('Invalid request', { branchId: ['Select a branch'] });
  return branchId;
}

export async function nextPoNumber(tx: Prisma.TransactionClient, branchId: string) {
  const { code } = await tx.branch.findUniqueOrThrow({ where: { id: branchId }, select: { code: true } });
  const prefix = `PO-${code}-${businessToday().slice(2, 7).replace('-', '')}-`;
  const seq = (await tx.purchaseOrder.count({ where: { branchId, poNumber: { startsWith: prefix } } })) + 1;
  return `${prefix}${String(seq).padStart(3, '0')}`;
}

// ─── Reading ────────────────────────────────────────────────────────────────

const supplySelect = {
  id: true,
  challanNumber: true,
  note: true,
  createdAt: true,
  createdBy: { select: { name: true } },
  toBranch: { select: { id: true, code: true, name: true } },
  purchaseOrder: { select: { poNumber: true } },
  lines: {
    select: {
      id: true,
      partId: true,
      quantity: true,
      unitRate: true,
      status: true,
      receivedQuantity: true,
      discrepancyNote: true,
      part: { select: { code: true, name: true, color: true, brand: { select: { name: true } }, deviceModel: { select: { name: true } } } },
    },
    orderBy: { part: { code: 'asc' } },
  },
} satisfies Prisma.StockSupplySelect;

function toSupplyDto(s: Prisma.StockSupplyGetPayload<{ select: typeof supplySelect }>): SupplyDto {
  const lines = s.lines.map((l) => {
    const rate = l.unitRate?.toNumber() ?? 0;
    return {
      transferId: l.id,
      partId: l.partId,
      partCode: l.part.code,
      product: l.part.name,
      color: l.part.color,
      quantity: l.quantity,
      rate,
      amount: roundMoney(l.quantity * rate),
      status: l.status,
      receivedQuantity: l.receivedQuantity,
      discrepancyNote: l.discrepancyNote,
    };
  });
  const live = lines.filter((l) => l.status !== 'CANCELLED');
  return {
    id: s.id,
    challanNumber: s.challanNumber,
    poNumber: s.purchaseOrder?.poNumber ?? null,
    branch: s.toBranch,
    note: s.note,
    createdBy: s.createdBy.name,
    createdAt: s.createdAt.toISOString(),
    lines,
    totalQuantity: live.reduce((n, l) => n + l.quantity, 0),
    totalAmount: roundMoney(live.reduce((n, l) => n + l.amount, 0)),
  };
}

export const poSelect = {
  id: true,
  poNumber: true,
  branchId: true,
  jobId: true,
  fromDate: true,
  toDate: true,
  status: true,
  source: true,
  note: true,
  centralNote: true,
  lines: true,
  createdAt: true,
  forwardedAt: true,
  branch: { select: { code: true, name: true } },
  job: { select: { id: true, jobNumber: true, brand: { select: { name: true } }, deviceModel: { select: { name: true } }, manualBrand: true, manualModel: true } },
  createdBy: { select: { name: true } },
  supplies: { select: supplySelect, orderBy: { createdAt: 'asc' } },
  remarks: { select: { id: true, remark: true, status: true, createdAt: true, createdBy: { select: { name: true } } }, orderBy: { createdAt: 'desc' } },
  statusHistory: { select: { id: true, fromStatus: true, toStatus: true, note: true, changedAt: true, changedBy: { select: { name: true } } }, orderBy: { changedAt: 'desc' } },
} satisfies Prisma.PurchaseOrderSelect;

type PoRecord = Prisma.PurchaseOrderGetPayload<{ select: typeof poSelect }>;

/** A short receipt puts the missing quantity back on the pending list; a cancelled line was never supplied. */
function progressOf(lines: PoRowDto[], supplies: SupplyDto[]): PoProgressDto[] {
  const sent = supplies.flatMap((s) => s.lines).filter((l) => l.status !== 'CANCELLED');
  return lines.map((line) => {
    const mine = sent.filter((l) => l.partId === line.partId);
    const supplied = mine.reduce((n, l) => n + (supplyCounted(l) ?? l.quantity), 0);
    const received = mine.reduce((n, l) => n + (supplyCounted(l) ?? 0), 0);
    return { partId: line.partId, ordered: line.quantity, supplied, received, pending: Math.max(0, line.quantity - supplied) };
  });
}

function stageOf(status: PoRecord['status'], progress: PoProgressDto[]): PoStage {
  if (status === 'DRAFT' || status === 'REJECTED' || status === 'CLOSED' || status === 'UNAVAILABLE') return status;
  if (status === 'FORWARDED') return 'SENT';
  if (status === 'PARTIALLY_RECEIVED') return 'PARTIALLY_RECEIVED';
  if (status === 'RECEIVED') return 'COMPLETED';
  if (progress.every((p) => p.pending === 0)) return progress.every((p) => p.received >= p.ordered) ? 'COMPLETED' : 'IN_TRANSIT';
  return progress.some((p) => p.supplied > 0) ? 'PART_SUPPLIED' : 'ACCEPTED';
}

export function toPoDto(r: PoRecord): PurchaseOrderDto {
  const lines = r.lines as unknown as PoRowDto[];
  const supplies = r.supplies.map(toSupplyDto);
  const progress = progressOf(lines, supplies);
  const jobDevice = r.job
    ? r.job.manualBrand || r.job.manualModel
      ? `${r.job.manualBrand ?? ''} ${r.job.manualModel ?? ''}`.trim()
      : `${r.job.brand?.name ?? ''} ${r.job.deviceModel?.name ?? ''}`.trim()
    : '';
  return {
    id: r.id,
    poNumber: r.poNumber,
    branchId: r.branchId,
    branchCode: r.branch.code,
    branchName: r.branch.name,
    from: r.fromDate,
    to: r.toDate,
    status: r.status,
    source: r.source,
    job: r.job ? { id: r.job.id, jobNumber: String(r.job.jobNumber), device: jobDevice || 'Device' } : null,
    stage: stageOf(r.status, progress),
    note: r.note,
    centralNote: r.centralNote,
    createdBy: r.createdBy.name,
    createdAt: r.createdAt.toISOString(),
    forwardedAt: r.forwardedAt?.toISOString() ?? null,
    lines,
    progress,
    supplies,
    remarks: r.remarks.map((rm) => ({
      id: rm.id,
      remark: rm.remark,
      status: rm.status,
      createdBy: rm.createdBy.name,
      createdAt: rm.createdAt.toISOString(),
    })),
    statusHistory: r.statusHistory.map((h) => ({
      id: h.id,
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      note: h.note,
      changedBy: h.changedBy.name,
      changedAt: h.changedAt.toISOString(),
    })),
    totalQuantity: lines.reduce((s, l) => s + l.quantity, 0),
    totalAmount: roundMoney(lines.reduce((s, l) => s + l.amount, 0)),
  };
}

/** Which tabs of the Purchase Orders page an order belongs to. */
function poViews(po: PurchaseOrderDto): PoView[] {
  if (po.stage === 'DRAFT') return ['draft', 'all'];
  const pending = po.progress.some((p) => p.pending > 0);
  const onTheWay = po.supplies.some((s) => s.lines.some((l) => l.status === 'SENT'));
  // Received short and settled since: nothing left to send or to count.
  const finished = ['COMPLETED', 'REJECTED', 'CLOSED'].includes(po.stage) || (po.stage === 'PARTIALLY_RECEIVED' && !pending && !onTheWay);
  return [
    ...(onTheWay ? (['transit'] as const) : []),
    ...(finished ? (['done'] as const) : (['open'] as const)),
    ...(po.stage === 'SENT' ? (['new'] as const) : []),
    ...(po.stage === 'UNAVAILABLE' ? (['unavailable'] as const) : []),
    ...(!finished && pending && ['ACCEPTED', 'PART_SUPPLIED', 'PARTIALLY_RECEIVED'].includes(po.stage) ? (['supply'] as const) : []),
    'all',
  ];
}

/**
 * Purchase Orders page: search, filters, tabs with counts. Branches see their own orders; the Central Store sees every
 * order that has been sent to it. Where an order stands is worked out from its supplies.
 */
export async function pageOfOrders(query: PoPageQuery, actor: Actor): Promise<PoPageDto> {
  const range = optionalBusinessRange(query.from, query.to);
  const [rows, partFilter] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where: {
        ...(seesAllOrders(actor) ? { ...(query.branchId && { branchId: query.branchId }), ...(isCentral(actor) && { status: { not: 'DRAFT' } }) } : { branchId: orderingBranch(actor) }),
        ...(range && { createdAt: range }),
      },
      orderBy: { createdAt: 'desc' },
      take: 2000,
      select: poSelect,
    }),
    partFilterOf({ ...query, search: undefined }),
  ]);
  const parts = partFilter && new Set((await prisma.part.findMany({ where: partFilter, select: { id: true } })).map((p) => p.id));
  const words = query.search?.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6) ?? [];
  const orders = rows
    .map(toPoDto)
    .filter((po) => {
      if (parts && !po.lines.some((l) => parts.has(l.partId))) return false;
      if (!words.length) return true;
      const text = [po.poNumber, po.branchName, po.branchCode, po.note, po.createdBy, po.job?.jobNumber, po.job?.device, ...po.supplies.map((s) => s.challanNumber), ...po.lines.flatMap((l) => [l.partCode, l.product, l.brand, l.model, l.color, l.category, l.subcategory])]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .map((po) => ({ po, views: poViews(po) }));
  const counts = Object.fromEntries(PO_VIEWS.map((v) => [v, orders.filter((o) => o.views.includes(v)).length])) as PoPageDto['counts'];
  const matching = orders.filter((o) => o.views.includes(query.view));
  const page = Math.min(query.page, Math.max(1, Math.ceil(matching.length / query.pageSize)));
  return { items: matching.slice((page - 1) * query.pageSize, page * query.pageSize).map((o) => o.po), total: matching.length, page, pageSize: query.pageSize, counts };
}

/** Has the branch counted in everything it ordered? Decides whether a receipt finishes the order. */
export async function fullyReceived(id: string, tx: Prisma.TransactionClient) {
  // Locks the order, so of two lines counted in at the same moment the second one sees the first.
  await tx.$queryRaw`SELECT 1 FROM purchase_orders WHERE id = ${id}::uuid FOR UPDATE`;
  return (await loadPo(id, tx)).progress.every((p) => p.received >= p.ordered);
}

async function loadPo(id: string, db: Prisma.TransactionClient = prisma) {
  const po = await db.purchaseOrder.findUnique({ where: { id }, select: poSelect });
  if (!po) throw HttpError.notFound('Purchase order not found');
  return toPoDto(po);
}

// ─── Branch side ────────────────────────────────────────────────────────────

export async function createManual(data: ManualPoData, actor: Actor) {
  await assertCan(actor, 'manage_po');
  const branchId = orderingBranch(actor, data.branchId);
  const branch = await prisma.branch.findUnique({ where: { id: branchId }, select: { type: true } });
  if (!branch || branch.type === 'CENTRAL_STORE') throw HttpError.badRequest('Invalid request', { branchId: ['Select a branch store'] });
  const parts = await prisma.part.findMany({
    where: { id: { in: data.lines.map((l) => l.partId) }, isActive: true, OR: [{ branchId: null }, { branchId }] },
    select: { id: true, code: true, name: true, category: true, subcategory: true, color: true, costPrice: true, branchSalePrice: true, brand: { select: { name: true } }, deviceModel: { select: { name: true } } },
  });
  const byId = new Map(parts.map((p) => [p.id, p]));
  const lines: PoRowDto[] = data.lines.map(({ partId, quantity }) => {
    const p = byId.get(partId);
    if (!p) throw HttpError.badRequest('Invalid request', { lines: ['Select active parts of this branch'] });
    // The warehouse charges the branch its branch rate; fall back to cost when no branch rate is set.
    const unitCost = p.branchSalePrice?.toNumber() ?? p.costPrice?.toNumber() ?? 0;
    return {
      partId, partCode: p.code, product: p.name, category: p.category, subcategory: p.subcategory, color: p.color,
      brand: p.brand?.name ?? null, model: p.deviceModel?.name ?? null, quantity, unitCost, amount: roundMoney(quantity * unitCost),
    };
  });
  const today = businessToday();

  return prisma.$transaction(async (tx) => {
    const poNumber = await nextPoNumber(tx, branchId);
    const po = await tx.purchaseOrder.create({
      data: {
        poNumber, branchId, source: 'MANUAL', fromDate: today, toDate: today, note: data.note || null, lines, createdById: actor.sub,
        ...(data.send && { status: 'FORWARDED', forwardedAt: new Date() }),
      },
      select: poSelect,
    });
    await recordAudit({ actorId: actor.sub, action: data.send ? 'po.forwarded' : 'po.created', entityType: 'purchase_order', entityId: po.id, branchId, metadata: { poNumber, lines: lines.length, manual: true }, ip: actor.ip }, tx);
    return toPoDto(po);
  });
}

async function centralStockByCode(centralId: string, codes: string[]) {
  const held = await prisma.partStock.findMany({ where: { branchId: centralId, quantity: { gt: 0 }, part: { isActive: true, code: { in: codes } } }, select: { quantity: true, part: { select: { code: true } } } });
  const most = new Map<string, number>();
  for (const s of held) most.set(s.part.code, Math.max(most.get(s.part.code) ?? 0, s.quantity));
  return most;
}

/** Part picker for a new order (or a typed line of one): shows the branch's stock next to what the warehouse can supply. */
export async function searchParts(actor: Actor, search: string, requested?: string): Promise<PoPartSearchRowDto[]> {
  // The Central Store looks for a part on behalf of the branch that ordered it.
  const branchId = isCentral(actor) ? requested : orderingBranch(actor, requested);
  if (!branchId) throw HttpError.badRequest('Invalid request', { branchId: ['Select a branch'] });
  const store = await centralStore();
  const parts = await prisma.part.findMany({
    where: {
      isActive: true,
      OR: [{ branchId: null }, { branchId }],
      hiddenIn: { none: { branchId } },
      AND: searchFilter(search),
    },
    orderBy: { code: 'asc' },
    take: 20,
    select: {
      id: true, code: true, name: true, color: true, costPrice: true, branchSalePrice: true,
      brand: { select: { name: true } }, deviceModel: { select: { name: true } },
      stocks: { where: { branchId }, select: { branchId: true, quantity: true } },
    },
  });
  // The Central Store holds its stock on its own copy of each part (same code).
  const warehouse = await centralStockByCode(store.id, parts.map((p) => p.code));
  return parts.map((p) => ({
    partId: p.id,
    code: p.code,
    name: p.name,
    color: p.color,
    brand: p.brand?.name ?? null,
    model: p.deviceModel?.name ?? null,
    branchQty: p.stocks.find((s) => s.branchId === branchId)?.quantity ?? 0,
    warehouseQty: warehouse.get(p.code) ?? 0,
    rate: p.branchSalePrice?.toNumber() ?? p.costPrice?.toNumber() ?? 0,
  }));
}

/**
 * The waiting job gets the store request it would have had if the engineer had picked the part from the catalogue, so
 * the store can issue it when it arrives (and the job goes on). Choosing again moves that request to the new part.
 */
async function requestChosenPart(tx: Prisma.TransactionClient, jobId: string, line: PoRowDto, part: { id: string; code: string; name: string; sellingPrice: number }, typed: string, actor: Actor) {
  const job = await tx.job.findUnique({ where: { id: jobId }, select: { status: true, assignedEngineerId: true } });
  if (job?.status !== 'SPARE_PENDING') return;
  const moved = line.typed === undefined ? { count: 0 } : await tx.jobPart.updateMany({ where: { jobId, partId: line.partId, status: 'NOT_AVAILABLE' }, data: { partId: part.id, unitPrice: part.sellingPrice } });
  if (!moved.count && !(await tx.jobPart.count({ where: { jobId, partId: part.id, status: { in: ['REQUESTED', 'NOT_AVAILABLE'] } } }))) {
    await tx.jobPart.create({
      data: { jobId, partId: part.id, quantity: line.quantity, unitPrice: part.sellingPrice, status: 'NOT_AVAILABLE', note: `Asked as “${typed}”`.slice(0, 300), requestedById: job.assignedEngineerId ?? actor.sub },
    });
  }
  await tx.job.update({ where: { id: jobId }, data: { sparePart: `${part.code} – ${part.name}` } });
}

/**
 * A job's "spare not available" order may hold only typed text, which nothing can be dispatched for. The branch or the
 * Central Store puts the matching catalogue part in its place; it can be changed until something was sent for it.
 */
export async function choosePart(id: string, data: PoChoosePartData, actor: Actor) {
  const seen = await loadPo(id);
  if (!seesAllOrders(actor)) {
    await assertCan(actor, 'manage_po');
    if (orderingBranch(actor) !== seen.branchId) throw HttpError.forbidden();
  }
  if (!['FORWARDED', 'ACCEPTED', 'DISPATCHED', 'PARTIALLY_RECEIVED', 'UNAVAILABLE'].includes(seen.status)) throw HttpError.conflict('This order is not open any more');
  const part = await prisma.part.findFirst({
    where: { id: data.partId, isActive: true, OR: [{ branchId: null }, { branchId: seen.branchId }] },
    select: { id: true, code: true, name: true, category: true, subcategory: true, color: true, costPrice: true, branchSalePrice: true, sellingPrice: true, brand: { select: { name: true } }, deviceModel: { select: { name: true } } },
  });
  if (!part) throw HttpError.badRequest('Invalid request', { partId: ['Choose an active part of the ordering branch'] });
  await prisma.$transaction(async (tx) => {
    // Writing the unchanged status first locks the order row, so a dispatch or another choice cannot slip in between.
    const { count } = await tx.purchaseOrder.updateMany({ where: { id, status: seen.status }, data: { status: seen.status } });
    if (!count) throw HttpError.conflict('This order was just updated by someone else. Try again.');
    const po = await loadPo(id, tx);
    const line = po.lines.find((l) => l.partId === data.linePartId);
    if (!line || (line.partCode !== PO_TYPED_CODE && line.typed === undefined)) throw HttpError.badRequest('Invalid request', { partId: ['This line already has a catalogue part'] });
    if (po.supplies.some((s) => s.lines.some((l) => l.partId === line.partId && l.status !== 'CANCELLED'))) throw HttpError.conflict('Parts were already sent for this line');
    if (po.lines.some((l) => l !== line && l.partId === part.id)) throw HttpError.badRequest('Invalid request', { partId: ['This part is already on the order'] });
    const typed = line.typed ?? line.product;
    const unitCost = part.branchSalePrice?.toNumber() ?? part.costPrice?.toNumber() ?? 0;
    const chosen: PoRowDto = {
      partId: part.id, partCode: part.code, product: part.name, category: part.category, subcategory: part.subcategory, color: part.color,
      brand: part.brand?.name ?? null, model: part.deviceModel?.name ?? null, quantity: line.quantity, unitCost, amount: roundMoney(unitCost * line.quantity), typed,
    };
    await tx.purchaseOrder.update({ where: { id }, data: { lines: po.lines.map((l) => (l === line ? chosen : l)) } });
    if (po.job) await requestChosenPart(tx, po.job.id, line, { ...part, sellingPrice: part.sellingPrice.toNumber() }, typed, actor);
    await tx.poRemark.create({ data: { purchaseOrderId: id, remark: `Part for “${typed}”: ${part.code} ${part.name}${part.color ? ` (${part.color})` : ''}`, status: po.status, createdById: actor.sub } });
    await recordAudit({ actorId: actor.sub, action: 'po.part_chosen', entityType: 'purchase_order', entityId: id, branchId: po.branchId, metadata: { poNumber: po.poNumber, typed, code: part.code }, ip: actor.ip }, tx);
  });
}

export async function send(id: string, actor: Actor) {
  await assertCan(actor, 'manage_po');
  const po = await loadPo(id);
  if (orderingBranch(actor, po.branchId) !== po.branchId) throw HttpError.forbidden();
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.purchaseOrder.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'FORWARDED', forwardedAt: new Date() } });
    if (!count) throw HttpError.conflict('This purchase order was already sent');
    await recordAudit({ actorId: actor.sub, action: 'po.forwarded', entityType: 'purchase_order', entityId: id, branchId: po.branchId, metadata: { poNumber: po.poNumber }, ip: actor.ip }, tx);
  });
}

// ─── Central side ───────────────────────────────────────────────────────────

export async function accept(id: string, actor: Actor) {
  assertSupplier(actor);
  const po = await loadPo(id);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.purchaseOrder.updateMany({ where: { id, status: { in: ['FORWARDED', 'UNAVAILABLE'] } }, data: { status: 'ACCEPTED', decidedAt: new Date() } });
    if (!count) throw HttpError.conflict('Only a pending or unavailable purchase order can be accepted');
    await tx.poStatusHistory.create({ data: { purchaseOrderId: id, fromStatus: po.status, toStatus: 'ACCEPTED', changedById: actor.sub } });
    await recordAudit({ actorId: actor.sub, action: 'po.accepted', entityType: 'purchase_order', entityId: id, branchId: po.branchId, metadata: { poNumber: po.poNumber }, ip: actor.ip }, tx);
  });
}

/** Add a Main Store remark (and optionally mark PO as Unavailable with expected waiting period). */
export async function addRemark(id: string, data: PoRemarkData, actor: Actor) {
  assertSupplier(actor);
  const po = await loadPo(id);
  return prisma.$transaction(async (tx) => {
    const nextStatus = data.markUnavailable ? 'UNAVAILABLE' : po.status;
    if (data.markUnavailable && !['FORWARDED', 'ACCEPTED', 'UNAVAILABLE'].includes(po.status)) {
      throw HttpError.conflict('Only pending or processing POs can be marked unavailable');
    }
    if (data.markUnavailable) {
      await tx.purchaseOrder.update({ where: { id }, data: { status: 'UNAVAILABLE', centralNote: data.remark, decidedAt: new Date() } });
      await tx.poStatusHistory.create({
        data: { purchaseOrderId: id, fromStatus: po.status, toStatus: 'UNAVAILABLE', note: data.remark, changedById: actor.sub },
      });
    } else {
      await tx.purchaseOrder.update({ where: { id }, data: { centralNote: data.remark } });
    }
    const created = await tx.poRemark.create({
      data: { purchaseOrderId: id, remark: data.remark, status: nextStatus, createdById: actor.sub },
      select: { id: true, remark: true, status: true, createdAt: true, createdBy: { select: { name: true } } },
    });
    return {
      id: created.id,
      remark: created.remark,
      status: created.status,
      createdBy: created.createdBy.name,
      createdAt: created.createdAt.toISOString(),
    };
  });
}

/** Reject an order nothing has been sent against; its job parts become available to order again. */
export async function reject(id: string, reason: string, actor: Actor) {
  assertSupplier(actor);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.purchaseOrder.updateMany({ where: { id, status: { in: ['FORWARDED', 'ACCEPTED'] } }, data: { status: 'REJECTED', centralNote: reason, decidedAt: new Date() } });
    if (!count) throw HttpError.conflict('This purchase order can no longer be rejected');
    // Checked after the update has locked the row, so a dispatch cannot slip in between.
    const po = await loadPo(id, tx);
    if (po.progress.some((p) => p.supplied > 0)) throw HttpError.conflict('Parts were already sent against this order — close it short instead');
    await tx.jobPart.updateMany({ where: { poId: id }, data: { poId: null } });
    await recordAudit({ actorId: actor.sub, action: 'po.rejected', entityType: 'purchase_order', entityId: id, branchId: po.branchId, metadata: { poNumber: po.poNumber, reason }, ip: actor.ip }, tx);
  });
}

export async function closeShort(id: string, reason: string, actor: Actor) {
  assertSupplier(actor);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.purchaseOrder.updateMany({ where: { id, status: { in: ['ACCEPTED', 'DISPATCHED', 'PARTIALLY_RECEIVED'] } }, data: { status: 'CLOSED', centralNote: reason, decidedAt: new Date() } });
    if (!count) throw HttpError.conflict('Only an order that is being supplied can be closed short');
    const po = await loadPo(id, tx);
    if (po.progress.every((p) => p.pending === 0)) throw HttpError.conflict('Nothing is pending on this order');
    await recordAudit({ actorId: actor.sub, action: 'po.closed_short', entityType: 'purchase_order', entityId: id, branchId: po.branchId, metadata: { poNumber: po.poNumber, reason }, ip: actor.ip }, tx);
  });
}

/** Dispatch parts from Central on a new challan. Against an order, never more than what is still pending. */
export async function supply(data: SupplyCreateData, actor: Actor): Promise<SupplyDto> {
  assertSupplier(actor);
  const central = await centralStore();

  return prisma.$transaction(async (tx) => {
    let toBranchId = data.toBranchId;
    if (data.purchaseOrderId) {
      // Updating first locks the order row, so two dispatches cannot both fill the same pending quantity.
      const { count } = await tx.purchaseOrder.updateMany({
        where: { id: data.purchaseOrderId, status: { in: ['FORWARDED', 'ACCEPTED', 'DISPATCHED', 'PARTIALLY_RECEIVED', 'UNAVAILABLE'] } },
        data: { status: 'DISPATCHED', decidedAt: new Date() },
      });
      if (!count) throw HttpError.conflict('This purchase order is not open for supply');
      const po = await loadPo(data.purchaseOrderId, tx);
      await tx.poStatusHistory.create({
        data: { purchaseOrderId: data.purchaseOrderId, fromStatus: po.status, toStatus: 'DISPATCHED', note: data.note ?? 'Stock dispatched', changedById: actor.sub },
      });
      const pending = new Map(po.progress.map((p) => [p.partId, p.pending]));
      for (const line of data.lines) {
        const left = pending.get(line.partId);
        if (left === undefined) throw HttpError.badRequest('Invalid request', { lines: ['A part is not on this purchase order'] });
        if (line.quantity > left) {
          const code = po.lines.find((l) => l.partId === line.partId)?.partCode ?? '';
          throw HttpError.badRequest('Invalid request', { lines: [`${code}: only ${left} pending on this order`] });
        }
      }
      toBranchId = po.branchId;
    }
    if (!toBranchId) throw HttpError.badRequest('Invalid request', { toBranchId: ['Select the branch'] });
    const to = await tx.branch.findUnique({ where: { id: toBranchId }, select: { id: true, code: true, isActive: true } });
    if (!to?.isActive || to.id === central.id) throw HttpError.badRequest('Invalid request', { toBranchId: ['Select an active branch'] });

    const parts = await tx.part.findMany({ where: { id: { in: data.lines.map((l) => l.partId) }, isActive: true }, select: { id: true, code: true, branchId: true } });
    const byId = new Map(parts.map((p) => [p.id, p]));
    const prefix = `CH-${businessToday().slice(2, 7).replace('-', '')}-`;
    const challanNumber = `${prefix}${String((await tx.stockSupply.count({ where: { challanNumber: { startsWith: prefix } } })) + 1).padStart(4, '0')}`;
    const challan = await tx.stockSupply.create({
      data: { challanNumber, purchaseOrderId: data.purchaseOrderId ?? null, toBranchId: to.id, note: data.note || null, createdById: actor.sub },
      select: { id: true },
    });

    for (const line of data.lines) {
      const part = byId.get(line.partId);
      if (!part) throw HttpError.badRequest('Invalid request', { lines: ['A part is inactive'] });
      // An order names the branch's copy of the part; the stock leaves the Central Store's own copy.
      const fromPartId = await sourcePart(tx, part.id, central.id, line.quantity);
      await tx.stockTransfer.create({
        data: { partId: part.id, fromBranchId: central.id, toBranchId: to.id, quantity: line.quantity, unitRate: line.rate, supplyId: challan.id, note: challanNumber, sentById: actor.sub },
      });
      try {
        await applyMovement(tx, { partId: fromPartId, branchId: central.id, type: 'TRANSFER_OUT', quantity: -line.quantity, unitCost: line.rate, reference: `${challanNumber} to ${to.code}`, actorId: actor.sub });
      } catch (err) {
        if (err instanceof HttpError) throw HttpError.conflict(`Not enough stock of ${part.code} in the Central Store`);
        throw err;
      }
    }
    await recordAudit({ actorId: actor.sub, action: 'supply.dispatched', entityType: 'stock_supply', entityId: challan.id, branchId: to.id, metadata: { challanNumber, lines: data.lines.length, to: to.code }, ip: actor.ip }, tx);
    return toSupplyDto(await tx.stockSupply.findUniqueOrThrow({ where: { id: challan.id }, select: supplySelect }));
  });
}

function supplyTotals(list: SupplyDto[]): SupplyTotals {
  const t: SupplyTotals = { challans: list.length, sent: 0, sentValue: 0, received: 0, receivedValue: 0, inTransit: 0 };
  for (const l of list.flatMap((c) => c.lines)) {
    if (l.status === 'CANCELLED') continue;
    const counted = supplyCounted(l);
    t.sent += l.quantity;
    t.sentValue += l.amount;
    if (counted === null) t.inTransit += l.quantity;
    else {
      t.received += counted;
      t.receivedValue += counted * l.rate;
    }
  }
  return { ...t, sentValue: roundMoney(t.sentValue), receivedValue: roundMoney(t.receivedValue) };
}

/** Supplies page: challans with search, filters, tabs with counts and totals. Branches see only their own. */
export async function supplies(query: SupplyPageQuery, actor: Actor): Promise<SupplyPageDto> {
  const branchId = seesAllOrders(actor) ? query.branchId : orderingBranch(actor);
  const [rows, partFilter] = await Promise.all([
    prisma.stockSupply.findMany({
      where: { createdAt: optionalBusinessRange(query.from, query.to), ...(branchId && { toBranchId: branchId }) },
      orderBy: { createdAt: 'desc' },
      take: 5000,
      select: supplySelect,
    }),
    partFilterOf({ ...query, search: undefined }),
  ]);
  const parts = partFilter && new Set((await prisma.part.findMany({ where: partFilter, select: { id: true } })).map((p) => p.id));
  const words = query.search?.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6) ?? [];
  const IN_VIEW: Record<SupplyView, (s: SupplyState) => boolean> = {
    all: () => true,
    transit: (s) => s === 'TRANSIT' || s === 'PART',
    short: (s) => s === 'SHORT',
    done: (s) => s === 'DONE',
  };
  const found = rows
    .filter((r) => {
      if (parts && !r.lines.some((l) => parts.has(l.partId))) return false;
      const text = [r.challanNumber, r.purchaseOrder?.poNumber, r.toBranch.name, r.toBranch.code, r.note, r.createdBy.name, ...r.lines.flatMap((l) => [l.part.code, l.part.name, l.part.color, l.part.brand?.name, l.part.deviceModel?.name])].filter(Boolean).join(' ').toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .map(toSupplyDto)
    .map((dto) => ({ dto, state: supplyState(dto) }));
  const counts = Object.fromEntries(SUPPLY_VIEWS.map((v) => [v, found.filter((x) => IN_VIEW[v](x.state)).length])) as SupplyPageDto['counts'];
  const matching = found.filter((x) => IN_VIEW[query.view](x.state)).map((x) => x.dto);
  const branches = new Map<string, SupplyDto[]>();
  for (const c of matching) branches.set(c.branch.id, [...(branches.get(c.branch.id) ?? []), c]);
  const page = Math.min(query.page, Math.max(1, Math.ceil(matching.length / query.pageSize)));
  return {
    items: matching.slice((page - 1) * query.pageSize, page * query.pageSize),
    total: matching.length,
    page,
    pageSize: query.pageSize,
    counts,
    totals: supplyTotals(matching),
    byBranch: [...branches.values()].map((list) => ({ branch: list[0]!.branch, ...supplyTotals(list) })).sort((a, b) => a.branch.name.localeCompare(b.branch.name)),
  };
}

export async function overview(actor: Actor): Promise<CentralOverviewDto> {
  assertSupplier(actor);
  const central = await centralStore();
  const [branches, parts, stocks, orders, transit, billsAgg] = await Promise.all([
    prisma.branch.findMany({ where: { isActive: true, type: { not: 'CENTRAL_STORE' } }, select: { id: true, code: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.part.findMany({ where: { isActive: true }, select: { id: true, branchId: true, reorderLevel: true, costPrice: true } }),
    prisma.partStock.findMany({ where: { part: { isActive: true } }, select: { partId: true, branchId: true, quantity: true } }),
    prisma.purchaseOrder.findMany({ where: { status: { in: ['FORWARDED', 'ACCEPTED', 'DISPATCHED', 'PARTIALLY_RECEIVED', 'UNAVAILABLE'] } }, orderBy: { createdAt: 'desc' }, select: poSelect }),
    prisma.stockTransfer.findMany({ where: { status: 'SENT', OR: [{ fromBranchId: central.id }, { toBranchId: central.id }] }, select: { fromBranchId: true, toBranchId: true } }),
    prisma.purchaseBill.aggregate({ _sum: { totalAmount: true } }),
  ]);
  const open = orders.map(toPoDto).filter((p) => p.stage !== 'COMPLETED');
  const partById = new Map(parts.map((p) => [p.id, p]));
  const summary = (branchId: string) => {
    const mine = stocks.filter((s) => s.branchId === branchId);
    // "Low" covers parts the store has stocked before, so a new branch is not flagged for the whole catalogue.
    return {
      items: mine.filter((s) => s.quantity > 0).length,
      units: mine.reduce((n, s) => n + s.quantity, 0),
      value: roundMoney(mine.reduce((n, s) => n + s.quantity * (partById.get(s.partId)?.costPrice?.toNumber() ?? 0), 0)),
      low: mine.filter((s) => s.quantity <= (partById.get(s.partId)?.reorderLevel ?? 0)).length,
    };
  };
  const centralStocks = new Map(stocks.filter((s) => s.branchId === central.id).map((s) => [s.partId, s.quantity]));
  // Only the Central Store's own list: other branches' copies of a part are never stocked here.
  const outOfStockCount = parts.filter((p) => (p.branchId === null || p.branchId === central.id) && (centralStocks.get(p.id) ?? 0) <= 0).length;
  const branchRows = branches.map((b) => ({
    ...b,
    ...summary(b.id),
    openOrders: open.filter((p) => p.branchId === b.id).length,
    inTransit: transit.filter((t) => t.toBranchId === b.id).length,
  }));
  return {
    newOrders: open.filter((p) => p.stage === 'SENT').length,
    ordersToSupply: open.filter((p) => p.stage === 'ACCEPTED' || p.stage === 'PART_SUPPLIED').length,
    linesInTransit: transit.filter((t) => t.fromBranchId === central.id).length,
    recallsInTransit: transit.filter((t) => t.toBranchId === central.id).length,
    totalPurchaseAmount: billsAgg._sum.totalAmount?.toNumber() ?? 0,
    outOfStockCount,
    branchLowStockAlerts: branchRows.reduce((s, b) => s + b.low, 0),
    totalBranches: branches.length,
    central: { id: central.id, ...summary(central.id) },
    branches: branchRows,
    recentPos: open.slice(0, 10).map((p) => ({
      id: p.id,
      poNumber: p.poNumber,
      branchName: p.branchName,
      partName: p.lines[0] ? `${p.lines[0].product}${p.lines.length > 1 ? ` +${p.lines.length - 1}` : ''}` : '-',
      quantity: p.totalQuantity,
      date: p.createdAt.slice(0, 10),
      stage: p.stage,
    })),
  };
}
