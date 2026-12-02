import type {
  PurchaseBillCreateData,
  PurchaseBillDto,
  SupplierCreateData,
  SupplierDto,
  SupplierUpdateData,
} from '@msm/shared';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { recordAudit } from '../audit/audit.service.ts';
import { applyMovement } from '../inventory/stock.ts';
import { businessToday } from '../../lib/business-date.ts';

async function resolveCentralBranchId(actor: Actor): Promise<string> {
  if (actor.branchId) return actor.branchId;
  const central = await prisma.branch.findFirst({ where: { type: 'CENTRAL_STORE', isActive: true }, select: { id: true } });
  if (!central) throw HttpError.conflict('No active Central Store branch configured');
  return central.id;
}

export async function listSuppliers(): Promise<SupplierDto[]> {
  return prisma.supplier.findMany({
    select: { id: true, name: true, phone: true, email: true, gstin: true, address: true, isActive: true },
    orderBy: { name: 'asc' },
  });
}

export async function createSupplier(data: SupplierCreateData): Promise<SupplierDto> {
  return prisma.supplier.create({
    data,
    select: { id: true, name: true, phone: true, email: true, gstin: true, address: true, isActive: true },
  });
}

export async function updateSupplier(id: string, data: SupplierUpdateData): Promise<SupplierDto> {
  return prisma.supplier.update({
    where: { id },
    data,
    select: { id: true, name: true, phone: true, email: true, gstin: true, address: true, isActive: true },
  });
}

const billSelect = {
  id: true,
  billNumber: true,
  purchaseDate: true,
  entryDate: true,
  subtotal: true,
  discountPercent: true,
  discountAmount: true,
  totalAmount: true,
  note: true,
  createdAt: true,
  supplier: { select: { id: true, name: true } },
  branch: { select: { id: true, code: true, name: true } },
  createdBy: { select: { name: true } },
  items: {
    select: {
      id: true,
      partId: true,
      quantity: true,
      purchaseRate: true,
      branchSaleRate: true,
      customerRate: true,
      lineTotal: true,
      part: {
        select: {
          code: true,
          name: true,
          color: true,
          brand: { select: { name: true } },
          deviceModel: { select: { name: true } },
        },
      },
    },
  },
} as const;

type BillRow = Awaited<ReturnType<typeof prisma.purchaseBill.findMany<{ select: typeof billSelect }>>>[number];

function toDto(b: BillRow): PurchaseBillDto {
  return {
    id: b.id,
    billNumber: b.billNumber,
    supplier: b.supplier,
    branch: b.branch,
    purchaseDate: b.purchaseDate,
    entryDate: b.entryDate || b.purchaseDate,
    subtotal: b.subtotal.toNumber(),
    discountPercent: b.discountPercent.toNumber(),
    discountAmount: b.discountAmount.toNumber(),
    totalAmount: b.totalAmount.toNumber(),
    note: b.note,
    createdBy: b.createdBy.name,
    createdAt: b.createdAt.toISOString(),
    items: b.items.map((i) => ({
      id: i.id,
      partId: i.partId,
      partCode: i.part.code,
      partName: i.part.name,
      brand: i.part.brand?.name ?? null,
      model: i.part.deviceModel?.name ?? null,
      color: i.part.color,
      quantity: i.quantity,
      purchaseRate: i.purchaseRate.toNumber(),
      branchSaleRate: i.branchSaleRate?.toNumber() ?? null,
      customerRate: i.customerRate?.toNumber() ?? null,
      lineTotal: i.lineTotal.toNumber(),
    })),
  };
}

export async function listBills(): Promise<PurchaseBillDto[]> {
  const rows = await prisma.purchaseBill.findMany({
    select: billSelect,
    orderBy: [{ purchaseDate: 'desc' }, { createdAt: 'desc' }],
    take: 200,
  });
  return rows.map(toDto);
}

/** The party picked from the list, or one found / created by the typed name. */
async function resolveParty(data: PurchaseBillCreateData) {
  if (data.supplierId) {
    const picked = await prisma.supplier.findUnique({ where: { id: data.supplierId }, select: { id: true, name: true, isActive: true } });
    if (!picked?.isActive) throw HttpError.badRequest('Select an active party');
    return picked;
  }
  const name = data.partyName!;
  const existing = await prisma.supplier.findFirst({ where: { name: { equals: name, mode: 'insensitive' } }, select: { id: true, name: true, isActive: true } });
  if (existing) {
    if (!existing.isActive) throw HttpError.badRequest('This party is inactive');
    return existing;
  }
  return prisma.supplier.create({ data: { name }, select: { id: true, name: true, isActive: true } });
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function createBill(data: PurchaseBillCreateData, actor: Actor): Promise<PurchaseBillDto> {
  const branchId = await resolveCentralBranchId(actor);
  const supplier = await resolveParty(data);

  const partIds = [...new Set(data.items.map((i) => i.partId))];
  const parts = await prisma.part.findMany({ where: { id: { in: partIds }, isActive: true }, select: { id: true, code: true } });
  if (parts.length !== partIds.length) throw HttpError.badRequest('One or more selected parts are invalid or inactive');

  const subtotal = round2(data.items.reduce((sum, i) => sum + i.quantity * i.purchaseRate, 0));
  const discountAmount = round2((subtotal * data.discountPercent) / 100);
  const totalAmount = round2(subtotal - discountAmount);

  const created = await prisma.$transaction(async (tx) => {
    const bill = await tx.purchaseBill.create({
      data: {
        billNumber: data.billNumber,
        supplierId: supplier.id,
        branchId,
        purchaseDate: data.purchaseDate,
        entryDate: data.entryDate ?? businessToday(),
        subtotal,
        discountPercent: data.discountPercent,
        discountAmount,
        totalAmount,
        note: data.note ?? null,
        createdById: actor.sub,
        items: {
          create: data.items.map((i) => ({
            partId: i.partId,
            quantity: i.quantity,
            purchaseRate: i.purchaseRate,
            branchSaleRate: i.branchSaleRate ?? null,
            customerRate: i.customerRate ?? null,
            lineTotal: round2(i.quantity * i.purchaseRate),
          })),
        },
      },
      select: billSelect,
    });

    for (const item of data.items) {
      await tx.part.update({
        where: { id: item.partId },
        data: {
          costPrice: item.purchaseRate,
          ...(item.branchSaleRate != null && { branchSalePrice: item.branchSaleRate }),
          ...(item.customerRate != null && { sellingPrice: item.customerRate }),
        },
      });
      await applyMovement(tx, {
        partId: item.partId,
        branchId,
        type: 'RECEIPT',
        quantity: item.quantity,
        unitCost: item.purchaseRate,
        reference: `Invoice ${data.billNumber} (${supplier.name})`,
        note: data.note,
        actorId: actor.sub,
      });
    }

    await recordAudit(
      {
        actorId: actor.sub,
        action: 'purchase_bill.created',
        entityType: 'purchase_bill',
        entityId: bill.id,
        branchId,
        metadata: { billNumber: data.billNumber, supplier: supplier.name, subtotal, discountPercent: data.discountPercent, totalAmount, itemCount: data.items.length },
        ip: actor.ip,
      },
      tx,
    );

    return bill;
  });

  return toDto(created);
}
