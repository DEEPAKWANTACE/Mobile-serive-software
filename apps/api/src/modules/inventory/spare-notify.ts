import type { Prisma } from '../../generated/prisma/client.ts';
import type { PoRowDto } from '@msm/shared';

type Tx = Prisma.TransactionClient;

/**
 * When branch stock increases for `partId`, highlight any `SPARE_PENDING` jobs
 * at `branchId` that were waiting for this part so Engineers see them immediately.
 */
export async function notifyWaitingJobsForPart(
  tx: Tx,
  branchId: string,
  partId: string,
  partLabel: string,
): Promise<number> {
  const part = await tx.part.findUnique({
    where: { id: partId },
    select: { id: true, code: true, name: true },
  });
  if (!part) return 0;

  const waitingJobs = await tx.job.findMany({
    where: {
      branchId,
      status: 'SPARE_PENDING',
      OR: [
        { parts: { some: { partId, status: 'NOT_AVAILABLE' } } },
        // Only the job whose own order has this part, not every job that is waiting for something.
        { purchaseOrders: { some: { status: { notIn: ['REJECTED', 'CLOSED'] }, lines: { array_contains: [{ partId }] } } } },
        { sparePart: { contains: part.code, mode: 'insensitive' } },
        { sparePart: { contains: part.name, mode: 'insensitive' } },
      ],
    },
    select: { id: true },
  });

  if (waitingJobs.length === 0) return 0;

  const { count } = await tx.job.updateMany({
    where: { id: { in: waitingJobs.map((j) => j.id) }, status: 'SPARE_PENDING' },
    data: {
      spareAvailableAt: new Date(),
      spareAvailableNote: `Required part now in branch stock: ${partLabel}`,
    },
  });
  return count;
}

/**
 * Automatically generate a Purchase Order (status: FORWARDED = Pending) when
 * a CCO or Engineer marks "Spare Not Available" on a repair job.
 */
export async function autoCreateJobPo(
  tx: Tx,
  params: {
    jobId: string;
    jobNumber: string;
    branchId: string;
    actorId: string;
    partId?: string | null;
    spareText?: string | null;
    quantity?: number;
  },
) {
  const today = new Date().toISOString().slice(0, 10);
  const qty = params.quantity ?? 1;

  // Avoid duplicate open AUTO_JOB PO for the same job + part
  const existing = await tx.purchaseOrder.findFirst({
    where: {
      jobId: params.jobId,
      source: 'AUTO_JOB',
      status: { in: ['FORWARDED', 'ACCEPTED', 'DISPATCHED', 'PARTIALLY_RECEIVED', 'UNAVAILABLE'] },
    },
    select: { id: true },
  });
  if (existing) return existing;

  const job = await tx.job.findUnique({
    where: { id: params.jobId },
    select: {
      brand: { select: { name: true } },
      deviceModel: { select: { name: true } },
      manualBrand: true,
      manualModel: true,
    },
  });

  let line: PoRowDto;
  if (params.partId) {
    const part = await tx.part.findUnique({
      where: { id: params.partId },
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
    });
    const unitCost = part?.branchSalePrice?.toNumber() ?? part?.costPrice?.toNumber() ?? part?.sellingPrice.toNumber() ?? 0;
    line = {
      partId: part?.id ?? params.partId,
      partCode: part?.code ?? 'N/A',
      product: part?.name ?? params.spareText ?? 'Spare Part',
      category: part?.category ?? null,
      subcategory: part?.subcategory ?? null,
      brand: part?.brand?.name ?? job?.brand?.name ?? job?.manualBrand ?? null,
      model: part?.deviceModel?.name ?? job?.deviceModel?.name ?? job?.manualModel ?? null,
      color: part?.color ?? null,
      quantity: qty,
      unitCost,
      amount: Math.round(unitCost * qty * 100) / 100,
    };
  } else {
    line = {
      partId: params.jobId, // fallback identifier when free-text spare hold has no catalog partId
      partCode: 'REQ',
      product: params.spareText?.trim() || 'Requested Spare Part',
      category: null,
      subcategory: null,
      brand: job?.brand?.name ?? job?.manualBrand ?? null,
      model: job?.deviceModel?.name ?? job?.manualModel ?? null,
      color: null,
      quantity: qty,
      unitCost: 0,
      amount: 0,
    };
  }

  const count = await tx.purchaseOrder.count();
  const poNumber = `PO-${today.replace(/-/g, '')}-${String(count + 1).padStart(4, '0')}`;

  const po = await tx.purchaseOrder.create({
    data: {
      poNumber,
      branchId: params.branchId,
      jobId: params.jobId,
      fromDate: today,
      toDate: today,
      status: 'FORWARDED',
      source: 'AUTO_JOB',
      note: `Auto-generated for Job ${params.jobNumber}`,
      lines: [line] as unknown as Prisma.InputJsonValue,
      createdById: params.actorId,
      forwardedAt: new Date(),
    },
    select: { id: true, poNumber: true },
  });

  await tx.poStatusHistory.create({
    data: {
      purchaseOrderId: po.id,
      fromStatus: null,
      toStatus: 'FORWARDED',
      note: `Auto-generated from Job ${params.jobNumber} (Spare Not Available)`,
      changedById: params.actorId,
    },
  });

  return po;
}
