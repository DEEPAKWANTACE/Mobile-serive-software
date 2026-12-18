import { ROLES, roundMoney, type JobQuotedPartDto, type JobQuotedPartsData, type JobStatus, type QuotedPartInput } from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { recordAudit } from '../audit/audit.service.ts';
import { loadForAccess } from './jobs.service.ts';

/**
 * Parts quoted on a job sheet: picked from the phone model's part list with code, stock and price.
 * They are a quote shown on the job and its printed copy; stock moves only when a part is really used.
 */

type Db = Prisma.TransactionClient | typeof prisma;

export type QuotedPartRow = { partId: string; code: string; name: string; color: string | null; unitPrice: number; quantity: number; sortOrder: number };

/** Statuses in which the counter can still change the quoted parts (as for the bill). */
const EDITABLE_STATUSES: readonly JobStatus[] = [
  'RECEIVED', 'ASSIGNED', 'AWAITING_APPROVAL', 'IN_REPAIR', 'SPARE_PENDING', 'REPAIRED', 'TESTING', 'READY_FOR_DELIVERY', 'CUSTOMER_REJECTED',
];

/** Checks each part is active and usable at the branch, and snapshots its code, name, colour and price. */
export async function resolveQuotedParts(db: Db, branchIds: string[], input: QuotedPartInput[]): Promise<QuotedPartRow[]> {
  if (!input.length) return [];
  const parts = await db.part.findMany({
    where: { id: { in: input.map((p) => p.partId) } },
    select: { id: true, code: true, name: true, color: true, sellingPrice: true, isActive: true, branchId: true },
  });
  const byId = new Map(parts.map((p) => [p.id, p]));
  return input.map((p, sortOrder) => {
    const part = byId.get(p.partId);
    if (!part || !part.isActive || (part.branchId && !branchIds.includes(part.branchId))) {
      throw HttpError.badRequest('Invalid request', { quotedParts: [`${part ? `${part.code} ${part.name}` : 'A part'} is not available at this branch`] });
    }
    return {
      partId: part.id,
      code: part.code,
      name: part.name,
      color: part.color,
      unitPrice: part.sellingPrice.toNumber(),
      quantity: Number(p.quantity),
      sortOrder,
    };
  });
}

export const quotedPartsTotal = (rows: { unitPrice: number; quantity: number }[]) =>
  roundMoney(rows.reduce((sum, r) => sum + r.unitPrice * r.quantity, 0));

export const quotedPartSelect = {
  id: true,
  partId: true,
  code: true,
  name: true,
  color: true,
  quantity: true,
  unitPrice: true,
  part: {
    select: {
      fits: {
        select: { brand: { select: { id: true, name: true } }, deviceModel: { select: { id: true, name: true } } },
        orderBy: { sortOrder: 'asc' },
      },
    },
  },
} satisfies Prisma.JobQuotedPartSelect;

type QuotedRow = Prisma.JobQuotedPartGetPayload<{ select: typeof quotedPartSelect }>;

/** DTO rows with the stock now at the branch that has the phone. */
export async function toQuotedPartDtos(rows: QuotedRow[], branchId: string): Promise<JobQuotedPartDto[]> {
  if (!rows.length) return [];
  const stocks = await prisma.partStock.findMany({
    where: { branchId, partId: { in: rows.map((r) => r.partId) } },
    select: { partId: true, quantity: true },
  });
  const stockOf = new Map(stocks.map((s) => [s.partId, s.quantity]));
  return rows.map(({ part, ...r }) => ({
    ...r,
    unitPrice: r.unitPrice.toNumber(),
    stock: stockOf.get(r.partId) ?? 0,
    fits: part.fits.map((f) => ({ brand: f.brand, model: f.deviceModel })),
  }));
}

const COUNTER_ROLES: readonly string[] = [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO];

/**
 * Counter or the job's engineer replaces the parts quoted on a job. A part kept from before keeps the price it was quoted at;
 * a newly added one takes today's selling price.
 */
export async function setQuotedParts(id: string, data: JobQuotedPartsData, actor: Actor) {
  const job = await loadForAccess(id, actor);
  const isEngineer = actor.role === ROLES.ENGINEER && job.assignedEngineerId === actor.sub;
  const isCounter = COUNTER_ROLES.includes(actor.role) && (!actor.branchId || actor.branchId === job.branchId || actor.branchId === job.currentBranchId);
  if (!isEngineer && !isCounter) throw HttpError.forbidden('Only the counter of this job or its engineer can change its parts');
  if (!EDITABLE_STATUSES.includes(job.status)) throw HttpError.conflict('The parts of this job can no longer be changed');
  if (await prisma.invoice.count({ where: { jobId: id } })) throw HttpError.conflict('This job is already invoiced');

  return prisma.$transaction(async (tx) => {
    const before = await tx.jobQuotedPart.findMany({ where: { jobId: id }, select: { partId: true, code: true, name: true, color: true, unitPrice: true, quantity: true } });
    const kept = new Map(before.map((b) => [b.partId, b]));
    const fresh = await resolveQuotedParts(tx, [job.branchId, job.currentBranchId], data.parts.filter((p) => !kept.has(p.partId)));
    const freshById = new Map(fresh.map((f) => [f.partId, f]));
    const rows = data.parts.map((p, sortOrder) => {
      const old = kept.get(p.partId);
      return old
        ? { partId: p.partId, code: old.code, name: old.name, color: old.color, unitPrice: old.unitPrice.toNumber(), quantity: p.quantity, sortOrder }
        : { ...freshById.get(p.partId)!, quantity: p.quantity, sortOrder };
    });
    await tx.jobQuotedPart.deleteMany({ where: { jobId: id } });
    if (rows.length) await tx.jobQuotedPart.createMany({ data: rows.map((r) => ({ ...r, jobId: id })) });
    await recordAudit({
      actorId: actor.sub, action: 'job.quoted_parts_updated', entityType: 'job', entityId: id, branchId: job.branchId,
      metadata: {
        from: before.map((b) => `${b.code} ×${b.quantity}`),
        to: rows.map((r) => `${r.code} ×${r.quantity}`),
        total: quotedPartsTotal(rows),
      },
      ip: actor.ip,
    }, tx);
    return { total: quotedPartsTotal(rows) };
  });
}
