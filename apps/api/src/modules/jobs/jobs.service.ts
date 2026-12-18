import { randomUUID } from 'node:crypto';
import {
  ADMIN_REASSIGNABLE_STATUSES,
  ASSIGNABLE_STATUSES,
  CANCELLABLE_STATUSES,
  CLOSED_STATUSES,
  ENGINEER_OPEN_STATUSES,
  ENGINEER_VISIBLE_PHOTO_KINDS,
  JOB_STATUSES,
  JOB_PENDING_WITH,
  ROLES,
  roundMoney,
  type EngineerWorkloadDto,
  type JobStatsDto,
  type JobTrendDto,
  type JobStatus,
} from '@msm/shared';
import { Prisma } from '../../generated/prisma/client.ts';
import type {
  JobCancelData,
  JobPaymentData,
  RepairNotesData,
  JobCreateData,
  JobDeviceData,
  JobDeviceUpdateData,
  JobDto,
  JobHistoryEntryDto,
  JobListItemDto,
  JobListQuery,
  JobPhotoDto,
  PhotoKind,
} from '@msm/shared';
import { assertBranchAccess, branchScope } from '../../lib/access.ts';
import { HttpError } from '../../lib/http-error.ts';
import { detectImageType } from '../../lib/image-type.ts';
import { logger } from '../../lib/logger.ts';
import { contains, pageArgs, toPage } from '../../lib/pagination.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { storage } from '../../lib/storage.ts';
import { businessRange, businessToday, startOfBusinessDay } from '../../lib/business-date.ts';
import { recordAudit } from '../audit/audit.service.ts';
import { splitRows, type PaymentRow } from '../billing/split.ts';
import { jobPartSelect, toJobPartDto } from '../inventory/job-part.ts';
import { nextJobNumber, publicJobNumber } from './job-number.ts';
import { encryptSecret, decryptSecret } from '../../lib/secret-box.ts';
import { endAssignment, recordStatus, startAssignment } from './history.ts';
import { resolveJobDevices } from './device-data.ts';
import { quotedPartSelect, quotedPartsTotal, resolveQuotedParts, toQuotedPartDtos } from './quoted-parts.ts';

const isEngineer = (actor: Actor) => actor.role === ROLES.ENGINEER;

/**
 * Branch staff see jobs their branch owns (customer side) or that are physically with them (e.g. at L4).
 * Engineers only ever see jobs assigned to them.
 */
export function jobBranchScope(actor: Actor): Prisma.JobWhereInput {
  const scope = branchScope(actor); // throws for branch roles without a branch
  if (!scope.branchId) return {};
  return { OR: [{ branchId: scope.branchId }, { currentBranchId: scope.branchId }] };
}

/**
 * Everything still waiting on the engineer. A customer-rejected job stays with them until they return it
 * without repair, so it must not drop out of their list.
 */
const ENGINEER_VISIBLE_STATUSES: readonly JobStatus[] = [...ENGINEER_OPEN_STATUSES, 'CUSTOMER_REJECTED'];

function engineerJobScope(actor: Actor): Prisma.JobWhereInput {
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
  return {
    assignedEngineerId: actor.sub,
    OR: [
      { status: { in: [...ENGINEER_VISIBLE_STATUSES] } },
      { status: 'READY_FOR_DELIVERY', readyAt: { gte: twoDaysAgo } },
      { status: 'DELIVERED', deliveredAt: { gte: twoDaysAgo } },
    ],
  };
}

function jobScope(actor: Actor): Prisma.JobWhereInput {
  return isEngineer(actor) ? engineerJobScope(actor) : jobBranchScope(actor);
}

/** True if the actor's branch owns the job or currently has the phone (Super Admin: always). */
function canSeeBranch(actor: Actor, job: { branchId: string; currentBranchId: string }) {
  return !actor.branchId || actor.branchId === job.branchId || actor.branchId === job.currentBranchId;
}

/** Resolve which branch a branch-level query is about: own branch for staff, explicit for Super Admin. */
function resolveBranchId(actor: Actor, requested?: string) {
  if (actor.branchId) return actor.branchId;
  if (!requested) throw HttpError.badRequest('Invalid request', { branchId: ['Select a branch'] });
  return requested;
}

// ─── Photos (shared helpers) ────────────────────────────────────────────────

export type IncomingPhotos = Partial<Record<PhotoKind, Express.Multer.File[]>>;
type PreparedPhoto = { kind: PhotoKind; buffer: Buffer; mime: string; key: string };

/** Validates real image type of every file (never trust client mimetype) and assigns storage keys. */
export function preparePhotos(photos: IncomingPhotos): PreparedPhoto[] {
  const month = new Date().toISOString().slice(0, 7).replace('-', '/');
  return (Object.entries(photos) as [PhotoKind, Express.Multer.File[]][]).flatMap(([kind, files]) =>
    files.map((f) => {
      const type = detectImageType(f.buffer);
      if (!type) throw HttpError.badRequest(`"${f.originalname}" is not a JPEG, PNG or WebP image`);
      return { kind, buffer: f.buffer, mime: type.mime, key: `jobs/${month}/${randomUUID()}.${type.ext}` };
    }),
  );
}

/**
 * Writes files to storage, then runs `persist` (DB work). If anything fails, stored files are removed
 * so no orphaned images are left behind.
 */
export async function withStoredPhotos<T>(prepared: PreparedPhoto[], persist: () => Promise<T>): Promise<T> {
  const stored: string[] = [];
  try {
    for (const p of prepared) {
      await storage.put(p.key, p.buffer);
      stored.push(p.key);
    }
    return await persist();
  } catch (err) {
    await Promise.all(stored.map((k) => storage.delete(k).catch((e) => logger.warn({ err: e, key: k }, 'cleanup failed'))));
    throw err;
  }
}

export async function createPhotoRows(tx: Prisma.TransactionClient, jobId: string, prepared: PreparedPhoto[], actor: Actor) {
  const created: JobPhotoDto[] = [];
  for (const p of prepared) {
    const row = await tx.jobPhoto.create({
      data: { jobId, kind: p.kind, storageKey: p.key, mimeType: p.mime, sizeBytes: p.buffer.length, uploadedById: actor.sub },
      select: { id: true, kind: true, createdAt: true },
    });
    created.push({ ...row, createdAt: row.createdAt.toISOString() });
  }
  return created;
}

/** Staff who may be recorded as having taken the phone in (counter roles of the branch, or a Super Admin). */
async function findInwardStaff(branchId: string, userId: string) {
  const u = await prisma.user.findFirst({
    where: {
      id: userId,
      isActive: true,
      OR: [{ role: ROLES.SUPER_ADMIN }, { branchId, role: { in: [ROLES.CCO, ROLES.BRANCH_MANAGER] } }],
    },
    select: { id: true },
  });
  if (!u) throw HttpError.badRequest('Invalid request', { inwardById: ['Select a CCO / manager of this branch'] });
  return u;
}

export async function findBranchEngineer(branchId: string, engineerId: string) {
  const engineer = await prisma.user.findFirst({
    where: { id: engineerId, role: ROLES.ENGINEER, isActive: true, branchId },
    select: { id: true, name: true },
  });
  if (!engineer) throw HttpError.badRequest('Invalid request', { engineerId: ['Select an active engineer of this branch'] });
  return engineer;
}

// ─── Money ──────────────────────────────────────────────────────────────────

type MoneySource = {
  status: JobStatus;
  invoice: { total: Prisma.Decimal } | null;
  quotedAmount: Prisma.Decimal | null;
  estimatedAmount: Prisma.Decimal | null;
  payments: { kind: 'ADVANCE' | 'FINAL' | 'REFUND'; amount: Prisma.Decimal }[];
};

/** Total = invoice (delivered) → engineer estimate → intake estimate; Balance = Total − Paid (negative = refund due). */
export function jobMoney(j: MoneySource) {
  const total = j.status === 'CANCELLED' ? 0 : (j.invoice?.total ?? j.quotedAmount ?? j.estimatedAmount)?.toNumber() ?? 0;
  const paid = roundMoney(j.payments.reduce((s, p) => s + (p.kind === 'REFUND' ? -1 : 1) * p.amount.toNumber(), 0));
  return { totalAmount: roundMoney(total), paidAmount: paid, balance: roundMoney(total - paid) };
}

// ─── Create ─────────────────────────────────────────────────────────────────

/**
 * Creates a job sheet together with its photos in one request, so rules that depend on both
 * (Aadhaar required for flagged faults) are enforced and a job never exists without its photos.
 */
export async function create(data: JobCreateData, photos: IncomingPhotos, actor: Actor) {
  if (actor.role !== ROLES.CCO) throw HttpError.forbidden('Only a CCO can create a job sheet');
  // Branch staff create jobs for their own branch; Super Admin picks the branch.
  const branchId = actor.branchId ?? data.branchId;
  if (!branchId) throw HttpError.badRequest('Invalid request', { branchId: ['Select the branch'] });
  const branch = await prisma.branch.findUnique({ where: { id: branchId }, select: { id: true, code: true, type: true, isActive: true, allowManualDevice: true } });
  if (!branch || !branch.isActive || branch.type === 'CENTRAL_STORE') throw HttpError.badRequest('Invalid request', { branchId: ['Select an active branch'] });
  // Branch setting: the main phone must come from the brand / model catalogue.
  const first = data.devices?.[0] ?? data;
  if (!branch.allowManualDevice && first.jobType === 'MOBILE' && (first.manualBrand || first.manualModel)) {
    throw HttpError.badRequest('Invalid request', { brandId: ['Manual brand / model entry is turned off for this branch — select from the list'] });
  }

  const legacyDevice: JobDeviceData = {
    jobType: data.jobType,
    accessoryName: data.accessoryName,
    brandId: data.brandId,
    deviceModelId: data.deviceModelId,
    manualBrand: data.manualBrand,
    manualModel: data.manualModel,
    manualFault: data.manualFault,
    imei: data.imei,
    imei2: data.imei2,
    serialNumber: data.serialNumber,
    color: data.color,
    faults: data.faults,
    customerComplaint: data.customerComplaint,
    accessories: data.accessories,
    accessoriesOther: data.accessoriesOther,
    conditionNotes: data.conditionNotes,
    physicalConditionRemark: data.physicalConditionRemark,
  };
  const resolvedDevices = await resolveJobDevices(data.devices ?? [legacyDevice]);
  const primary = resolvedDevices.devices[0]!;

  // Anti-theft rule: some faults (e.g. software unlock) require the customer's ID proof.
  if (resolvedDevices.requiresIdProofNames.length && !photos.ID_PROOF?.length) {
    throw HttpError.badRequest('Invalid request', {
      idProof: [`Aadhaar / ID proof photo is required for: ${resolvedDevices.requiresIdProofNames.join(', ')}`],
    });
  }
  // Parts picked from the model's list: a quote, priced now; stock is untouched.
  const quotedParts = await resolveQuotedParts(prisma, [branch.id], data.quotedParts);
  const partsTotal = quotedPartsTotal(quotedParts);
  // A total typed by the counter wins; otherwise the sum of the chosen price options and quoted parts.
  const estimatedAmount =
    data.totalAmount !== undefined && data.totalAmount !== null
      ? data.totalAmount
      : partsTotal > 0
        ? roundMoney((resolvedDevices.estimatedAmount ?? 0) + partsTotal)
        : resolvedDevices.estimatedAmount;

  const loanerModelId = data.loanerPhone ? await findLoanerModel(branch.id, data.loanerBrandId!, data.loanerModelId!) : null;
  const engineer = data.engineerId ? await findBranchEngineer(branch.id, data.engineerId) : null;
  const inwardById = data.inwardById ? (await findInwardStaff(branch.id, data.inwardById)).id : actor.sub;
  const prepared = preparePhotos(photos);
  const {
    customer,
    faults: _faults,
    engineerId: _e,
    advance,
    branchId: _b,
    inwardById: _i,
    devicePassword,
    totalAmount: _t,
    skipDiagnosis,
    customerAlreadyApproved,
    devices: _devices,
    loanerPhone: _lp,
    loanerBrandId: _lb,
    loanerModelId: _lm,
    quotedParts: _qp,
    ...jobFields
  } = data;

  return withStoredPhotos(prepared, () =>
    prisma.$transaction(async (tx) => {
      // Customers are matched by mobile number; latest details from the counter win.
      const { phone, ...customerFields } = customer;
      const update: Record<string, unknown> = Object.fromEntries(Object.entries(customerFields).filter(([, v]) => v !== undefined && v !== null));
      // The area is one address: a new one replaces every level, so an old gaon never stays under a new city.
      const area = ['state', 'district', 'city', 'village'] as const;
      if (area.some((k) => customerFields[k])) for (const k of area) update[k] = customerFields[k] ?? null;
      const savedCustomer = await tx.customer.upsert({
        where: { phone },
        create: customer,
        update,
        select: { id: true },
      });

      const jobNumber = await nextJobNumber(tx, branch);
      const job = await tx.job.create({
        data: {
          ...jobFields,
          // Keep legacy fields as a snapshot of the first item for old reports/print layouts.
          jobType: primary.jobType,
          accessoryName: primary.accessoryName,
          brandId: primary.brandId,
          deviceModelId: primary.deviceModelId,
          manualBrand: primary.manualBrand,
          manualModel: primary.manualModel,
          manualFault: primary.manualFault,
          imei: primary.imei,
          imei2: primary.imei2,
          serialNumber: primary.serialNumber,
          color: primary.color,
          customerComplaint: primary.customerComplaint,
          accessories: primary.accessories,
          accessoriesOther: primary.accessoriesOther,
          conditionNotes: primary.conditionNotes,
          physicalConditionRemark: primary.physicalConditionRemark,
          jobNumber,
          estimatedAmount,
          loanerModelId,
          branchId: branch.id,
          currentBranchId: branch.id,
          customerId: savedCustomer.id,
          createdById: actor.sub,
          inwardById,
          devicePasswordEnc: devicePassword ? encryptSecret(devicePassword) : null,
          ...(engineer && {
            assignedEngineerId: engineer.id,
            assignedAt: new Date(),
            status: skipDiagnosis ? (customerAlreadyApproved ? 'IN_REPAIR' as const : 'AWAITING_APPROVAL' as const) : 'ASSIGNED' as const,
          }),
          ...(skipDiagnosis && {
            diagnosisNotes: 'Estimate entered by CCO at intake',
            diagnosedAt: new Date(),
            quotedAmount: estimatedAmount,
            customerResponse: customerAlreadyApproved ? 'Approved by customer at intake' : null,
            ...(customerAlreadyApproved && {
              approvedAmount: estimatedAmount,
              approvedAt: new Date(),
              approvedById: actor.sub,
            }),
          }),
          faults: { create: primary.faults },
          devices: {
            create: resolvedDevices.devices.map((device, sortOrder) => ({
              sortOrder,
              jobType: device.jobType,
              accessoryName: device.accessoryName,
              brandId: device.brandId,
              deviceModelId: device.deviceModelId,
              manualBrand: device.manualBrand,
              manualModel: device.manualModel,
              manualFault: device.manualFault,
              imei: device.imei,
              imei2: device.imei2,
              serialNumber: device.serialNumber,
              color: device.color,
              customerComplaint: device.customerComplaint,
              accessories: device.accessories,
              accessoriesOther: device.accessoriesOther,
              conditionNotes: device.conditionNotes,
              physicalConditionRemark: device.physicalConditionRemark,
              faults: { create: device.faults },
            })),
          },
          ...(skipDiagnosis && estimatedAmount !== null && {
            estimateLines: { create: [{ description: 'Repair estimate', amount: estimatedAmount, sortOrder: 0 }] },
          }),
          ...(quotedParts.length && { quotedParts: { create: quotedParts } }),
        },
        select: { id: true, jobNumber: true, status: true },
      });
      await recordStatus(tx, { jobId: job.id, from: null, to: job.status, actorId: actor.sub, engineerId: engineer?.id ?? null, remark: 'Job sheet created' });
      if (engineer) await startAssignment(tx, { jobId: job.id, engineerId: engineer.id, byId: actor.sub, endReason: 'REASSIGNED', note: skipDiagnosis ? 'Assigned with CCO estimate' : 'Assigned at intake' });

      await createPhotoRows(tx, job.id, prepared, actor);

      const audit = (action: string, metadata: Prisma.InputJsonValue) =>
        recordAudit({ actorId: actor.sub, action, entityType: 'job', entityId: job.id, branchId: branch.id, metadata, ip: actor.ip }, tx);

      await audit('job.created', {
        jobNumber,
        estimatedAmount,
        ...(quotedParts.length && { quotedParts: quotedParts.map((p) => `${p.code} ×${p.quantity}`) }),
        photos: prepared.reduce<Record<string, number>>((acc, p) => ({ ...acc, [p.kind]: (acc[p.kind] ?? 0) + 1 }), {}),
      });
      if (engineer) await audit('job.assigned', { engineer });
      if (advance) {
        for (const p of splitRows(advance, advance.amount, 'advance')) {
          await tx.payment.create({ data: { jobId: job.id, branchId: branch.id, kind: 'ADVANCE', ...p, receivedById: actor.sub } });
          await audit('payment.received', { kind: 'ADVANCE', mode: p.mode, amount: p.amount });
        }
      }
      return job;
    }),
  );
}

/** The loaner phone must be an active catalogue model (shared or this branch's own) of the chosen brand. */
async function findLoanerModel(branchId: string, brandId: string, modelId: string) {
  const model = await prisma.deviceModel.findFirst({
    where: { id: modelId, brandId, isActive: true, brand: { OR: [{ branchId: null }, { branchId }] } },
    select: { id: true },
  });
  if (!model) throw HttpError.badRequest('Invalid request', { loanerModelId: ['Select the loaner phone model from the list'] });
  return model.id;
}

// ─── Device details ─────────────────────────────────────────────────────────

/** Fill in / correct IMEI and serial after intake (e.g. a dead phone that now powers on). */
export async function updateDevice(id: string, data: JobDeviceUpdateData, actor: Actor) {
  const job = await loadForAccess(id, actor);
  // IMEI is printed on the invoice; it is frozen once the phone is handed back.
  if (CLOSED_STATUSES.includes(job.status)) throw HttpError.conflict('This job is closed — device details can no longer be changed');
  const before = await prisma.job.findUniqueOrThrow({ where: { id }, select: { imei: true, serialNumber: true } });
  return prisma.$transaction(async (tx) => {
    const after = await tx.job.update({ where: { id }, data, select: { imei: true, serialNumber: true } });
    await recordAudit(
      {
        actorId: actor.sub,
        action: 'job.device_updated',
        entityType: 'job',
        entityId: id,
        branchId: job.branchId,
        metadata: { from: before, to: after },
        ip: actor.ip,
      },
      tx,
    );
    return after;
  });
}

/** Set, reschedule or clear a job completion timer without opening the full edit form. */
export async function updateDeadline(id: string, dueAt: string | null, actor: Actor) {
  const job = await loadForAccess(id, actor);
  if (actor.branchId && actor.branchId !== job.branchId) throw HttpError.forbidden('Only the owning branch can change this timer');
  if (CLOSED_STATUSES.includes(job.status)) throw HttpError.conflict('Closed jobs cannot have a completion timer');
  const before = await prisma.job.findUniqueOrThrow({ where: { id }, select: { dueAt: true } });
  const next = dueAt ? new Date(dueAt) : null;
  await prisma.$transaction(async (tx) => {
    await tx.job.update({ where: { id }, data: { dueAt: next } });
    await recordAudit({
      actorId: actor.sub, action: 'job.deadline_updated', entityType: 'job', entityId: id, branchId: job.branchId,
      metadata: { from: before.dueAt?.toISOString() ?? null, to: next?.toISOString() ?? null }, ip: actor.ip,
    }, tx);
  });
  return { dueAt: next?.toISOString() ?? null };
}

// ─── Read ───────────────────────────────────────────────────────────────────

const listSelect = {
  id: true,
  jobNumber: true,
  status: true,
  createdAt: true,
  dueAt: true,
  imei: true,
  jobType: true,
  accessoryName: true,
  manualBrand: true,
  manualModel: true,
  manualFault: true,
  customerType: true,
  customer: { select: { name: true, phone: true, city: true, village: true } },
  brand: { select: { name: true } },
  deviceModel: { select: { name: true } },
  branch: { select: { id: true, code: true, name: true } },
  currentBranch: { select: { id: true, code: true } },
  location: true,
  assignedEngineer: { select: { id: true, name: true, username: true } },
  assignedAt: true,
  quotedAmount: true,
  sparePart: true,
  assignments: { select: { engineer: { select: { name: true } }, endReason: true }, orderBy: { assignedAt: 'asc' } },
  serialNumber: true,
  customerComplaint: true,
  retailer: true,
  estimatedAmount: true,
  repairedAt: true,
  readyAt: true,
  deliveredAt: true,
  deliveryNote: true,
  invoice: { select: { total: true } },
  repeatOf: { select: { jobNumber: true } },
  rwrNote: true,
  cancelReason: true,
  inwardBy: { select: { name: true } },
  transfers: { where: { status: 'PENDING' }, select: { id: true } },
  payments: { select: { kind: true, amount: true } },
  faults: { select: { fault: { select: { name: true } } } },
  devices: {
    select: {
      jobType: true,
      accessoryName: true,
      manualBrand: true,
      manualModel: true,
      brand: { select: { name: true } },
      deviceModel: { select: { name: true } },
      faults: { select: { fault: { select: { name: true } } } },
      manualFault: true,
    },
    orderBy: { sortOrder: 'asc' },
  },
} satisfies Prisma.JobSelect;

export async function list(query: JobListQuery, actor: Actor) {
  const s = query.search;
  const and: Prisma.JobWhereInput[] = [jobScope(actor)];
  if (query.status?.length) and.push({ status: { in: query.status } });
  if (query.views?.length) {
    const open: Prisma.JobWhereInput = { status: { notIn: ['DELIVERED', 'CANCELLED'] } };
    const any: Prisma.JobWhereInput[] = [];
    for (const v of query.views) {
      if (v === 'pending') any.push(open);
      if (v === 'engineers') any.push({ status: { in: ['ASSIGNED', 'IN_REPAIR', 'REPAIRED', 'TESTING'] } });
      if (v === 'ready') any.push({ status: { in: ['READY_FOR_DELIVERY', 'RWR'] } });
      if (v === 'out') any.push({ status: 'DELIVERED' });
      if (v === 'balance') any.push({ id: { in: await jobIdsWithBalanceDue() } });
      if (v === 'over15') any.push({ AND: [open, { createdAt: { lte: new Date(Date.now() - 15 * 86_400_000) } }] });
    }
    and.push({ OR: any });
  }
  if (query.statuses) and.push({ status: { in: query.statuses } });
  const branchIds = query.branchId ?? [];
  if (branchIds.length) and.push({ OR: [{ branchId: { in: branchIds } }, { currentBranchId: { in: branchIds } }] });
  if (query.engineerId?.length) {
    const ids = query.engineerId.filter((e) => e !== 'none');
    and.push({ OR: [...(ids.length ? [{ assignedEngineerId: { in: ids } }] : []), ...(query.engineerId.includes('none') ? [{ assignedEngineerId: null }] : [])] });
  }
  // "here"/"owned" use the caller's branch, or the one branch a Super Admin is looking at (franchise view).
  const viewBranch = actor.branchId ?? (branchIds.length === 1 ? branchIds[0] : undefined);
  if (query.here && viewBranch) and.push({ currentBranchId: viewBranch, location: 'AT_BRANCH' });
  if (query.owned && viewBranch) and.push({ branchId: viewBranch });
  if (query.current && viewBranch) and.push({ currentBranchId: viewBranch });
  if (query.open) and.push({ status: { notIn: ['DELIVERED', 'CANCELLED'] } });
  if (query.minAgeDays !== undefined) and.push({ createdAt: { lte: new Date(Date.now() - query.minAgeDays * 86_400_000) } });
  if (query.from || query.to) {
    const r = businessRange(query.from ?? '2000-01-01', query.to ?? businessToday());
    // "Out" lists are by delivery date (matches the dashboard's Total Out); everything else by intake date.
    and.push(query.delivered ? { deliveredAt: r } : { createdAt: r });
  }
  if (query.product) {
    and.push({
      OR: [
        { brand: { name: contains(query.product) } },
        { deviceModel: { name: contains(query.product) } },
        { manualBrand: contains(query.product) },
        { manualModel: contains(query.product) },
        { accessoryName: contains(query.product) },
        { devices: { some: { OR: [
          { brand: { name: contains(query.product) } },
          { deviceModel: { name: contains(query.product) } },
          { manualBrand: contains(query.product) },
          { manualModel: contains(query.product) },
          { accessoryName: contains(query.product) },
        ] } } },
      ],
    });
  }
  if (query.delivered) and.push({ status: 'DELIVERED' });
  if (query.today) and.push({ updatedAt: businessRange(businessToday(), businessToday()) });
  if (query.completed) and.push({ status: { in: ['READY_FOR_DELIVERY', 'DELIVERED'] } });
  if (query.balanceDue) and.push({ id: { in: await jobIdsWithBalanceDue() } });
  if (query.repeat) and.push({ repeatOfJobId: { not: null } });
  if (s) {
    for (const term of s.split(/\s+/).filter(Boolean)) and.push({
      OR: [
        { jobNumber: contains(term) },
        { customer: { city: contains(term) } },
        { customer: { village: contains(term) } },
        { imei: { startsWith: term } },
        { imei2: { startsWith: term } },
        { accessoryName: contains(term) },
        { serialNumber: contains(term) },
        { customer: { phone: { startsWith: term } } },
        { customer: { name: contains(term) } },
        { retailer: contains(term) },
        { customerComplaint: contains(term) },
        { brand: { name: contains(term) } },
        { deviceModel: { name: contains(term) } },
        { manualBrand: contains(term) },
        { manualModel: contains(term) },
        { manualFault: contains(term) },
        { faults: { some: { fault: { name: contains(term) } } } },
        { devices: { some: { OR: [
          { imei: { startsWith: term } },
          { imei2: { startsWith: term } },
          { serialNumber: contains(term) },
          { customerComplaint: contains(term) },
          { manualBrand: contains(term) },
          { manualModel: contains(term) },
          { manualFault: contains(term) },
          { accessoryName: contains(term) },
          { faults: { some: { fault: { name: contains(term) } } } },
        ] } } },
      ],
    });
  }
  const where: Prisma.JobWhereInput = { AND: and };
  const findRows = prisma.job.findMany({
    where,
    select: listSelect,
    // id breaks createdAt ties so LIMIT/OFFSET batches never repeat or skip a row.
    orderBy: [{ createdAt: query.sort === 'oldest' ? 'asc' : 'desc' }, { id: query.sort === 'oldest' ? 'asc' : 'desc' }],
    ...pageArgs(query),
  });
  // Infinite scroll asks for the total once; later batches are a plain LIMIT/OFFSET with no COUNT(*).
  const [rows, total] = query.withTotal === false
    ? [await findRows, -1]
    : await prisma.$transaction([findRows, prisma.job.count({ where })]);
  const items: JobListItemDto[] = rows.map((j) => ({
    id: j.id,
    jobNumber: publicJobNumber(j.jobNumber),
    status: j.status,
    pendingWith: JOB_PENDING_WITH[j.status],
    createdAt: j.createdAt.toISOString(),
    dueAt: j.dueAt?.toISOString() ?? null,
    customer: { name: j.customer.name, phone: j.customer.phone },
    device: (j.devices.length ? j.devices : [{
      jobType: j.jobType, accessoryName: j.accessoryName, manualBrand: j.manualBrand, manualModel: j.manualModel,
      brand: j.brand, deviceModel: j.deviceModel,
    }]).map((device) => device.jobType === 'ACCESSORY'
      ? (device.accessoryName ?? 'Accessory')
      : (device.manualBrand || device.manualModel
          ? `${device.manualBrand ?? ''} ${device.manualModel ?? ''}`.trim()
          : `${device.brand?.name ?? ''} ${device.deviceModel?.name ?? ''}`.trim()) || 'Mobile').join(' + '),
    imei: j.imei,
    faults: j.devices.length
      ? j.devices.flatMap((device) => [...device.faults.map((f) => f.fault.name), ...(device.manualFault ? [device.manualFault] : [])])
      : [...j.faults.map((f) => f.fault.name), ...(j.manualFault ? [j.manualFault] : [])],
    branch: j.branch,
    assignedEngineer: j.assignedEngineer,
    assignedAt: j.assignedAt?.toISOString() ?? null,
    quotedAmount: j.quotedAmount?.toNumber() ?? null,
    sparePart: j.sparePart,
    hasPendingTransfer: j.transfers.length > 0,
    currentBranch: j.currentBranch,
    location: j.location,
    assignmentChain: [
      ...j.assignments.map((a) => a.engineer.name),
      ...(j.assignments.at(-1)?.endReason === 'UNASSIGNED' ? ['Admin'] : j.assignments.at(-1)?.endReason === 'SENT_TO_L4' ? ['L4'] : []),
    ].join(' → '),
    paid: jobMoney(j).paidAmount,
    totalAmount: jobMoney(j).totalAmount,
    balance: jobMoney(j).balance,
    city: j.customer.city,
    village: j.customer.village,
    serialNumber: j.serialNumber,
    remark: j.customerComplaint,
    retailer: j.retailer,
    customerType: j.customerType,
    deviceCount: Math.max(1, j.devices.length),
    inwardBy: j.inwardBy?.name ?? null,
    repairedAt: j.repairedAt?.toISOString() ?? null,
    readyAt: j.readyAt?.toISOString() ?? null,
    deliveredAt: j.deliveredAt?.toISOString() ?? null,
    deliveryNote: j.deliveryNote,
    hasInvoice: !!j.invoice,
    repeatOf: j.repeatOf ? publicJobNumber(j.repeatOf.jobNumber) : null,
    approvalReason: j.status === 'RWR_PENDING' ? j.rwrNote : j.status === 'CANCEL_PENDING' ? j.cancelReason : null,
  }));
  return toPage(items, total, query);
}

const detailSelect = {
  id: true,
  jobNumber: true,
  status: true,
  createdAt: true,
  dueAt: true,
  imei: true,
  imei2: true,
  jobType: true,
  accessoryName: true,
  manualBrand: true,
  manualModel: true,
  manualFault: true,
  customerType: true,
  serialNumber: true,
  color: true,
  customerComplaint: true,
  accessories: true,
  accessoriesOther: true,
  conditionNotes: true,
  physicalConditionRemark: true,
  branch: { select: { id: true, code: true, name: true, address: true, phone: true } },
  customer: { select: { id: true, name: true, phone: true, state: true, district: true, city: true, village: true, altPhone: true, email: true, address: true } },
  brand: { select: { id: true, name: true } },
  deviceModel: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  assignedEngineer: { select: { id: true, name: true } },
  assignedAt: true,
  diagnosisNotes: true,
  diagnosisFindings: { select: { diagnosisFindingId: true, labelSnapshot: true } },
  diagnosedAt: true,
  quotedAmount: true,
  approvedAmount: true,
  approvedAt: true,
  approvedBy: { select: { id: true, name: true } },
  customerResponse: true,
  deadRiskRequested: true,
  deadRiskNote: true,
  deadRiskApprovedAt: true,
  deadRiskApprovedBy: { select: { id: true, name: true } },
  repairedAt: true,
  readyAt: true,
  currentBranch: { select: { id: true, code: true, name: true, type: true } },
  location: true,
  retailer: true,
  phoneDamaged: true,
  warranty: true,
  devicePasswordEnc: true,
  repairRemark: true,
  testingRemark: true,
  testingAt: true,
  cancelledAt: true,
  cancelReason: true,
  cancelRequestedAt: true,
  cancelRequestedBy: { select: { name: true } },
  cancelRefundMode: true,
  cancelRefundSplit: true,
  inwardBy: { select: { id: true, name: true } },
  statusHistory: {
    select: {
      id: true,
      fromStatus: true,
      toStatus: true,
      remark: true,
      changedAt: true,
      engineer: { select: { name: true } },
      changedBy: { select: { name: true } },
    },
    orderBy: { id: 'asc' },
  },
  assignments: {
    select: {
      id: true,
      assignedAt: true,
      endedAt: true,
      endReason: true,
      note: true,
      engineer: { select: { id: true, name: true } },
      assignedBy: { select: { name: true } },
    },
    orderBy: { assignedAt: 'asc' },
  },
  movements: {
    select: {
      id: true,
      direction: true,
      reason: true,
      sentAt: true,
      receivedAt: true,
      receiveNote: true,
      fromBranch: { select: { id: true, code: true, name: true } },
      toBranch: { select: { id: true, code: true, name: true } },
      sentBy: { select: { name: true } },
      receivedBy: { select: { name: true } },
    },
    orderBy: { sentAt: 'asc' },
  },
  deliveredAt: true,
  deliveredTo: true,
  deliveryNote: true,
  deliveredBy: { select: { id: true, name: true } },
  invoice: { select: { id: true, invoiceNumber: true, total: true } },
  sparePart: true,
  spareRequestedAt: true,
  spareAvailableAt: true,
  spareAvailableNote: true,
  rwrReason: true,
  rwrNote: true,
  rwrAt: true,
  warrantyPeriod: true,
  warrantyTerms: true,
  transfers: {
    where: { status: 'PENDING' },
    select: {
      id: true,
      reason: true,
      createdAt: true,
      fromEngineer: { select: { id: true, name: true } },
      toEngineer: { select: { id: true, name: true } },
    },
    take: 1,
  },
  parts: { select: jobPartSelect, orderBy: { requestedAt: 'asc' } },
  estimateLines: {
    select: {
      id: true,
      description: true,
      priceLabel: true,
      warranty: true,
      amount: true,
      fault: { select: { id: true, name: true } },
      part: { select: { id: true, code: true, name: true } },
    },
    orderBy: { sortOrder: 'asc' },
  },
  quotedParts: { select: quotedPartSelect, orderBy: { sortOrder: 'asc' } },
  loanerReturnedAt: true,
  loanerModel: { select: { name: true, brand: { select: { name: true } } } },
  repeatOf: { select: { id: true, jobNumber: true } },
  repeats: { select: { id: true, jobNumber: true, status: true }, orderBy: { createdAt: 'asc' } },
  estimateOptions: {
    select: {
      id: true,
      title: true,
      description: true,
      amount: true,
      isApproved: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  },
  estimatedAmount: true,
  faults: {
    select: { priceLabel: true, price: true, fault: { select: { id: true, name: true } } },
    orderBy: { fault: { name: 'asc' } },
  },
  payments: {
    select: { id: true, kind: true, mode: true, amount: true, reference: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  },
  photos: { select: { id: true, kind: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
  devices: {
    select: {
      id: true,
      jobType: true,
      accessoryName: true,
      brand: { select: { id: true, name: true } },
      deviceModel: { select: { id: true, name: true } },
      manualBrand: true,
      manualModel: true,
      manualFault: true,
      imei: true,
      imei2: true,
      serialNumber: true,
      color: true,
      customerComplaint: true,
      accessories: true,
      accessoriesOther: true,
      conditionNotes: true,
      physicalConditionRemark: true,
      faults: {
        select: { priceLabel: true, price: true, fault: { select: { id: true, name: true } } },
        orderBy: { fault: { name: 'asc' } },
      },
    },
    orderBy: { sortOrder: 'asc' },
  },
} satisfies Prisma.JobSelect;

/** Loads a job's branch and enforces branch isolation. */
export async function loadForAccess(id: string, actor: Actor) {
  const job = await prisma.job.findUnique({
    where: { id },
    select: { id: true, branchId: true, currentBranchId: true, location: true, status: true, assignedEngineerId: true, readyAt: true, deliveredAt: true, dueAt: true },
  });
  if (!job) throw HttpError.notFound('Job not found');
  if (!canSeeBranch(actor, job)) throw HttpError.forbidden();
  if (isEngineer(actor) && job.assignedEngineerId !== actor.sub) {
    // The receiving engineer may look at a job offered to them before accepting.
    const offered = await prisma.jobTransfer.count({ where: { jobId: id, toEngineerId: actor.sub, status: 'PENDING' } });
    if (!offered) throw HttpError.forbidden('This job is not assigned to you');
  }
  if (isEngineer(actor) && job.assignedEngineerId === actor.sub && !ENGINEER_VISIBLE_STATUSES.includes(job.status)) {
    const completedAt = job.deliveredAt ?? job.readyAt;
    if (!completedAt || completedAt.getTime() < Date.now() - 2 * 86_400_000) {
      throw HttpError.forbidden('Completed jobs remain available to engineers for two days');
    }
  }
  return job;
}

export async function get(id: string, actor: Actor): Promise<JobDto> {
  await loadForAccess(id, actor);
  const j = await prisma.job.findUniqueOrThrow({ where: { id }, select: detailSelect });
  const {
    deviceModel,
    faults,
    photos,
    payments,
    createdAt,
    dueAt,
    assignedAt,
    estimatedAmount,
    devices,
    diagnosisFindings,
    diagnosedAt,
    quotedAmount,
    approvedAmount,
    approvedAt,
    deadRiskApprovedAt,
    repairedAt,
    readyAt,
    estimateLines,
    estimateOptions,
    spareRequestedAt,
    spareAvailableAt,
    rwrAt,
    transfers,
    parts,
    deliveredAt,
    invoice,
    movements,
    devicePasswordEnc,
    repeatOf,
    repeats,
    testingAt,
    cancelledAt,
    statusHistory,
    assignments,
    loanerModel,
    loanerReturnedAt,
    cancelRequestedAt,
    cancelRequestedBy,
    cancelRefundMode,
    cancelRefundSplit,
    quotedParts,
    ...rest
  } = j;
  // Unlock code: counter staff of the job's branches, or the engineer working on it — never an offered-only engineer.
  const mayReadPassword = [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO].some((role) => role === actor.role)
    || (isEngineer(actor) && j.assignedEngineer?.id === actor.sub);
  const money = jobMoney({ status: j.status, invoice, quotedAmount, estimatedAmount, payments });
  const pending = transfers[0];
  const iso = (d: Date | null) => d?.toISOString() ?? null;
  const mayReadIdentityPhotos = [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO].some((role) => role === actor.role);
  const visiblePhotos = mayReadIdentityPhotos ? photos : photos.filter((p) => ENGINEER_VISIBLE_PHOTO_KINDS.includes(p.kind));
  const mappedDevices = devices.map((device) => ({
    ...device,
    model: device.deviceModel,
    deviceModel: undefined,
    faults: device.faults.map((fault) => ({ ...fault.fault, priceLabel: fault.priceLabel, price: fault.price?.toNumber() ?? null })),
  }));
  const detailDevices = mappedDevices.length ? mappedDevices : [{
    id: j.id,
    jobType: j.jobType,
    accessoryName: j.accessoryName,
    brand: j.brand,
    model: deviceModel,
    manualBrand: j.manualBrand,
    manualModel: j.manualModel,
    manualFault: j.manualFault,
    imei: j.imei,
    imei2: j.imei2,
    serialNumber: j.serialNumber,
    color: j.color,
    customerComplaint: j.customerComplaint,
    accessories: j.accessories,
    accessoriesOther: j.accessoriesOther,
    conditionNotes: j.conditionNotes,
    physicalConditionRemark: j.physicalConditionRemark,
    faults: faults.map((fault) => ({ ...fault.fault, priceLabel: fault.priceLabel, price: fault.price?.toNumber() ?? null })),
  }];
  return {
    ...rest,
    jobNumber: publicJobNumber(rest.jobNumber),
    createdAt: createdAt.toISOString(),
    dueAt: iso(dueAt),
    assignedAt: iso(assignedAt),
    diagnosedAt: iso(diagnosedAt),
    approvedAt: iso(approvedAt),
    deadRiskApprovedAt: iso(deadRiskApprovedAt),
    repairedAt: iso(repairedAt),
    readyAt: iso(readyAt),
    spareRequestedAt: iso(spareRequestedAt),
    spareAvailableAt: iso(spareAvailableAt),
    rwrAt: iso(rwrAt),
    deliveredAt: iso(deliveredAt),
    testingAt: iso(testingAt),
    cancelledAt: iso(cancelledAt),
    devicePassword: mayReadPassword ? decryptSecret(devicePasswordEnc) : null,
    ...money,
    statusHistory: isEngineer(actor) ? [] : statusHistory.map((h) => ({
      id: String(h.id),
      from: h.fromStatus,
      to: h.toStatus,
      engineer: h.engineer?.name ?? null,
      by: h.changedBy?.name ?? null,
      remark: h.remark,
      at: h.changedAt.toISOString(),
    })),
    assignments: isEngineer(actor) ? [] : assignments.map((a) => ({
      id: a.id,
      engineer: a.engineer,
      assignedBy: a.assignedBy?.name ?? null,
      assignedAt: a.assignedAt.toISOString(),
      endedAt: iso(a.endedAt),
      endReason: a.endReason,
      note: a.note,
    })),
    movements: movements.map((m) => ({
      id: m.id,
      direction: m.direction,
      from: m.fromBranch,
      to: m.toBranch,
      reason: m.reason,
      sentBy: m.sentBy.name,
      sentAt: m.sentAt.toISOString(),
      receivedBy: m.receivedBy?.name ?? null,
      receivedAt: iso(m.receivedAt),
      receiveNote: m.receiveNote,
    })),
    invoice: invoice && { ...invoice, total: invoice.total.toNumber() },
    cancelRequest: j.status === 'CANCEL_PENDING' && cancelRequestedAt
      ? { at: cancelRequestedAt.toISOString(), by: cancelRequestedBy?.name ?? null, refundMode: cancelRefundMode, refundSplit: cancelRefundSplit as PaymentRow[] | null }
      : null,
    loaner: loanerModel && { brand: loanerModel.brand.name, model: loanerModel.name, returnedAt: iso(loanerReturnedAt) },
    repeatOf: repeatOf && { id: repeatOf.id, jobNumber: publicJobNumber(repeatOf.jobNumber) },
    repeats: repeats.map((r) => ({ ...r, jobNumber: publicJobNumber(r.jobNumber) })),
    pendingTransfer: pending
      ? { id: pending.id, from: pending.fromEngineer, to: pending.toEngineer, reason: pending.reason, createdAt: pending.createdAt.toISOString() }
      : null,
    model: deviceModel,
    devices: detailDevices,
    diagnosisFindings: diagnosisFindings.map((finding) => ({ id: finding.diagnosisFindingId, label: finding.labelSnapshot })),
    estimatedAmount: estimatedAmount?.toNumber() ?? null,
    quotedAmount: quotedAmount?.toNumber() ?? null,
    approvedAmount: approvedAmount?.toNumber() ?? null,
    estimateLines: estimateLines.map((l) => ({ ...l, amount: l.amount.toNumber() })),
    estimateOptions: estimateOptions.map((o) => ({
      id: o.id,
      title: o.title,
      description: o.description,
      amount: o.amount.toNumber(),
      isApproved: o.isApproved,
      createdAt: o.createdAt.toISOString(),
    })),
    parts: parts.map(toJobPartDto),
    quotedParts: await toQuotedPartDtos(quotedParts, j.currentBranch.id),
    faults: faults.map((f) => ({ ...f.fault, priceLabel: f.priceLabel, price: f.price?.toNumber() ?? null })),
    payments: payments.map((p) => ({ ...p, amount: p.amount.toNumber(), createdAt: p.createdAt.toISOString() })),
    photos: visiblePhotos.map((p) => ({ ...p, createdAt: p.createdAt.toISOString() })),
  };
}

export async function history(id: string, actor: Actor): Promise<JobHistoryEntryDto[]> {
  if (isEngineer(actor)) throw HttpError.forbidden('Job history is not available to engineers');
  await loadForAccess(id, actor);
  const rows = await prisma.auditLog.findMany({
    where: { entityType: 'job', entityId: id },
    select: { id: true, action: true, createdAt: true, metadata: true, actor: { select: { id: true, name: true } } },
    orderBy: { id: 'asc' },
  });
  return rows.map((r) => ({ ...r, id: String(r.id), createdAt: r.createdAt.toISOString() }));
}

// ─── Photos ─────────────────────────────────────────────────────────────────

export async function addPhotos(jobId: string, kind: PhotoKind, files: Express.Multer.File[], actor: Actor) {
  const job = await loadForAccess(jobId, actor);
  if (!files.length) throw HttpError.badRequest('No photos uploaded');
  if (actor.role === ROLES.ENGINEER && !ENGINEER_VISIBLE_PHOTO_KINDS.includes(kind)) {
    throw HttpError.forbidden('Engineers can add phone and physical condition photos only');
  }
  const prepared = preparePhotos({ [kind]: files });

  return withStoredPhotos(prepared, () =>
    prisma.$transaction(async (tx) => {
      const created = await createPhotoRows(tx, jobId, prepared, actor);
      await recordAudit(
        {
          actorId: actor.sub,
          action: 'job.photos_added',
          entityType: 'job',
          entityId: jobId,
          branchId: job.branchId,
          metadata: { kind, count: created.length },
          ip: actor.ip,
        },
        tx,
      );
      return created;
    }),
  );
}

export async function getPhoto(jobId: string, photoId: string, actor: Actor) {
  await loadForAccess(jobId, actor);
  const photo = await prisma.jobPhoto.findFirst({
    where: { id: photoId, jobId },
    select: { storageKey: true, mimeType: true, kind: true },
  });
  if (!photo || (isEngineer(actor) && !ENGINEER_VISIBLE_PHOTO_KINDS.includes(photo.kind))) {
    throw HttpError.notFound('Photo not found');
  }
  return { stream: await storage.get(photo.storageKey), mimeType: photo.mimeType };
}

// ─── Engineer assignment ────────────────────────────────────────────────────

/** Active engineers of a branch with their open workload, least busy first. */
export async function engineers(actor: Actor, requestedBranchId?: string): Promise<EngineerWorkloadDto[]> {
  const branchId = resolveBranchId(actor, requestedBranchId);
  const rows = await prisma.user.findMany({
    where: { branchId, role: ROLES.ENGINEER, isActive: true },
    select: {
      id: true,
      name: true,
      phone: true,
      _count: { select: { jobsAssigned: { where: { status: { in: [...ENGINEER_OPEN_STATUSES] } } } } },
    },
    orderBy: { name: 'asc' },
  });
  return rows
    .map((r) => ({ id: r.id, name: r.name, phone: r.phone, openJobs: r._count.jobsAssigned }))
    .sort((a, b) => a.openJobs - b.openJobs);
}

export async function assign(jobId: string, engineerId: string, actor: Actor) {
  const job = await loadForAccess(jobId, actor);
  const isManager = actor.role === ROLES.SUPER_ADMIN || actor.role === ROLES.BRANCH_MANAGER;
  // Counter staff assign before work starts; Admin / Branch Manager may also move a job that is already in progress.
  const allowed = isManager ? ADMIN_REASSIGNABLE_STATUSES : ASSIGNABLE_STATUSES;
  if (!allowed.includes(job.status)) throw HttpError.conflict('The engineer can no longer be changed at this stage');
  if (job.assignedEngineerId === engineerId) throw HttpError.badRequest('Job is already assigned to this engineer');
  if (job.location !== 'AT_BRANCH') throw HttpError.conflict('The phone is in transit — receive it before assigning an engineer');
  if (actor.branchId && actor.branchId !== job.currentBranchId) {
    throw HttpError.forbidden('Only the branch that has the phone can assign its engineer');
  }

  const engineer = await findBranchEngineer(job.currentBranchId, engineerId);
  const newStatus: JobStatus = job.status === 'RECEIVED' ? 'ASSIGNED' : job.status;

  return prisma.$transaction(async (tx) => {
    // Guard against a concurrent assignment/status change since we read the job.
    const { count } = await tx.job.updateMany({
      where: { id: jobId, status: job.status, assignedEngineerId: job.assignedEngineerId },
      data: { assignedEngineerId: engineer.id, assignedAt: new Date(), status: newStatus },
    });
    if (count === 0) throw HttpError.conflict('This job was just updated by someone else. Refresh and try again.');
    await tx.jobTransfer.updateMany({ where: { jobId, status: 'PENDING' }, data: { status: 'CANCELLED', respondedAt: new Date() } });

    const previous = job.assignedEngineerId
      ? await tx.user.findUnique({ where: { id: job.assignedEngineerId }, select: { id: true, name: true } })
      : null;
    await startAssignment(tx, { jobId, engineerId: engineer.id, byId: actor.sub, endReason: 'REASSIGNED', note: previous ? `Reassigned from ${previous.name}` : null });
    await recordStatus(tx, { jobId, from: job.status, to: newStatus, actorId: actor.sub, engineerId: engineer.id, remark: `Assigned to ${engineer.name}` });
    await recordAudit(
      {
        actorId: actor.sub,
        action: previous ? 'job.reassigned' : 'job.assigned',
        entityType: 'job',
        entityId: jobId,
        branchId: job.branchId,
        metadata: { engineer, ...(previous && { previousEngineer: previous }) },
        ip: actor.ip,
      },
      tx,
    );
    return { assignedEngineer: engineer };
  });
}

/** Take the job back from its engineer (before diagnosis) — it returns to the "awaiting assignment" queue. */
export async function unassign(jobId: string, note: string | null | undefined, actor: Actor) {
  const job = await loadForAccess(jobId, actor);
  if (actor.branchId && actor.branchId !== job.currentBranchId) throw HttpError.forbidden();
  if (job.status !== 'ASSIGNED' || !job.assignedEngineerId) {
    throw HttpError.conflict('Only a job not yet diagnosed can be taken back; otherwise reassign it to another engineer');
  }
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.job.updateMany({
      where: { id: jobId, status: 'ASSIGNED', assignedEngineerId: job.assignedEngineerId },
      data: { status: 'RECEIVED', assignedEngineerId: null, assignedAt: null },
    });
    if (!count) throw HttpError.conflict('This job was just updated by someone else. Refresh and try again.');
    await tx.jobTransfer.updateMany({ where: { jobId, status: 'PENDING' }, data: { status: 'CANCELLED', respondedAt: new Date() } });
    await endAssignment(tx, jobId, 'UNASSIGNED');
    await recordStatus(tx, { jobId, from: 'ASSIGNED', to: 'RECEIVED', actorId: actor.sub, engineerId: null, remark: note ?? 'Taken back from engineer' });
    await recordAudit({ actorId: actor.sub, action: 'job.unassigned', entityType: 'job', entityId: jobId, branchId: job.branchId, metadata: { note: note ?? null }, ip: actor.ip }, tx);
  });
}

/** "Brand Model" of a loaner phone the customer has not returned yet, else null. */
async function loanerOutstanding(jobId: string) {
  const j = await prisma.job.findUniqueOrThrow({
    where: { id: jobId },
    select: { loanerReturnedAt: true, loanerModel: { select: { name: true, brand: { select: { name: true } } } } },
  });
  return j.loanerModel && !j.loanerReturnedAt ? `${j.loanerModel.brand.name} ${j.loanerModel.name}` : null;
}

// ─── Cancel / delete ────────────────────────────────────────────────────────

const isCounterRole = (actor: Actor) => actor.role === ROLES.SUPER_ADMIN || actor.role === ROLES.BRANCH_MANAGER || actor.role === ROLES.CCO;

/**
 * Cancel a job that has not been repaired; any advance must be refunded. A CCO's cancellation waits for the
 * Branch Manager's approval; a Branch Manager's (or Super Admin's) own cancellation closes the job at once.
 */
export async function cancel(jobId: string, data: JobCancelData, actor: Actor) {
  const job = await loadForAccess(jobId, actor);
  if (!isCounterRole(actor) || (actor.branchId && actor.branchId !== job.branchId)) throw HttpError.forbidden('Only the branch that took in the phone can cancel it');
  if (!CANCELLABLE_STATUSES.includes(job.status)) {
    throw HttpError.conflict(job.status === 'CANCEL_PENDING' ? 'This cancellation is already waiting for the Branch Manager' : 'This job can no longer be cancelled — deliver it or return it without repair');
  }
  if (job.location !== 'AT_BRANCH' || job.currentBranchId !== job.branchId) throw HttpError.conflict('The phone is not at the branch');
  const paid = await netPaidFor(jobId);
  if (paid > 0 && !data.refundMode) throw HttpError.badRequest('Invalid request', { refundMode: [`Refund ₹${paid.toFixed(2)} advance — choose how`] });
  const refunds = paid > 0 ? splitRows({ mode: data.refundMode!, split: data.refundSplit }, paid, 'refundMode') : [];
  // Cancelling closes the job, so a loaner phone must be back first.
  const loanerOut = await loanerOutstanding(jobId);
  if (loanerOut && !data.loanerReturned) {
    throw HttpError.badRequest('Invalid request', { loanerReturned: [`Receive the loaner phone (${loanerOut}) back before cancelling this job`] });
  }
  // The loaner is physically back as soon as the counter confirms it, even if the manager later rejects.
  const loanerData = loanerOut ? { loanerReturnedAt: new Date(), loanerReturnedById: actor.sub } : {};
  const loanerMeta: Record<string, string> = loanerOut ? { loanerReturned: loanerOut } : {};

  if (actor.role === ROLES.CCO) {
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.job.updateMany({
        where: { id: jobId, status: job.status },
        data: {
          status: 'CANCEL_PENDING', statusBeforeCancel: job.status, cancelReason: data.reason,
          cancelRequestedAt: new Date(), cancelRequestedById: actor.sub, cancelRefundMode: data.refundMode ?? null,
          ...(refunds.length > 1 && { cancelRefundSplit: refunds }),
          ...loanerData,
        },
      });
      if (!count) throw HttpError.conflict('This job was just updated by someone else. Refresh and try again.');
      await tx.jobTransfer.updateMany({ where: { jobId, status: 'PENDING' }, data: { status: 'CANCELLED', respondedAt: new Date() } });
      await recordStatus(tx, { jobId, from: job.status, to: 'CANCEL_PENDING', actorId: actor.sub, remark: `Cancellation requested: ${data.reason}` });
      await recordAudit(
        { actorId: actor.sub, action: 'job.cancel_requested', entityType: 'job', entityId: jobId, branchId: job.branchId, metadata: { reason: data.reason, ...loanerMeta }, ip: actor.ip },
        tx,
      );
    });
    return;
  }

  await prisma.$transaction((tx) =>
    closeAsCancelled(tx, { job, actor, paid, reason: data.reason, refunds, extra: loanerData, meta: loanerMeta }),
  );
}

async function netPaidFor(jobId: string) {
  const payments = await prisma.payment.findMany({ where: { jobId }, select: { kind: true, amount: true } });
  return roundMoney(payments.reduce((s, p) => s + (p.kind === 'REFUND' ? -1 : 1) * p.amount.toNumber(), 0));
}

/** Close the job as cancelled: refund the advance and withdraw anything still open on it. */
async function closeAsCancelled(
  tx: Prisma.TransactionClient,
  { job, actor, paid, reason, refunds, extra = {}, meta = {} }: {
    job: { id: string; branchId: string; status: JobStatus };
    actor: Actor;
    paid: number;
    reason: string;
    /** Adds up to `paid`. */
    refunds: PaymentRow[];
    extra?: Prisma.JobUncheckedUpdateManyInput;
    meta?: Record<string, string>;
  },
) {
  const jobId = job.id;
  const { count } = await tx.job.updateMany({
    where: { id: jobId, status: job.status },
    data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason, statusBeforeHold: null, statusBeforeCancel: null, dueAt: null, ...extra },
  });
  if (!count) throw HttpError.conflict('This job was just updated by someone else. Refresh and try again.');
  if (paid > 0) {
    await tx.payment.createMany({ data: refunds.map((r) => ({ jobId, branchId: job.branchId, kind: 'REFUND' as const, mode: r.mode, amount: r.amount, reference: r.reference ?? 'Job cancelled', receivedById: actor.sub })) });
  }
  await tx.jobTransfer.updateMany({ where: { jobId, status: 'PENDING' }, data: { status: 'CANCELLED', respondedAt: new Date() } });
  await tx.jobPart.updateMany({
    where: { jobId, status: { in: ['REQUESTED', 'NOT_AVAILABLE'] } },
    data: { status: 'CANCELLED', handledById: actor.sub, handledAt: new Date(), note: 'Job cancelled' },
  });
  await endAssignment(tx, jobId, 'CLOSED');
  await recordStatus(tx, { jobId, from: job.status, to: 'CANCELLED', actorId: actor.sub, remark: reason });
  await recordAudit(
    { actorId: actor.sub, action: 'job.cancelled', entityType: 'job', entityId: jobId, branchId: job.branchId, metadata: { reason, refund: paid, ...meta }, ip: actor.ip },
    tx,
  );
}

/** The owning branch's manager (or Super Admin) decides a CCO's cancellation request. */
async function loadCancelRequest(jobId: string, actor: Actor) {
  const access = await loadForAccess(jobId, actor);
  const isManager = actor.role === ROLES.SUPER_ADMIN || (actor.role === ROLES.BRANCH_MANAGER && actor.branchId === access.branchId);
  if (!isManager) throw HttpError.forbidden('Only this job\'s Branch Manager can decide the cancellation');
  if (access.status !== 'CANCEL_PENDING') throw HttpError.conflict('No cancellation is waiting for approval on this job');
  const request = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, select: { cancelReason: true, cancelRefundMode: true, cancelRefundSplit: true, statusBeforeCancel: true } });
  return { access, request };
}

export async function approveCancel(jobId: string, actor: Actor) {
  const { access, request } = await loadCancelRequest(jobId, actor);
  const paid = await netPaidFor(jobId);
  if (paid > 0 && !request.cancelRefundMode) throw HttpError.conflict('An advance was added after this request — reject it and cancel again');
  const split = request.cancelRefundSplit as PaymentRow[] | null;
  if (split && roundMoney(split.reduce((s, r) => s + r.amount, 0)) !== paid) throw HttpError.conflict('The advance changed after this request — reject it and cancel again');
  const refunds = paid > 0 ? splitRows({ mode: request.cancelRefundMode!, split }, paid, 'refundMode') : [];
  await prisma.$transaction((tx) =>
    closeAsCancelled(tx, { job: access, actor, paid, reason: request.cancelReason ?? 'Cancelled', refunds }),
  );
}

export async function rejectCancel(jobId: string, remark: string | null | undefined, actor: Actor) {
  const { access, request } = await loadCancelRequest(jobId, actor);
  const resume = request.statusBeforeCancel ?? 'ASSIGNED';
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.job.updateMany({
      where: { id: jobId, status: 'CANCEL_PENDING' },
      data: { status: resume, statusBeforeCancel: null, cancelReason: null, cancelRequestedAt: null, cancelRequestedById: null, cancelRefundMode: null, cancelRefundSplit: Prisma.DbNull },
    });
    if (!count) throw HttpError.conflict('This job was just updated by someone else. Refresh and try again.');
    await recordStatus(tx, { jobId, from: 'CANCEL_PENDING', to: resume, actorId: actor.sub, remark: `Cancellation rejected${remark ? `: ${remark}` : ''}` });
    await recordAudit(
      { actorId: actor.sub, action: 'job.cancel_rejected', entityType: 'job', entityId: jobId, branchId: access.branchId, metadata: { remark: remark ?? null }, ip: actor.ip },
      tx,
    );
  });
}

/**
 * Permanently delete a job entered by mistake. Only allowed when nothing financial or physical depends on it
 * (no payments, invoice, issued parts, L4 movement); otherwise the job must be cancelled instead.
 */
export async function remove(jobId: string, actor: Actor) {
  const job = await loadForAccess(jobId, actor);
  if (!(actor.role === ROLES.SUPER_ADMIN || actor.role === ROLES.BRANCH_MANAGER) || (actor.branchId && actor.branchId !== job.branchId)) {
    throw HttpError.forbidden('Only an Admin or the Branch Manager can delete a job');
  }
  const j = await prisma.job.findUniqueOrThrow({
    where: { id: jobId },
    select: {
      jobNumber: true,
      invoice: { select: { id: true } },
      photos: { select: { storageKey: true } },
      _count: { select: { payments: true, movements: true, parts: { where: { status: { in: ['ISSUED', 'RETURNED'] } } } } },
    },
  });
  if (await loanerOutstanding(jobId)) {
    throw HttpError.conflict('A loaner phone is still with the customer — cancel the job and receive it back instead of deleting');
  }
  if (j.invoice || j._count.payments || j._count.movements || j._count.parts) {
    throw HttpError.conflict('This job has payments, an invoice, issued parts or L4 movements — cancel it instead of deleting');
  }
  await prisma.$transaction(async (tx) => {
    await tx.stockMovement.updateMany({ where: { jobId }, data: { jobId: null } });
    await tx.job.delete({ where: { id: jobId } });
    await recordAudit({ actorId: actor.sub, action: 'job.deleted', entityType: 'job', entityId: jobId, branchId: job.branchId, metadata: { jobNumber: j.jobNumber }, ip: actor.ip }, tx);
  });
  await Promise.all(j.photos.map((p) => storage.delete(p.storageKey).catch((err) => logger.warn({ err, key: p.storageKey }, 'photo cleanup failed'))));
}

// ─── Extra payment before delivery ──────────────────────────────────────────

export async function addPayment(jobId: string, data: JobPaymentData, actor: Actor) {
  const access = await loadForAccess(jobId, actor);
  if (!isCounterRole(actor) || (actor.branchId && actor.branchId !== access.branchId)) throw HttpError.forbidden('Only the counter of the owning branch takes payments');
  if (CLOSED_STATUSES.includes(access.status)) throw HttpError.conflict('This job is closed');
  if (access.status === 'CANCEL_PENDING') throw HttpError.conflict('A cancellation is waiting for approval — no payment can be taken');
  const j = await prisma.job.findUniqueOrThrow({
    where: { id: jobId },
    select: { status: true, invoice: { select: { total: true } }, quotedAmount: true, estimatedAmount: true, payments: { select: { kind: true, amount: true } } },
  });
  const { totalAmount, balance } = jobMoney(j);
  // Without an estimate the amount is open-ended (advance); with one, never take more than what is due.
  if (totalAmount > 0 && data.amount > balance) {
    throw HttpError.badRequest('Invalid request', { amount: [balance > 0 ? `Balance is only ₹${balance.toFixed(2)}` : 'Nothing is due on this job'] });
  }
  await prisma.$transaction(async (tx) => {
    for (const p of splitRows(data, data.amount, 'amount')) {
      await tx.payment.create({ data: { jobId, branchId: access.branchId, kind: 'ADVANCE', ...p, receivedById: actor.sub } });
      await recordAudit(
        { actorId: actor.sub, action: 'payment.received', entityType: 'job', entityId: jobId, branchId: access.branchId, metadata: { kind: 'ADVANCE', mode: p.mode, amount: p.amount }, ip: actor.ip },
        tx,
      );
    }
  });
  return jobMoney({ ...j, payments: [...j.payments, { kind: 'ADVANCE', amount: new Prisma.Decimal(data.amount) }] });
}

// ─── Repair / testing notes (engineer) ──────────────────────────────────────

export async function updateRepairNotes(jobId: string, data: RepairNotesData, actor: Actor) {
  const job = await loadForAccess(jobId, actor);
  const isManager = actor.role === ROLES.SUPER_ADMIN || actor.role === ROLES.BRANCH_MANAGER;
  if (job.assignedEngineerId !== actor.sub && !isManager) throw HttpError.forbidden('Only the assigned engineer can update repair notes');
  if (CLOSED_STATUSES.includes(job.status)) throw HttpError.conflict('This job is closed');
  const current = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, select: { repairRemark: true, testingRemark: true, testingAt: true } });
  await prisma.$transaction(async (tx) => {
    await tx.job.update({
      where: { id: jobId },
      data: {
        ...(data.repairRemark !== undefined && { repairRemark: data.repairRemark }),
        ...(data.testingRemark !== undefined && { testingRemark: data.testingRemark, ...(data.testingRemark && !current.testingAt && { testingAt: new Date() }) }),
      },
    });
    await recordAudit(
      {
        actorId: actor.sub,
        action: 'job.repair_notes',
        entityType: 'job',
        entityId: jobId,
        branchId: job.branchId,
        metadata: { repairRemark: data.repairRemark ?? null, testingRemark: data.testingRemark ?? null },
        ip: actor.ip,
      },
      tx,
    );
  });
}

// ─── Dashboard stats ────────────────────────────────────────────────────────

/**
 * Counts by status for jobs physically handled by the branch (engineers: their own jobs), plus how many of the
 * branch's own jobs are away at / travelling to or from the main office.
 */
export async function stats(actor: Actor, branchId?: string): Promise<JobStatsDto> {
  const branch = actor.branchId ?? branchId;
  const where: Prisma.JobWhereInput = isEngineer(actor)
    ? { assignedEngineerId: actor.sub }
    : branch
      ? { currentBranchId: branch }
      : {};
  const today = businessToday();
  // Same scope as the job list, so the RR card and the list it opens always agree.
  const repeatScope: Prisma.JobWhereInput = isEngineer(actor)
    ? engineerJobScope(actor)
    : branch
      ? { OR: [{ branchId: branch }, { currentBranchId: branch }] }
      : {};
  const [groups, todayGroups, atL4, receivedToday, repeatRepairs, transferRows, l4TransferRows] = await Promise.all([
    prisma.job.groupBy({ by: ['status'], where, _count: { _all: true } }),
    prisma.job.groupBy({ by: ['status'], where: { AND: [where, { updatedAt: businessRange(today, today) }] }, _count: { _all: true } }),
    branch && !isEngineer(actor)
      ? prisma.job.count({ where: { branchId: branch, OR: [{ currentBranchId: { not: branch } }, { location: { not: 'AT_BRANCH' } }] } })
      : Promise.resolve(0),
    prisma.job.count({ where: { AND: [where, { createdAt: businessRange(today, today) }] } }),
    prisma.job.count({ where: { AND: [repeatScope, { repeatOfJobId: { not: null }, status: { notIn: [...CLOSED_STATUSES] } }] } }),
    isEngineer(actor)
      ? prisma.jobTransfer.findMany({
        where: {
          OR: [
            // Outgoing or incoming requests still waiting for an answer.
            { status: 'PENDING', OR: [{ fromEngineerId: actor.sub }, { toEngineerId: actor.sub }] },
            // Jobs this engineer accepted today and still holds — they count as transferred in.
            {
              status: 'ACCEPTED',
              toEngineerId: actor.sub,
              respondedAt: businessRange(today, today),
              job: { assignedEngineerId: actor.sub, status: { notIn: [...CLOSED_STATUSES] } },
            },
          ],
        },
        select: { jobId: true },
      })
      : Promise.resolve([]),
    isEngineer(actor)
      ? prisma.jobMovement.findMany({ where: { sentById: actor.sub, receivedAt: null }, select: { jobId: true } })
      : Promise.resolve([]),
  ]);
  const count = (rows: typeof groups) => {
    const byStatus = Object.fromEntries(JOB_STATUSES.map((s) => [s, 0])) as Record<JobStatus, number>;
    for (const g of rows) byStatus[g.status] = g._count._all;
    return { byStatus, total: Object.values(byStatus).reduce((a, b) => a + b, 0) };
  };
  const transferJobs = new Set([...transferRows, ...l4TransferRows].map((row) => row.jobId)).size;
  return { ...count(groups), transferJobs, atL4, today: count(todayGroups), receivedToday, repeatRepairs };
}

// ─── Dashboard trend ────────────────────────────────────────────────────────

/** Jobs received vs delivered per business day for the caller's branch (or the chosen / all branches for Super Admin). */
export async function trend(actor: Actor, days: number, branchId?: string): Promise<JobTrendDto> {
  const branch = actor.branchId ?? branchId;
  const today = businessToday();
  const dates = Array.from({ length: days }, (_, i) => businessToday(new Date(startOfBusinessDay(today).getTime() - (days - 1 - i) * 86_400_000 + 43_200_000)));
  const range = businessRange(dates[0]!, today);
  const scope = branch ? { branchId: branch } : {};
  const [received, delivered] = await Promise.all([
    prisma.job.findMany({ where: { ...scope, createdAt: range }, select: { createdAt: true } }),
    prisma.job.findMany({ where: { ...scope, deliveredAt: range }, select: { deliveredAt: true } }),
  ]);
  const rows = new Map(dates.map((d) => [d, { date: d, received: 0, delivered: 0 }]));
  for (const j of received) {
    const r = rows.get(businessToday(j.createdAt));
    if (r) r.received++;
  }
  for (const j of delivered) {
    const r = rows.get(businessToday(j.deliveredAt!));
    if (r) r.delivered++;
  }
  return [...rows.values()];
}

/** Open jobs whose bill total is more than what has been paid (amount still to collect). */
async function jobIdsWithBalanceDue(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT j.id FROM jobs j
    LEFT JOIN invoices i ON i.job_id = j.id
    LEFT JOIN (
      SELECT job_id, SUM(CASE WHEN kind = 'REFUND' THEN -amount ELSE amount END) AS paid FROM payments GROUP BY job_id
    ) p ON p.job_id = j.id
    WHERE j.status NOT IN ('DELIVERED', 'CANCELLED')
      AND COALESCE(i.total, j.quoted_amount, j.estimated_amount, 0) - COALESCE(p.paid, 0) > 0`;
  return rows.map((r) => r.id);
}

/** Counter staff (CCO / Branch Manager) of a branch — choices for "inward by" on the job sheet. */
export async function inwardStaff(actor: Actor, requestedBranchId?: string) {
  const branchId = resolveBranchId(actor, requestedBranchId);
  return prisma.user.findMany({
    where: { branchId, isActive: true, role: { in: [ROLES.CCO, ROLES.BRANCH_MANAGER] } },
    select: { id: true, name: true, role: true },
    orderBy: { name: 'asc' },
  });
}
