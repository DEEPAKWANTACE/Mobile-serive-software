import { isColorRequiredPart, type PartCreateData, type PartDto, type PartListQuery, type PartLookupDto, type PartUpdateData } from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { HttpError } from '../../lib/http-error.ts';
import { contains, pageArgs, toPage } from '../../lib/pagination.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { recordAudit } from '../audit/audit.service.ts';
import { assertCatalogRow, catalogWhere, writeCatalogBranch } from '../../lib/catalog-scope.ts';

export const partSelect = {
  id: true,
  branchId: true,
  code: true,
  name: true,
  category: true,
  subcategory: true,
  color: true,
  sellingPrice: true,
  branchSalePrice: true,
  costPrice: true,
  reorderLevel: true,
  isActive: true,
  brand: { select: { id: true, name: true } },
  deviceModel: { select: { id: true, name: true } },
} satisfies Prisma.PartSelect;

type Row = Prisma.PartGetPayload<{ select: typeof partSelect }>;

export const toPartDto = ({ deviceModel, sellingPrice, branchSalePrice, costPrice, ...p }: Row): PartDto => ({
  ...p,
  model: deviceModel,
  sellingPrice: sellingPrice.toNumber(),
  branchSalePrice: branchSalePrice?.toNumber() ?? null,
  costPrice: costPrice?.toNumber() ?? null,
  isGlobal: p.branchId === null,
});

export async function list(query: PartListQuery, actor: Actor) {
  const where: Prisma.PartWhereInput = {
    ...catalogWhere(actor, query),
    isActive: query.isActive,
    brandId: query.brandId,
    deviceModelId: query.deviceModelId,
    ...(query.search && { OR: [{ code: contains(query.search) }, { name: contains(query.search) }] }),
  };
  const [rows, total] = await prisma.$transaction([
    prisma.part.findMany({ where, select: partSelect, orderBy: { code: 'asc' }, ...pageArgs(query) }),
    prisma.part.count({ where }),
  ]);
  return toPage(rows.map(toPartDto), total, query);
}

/** Find an active part by its code, with stock at a branch (caller's own branch unless given). */
export async function lookup(code: string, actor: Actor, branchId?: string): Promise<PartLookupDto> {
  const branch = actor.branchId ?? branchId;
  const part = await prisma.part.findFirst({
    where: { code, isActive: true, ...(branch ? { OR: [{ branchId: branch }, { branchId: null }] } : { branchId: null }) },
    orderBy: { branchId: { sort: 'asc', nulls: 'last' } },
    select: partSelect,
  });
  if (!part || !part.isActive) throw HttpError.notFound(`No active part with code ${code}`);
  const stock = branch
    ? ((await prisma.partStock.findUnique({ where: { partId_branchId: { partId: part.id, branchId: branch } }, select: { quantity: true } }))
        ?.quantity ?? 0)
    : null;
  return { ...toPartDto(part), stock };
}

async function assertModelMatchesBrand(data: { brandId?: string | null; deviceModelId?: string | null }) {
  if (!data.deviceModelId) return;
  const model = await prisma.deviceModel.findUnique({ where: { id: data.deviceModelId }, select: { brandId: true } });
  if (!model || (data.brandId && model.brandId !== data.brandId)) {
    throw HttpError.badRequest('Invalid request', { deviceModelId: ['Model does not belong to the selected brand'] });
  }
}

export async function create(data: PartCreateData, actor: Actor) {
  await assertModelMatchesBrand(data);
  const branchId = writeCatalogBranch(actor, data.branchId, { store: true });
  const { branchId: _ignored, ...fields } = data;
  return prisma.$transaction(async (tx) => {
    const row = await tx.part.create({ data: { ...fields, branchId }, select: partSelect });
    await recordAudit(
      { actorId: actor.sub, action: 'part.created', entityType: 'part', entityId: row.id, metadata: { ...data }, ip: actor.ip },
      tx,
    );
    return toPartDto(row);
  });
}

export async function update(id: string, data: PartUpdateData, actor: Actor) {
  await assertModelMatchesBrand(data);
  const current = await prisma.part.findUniqueOrThrow({ where: { id }, select: { branchId: true, category: true, name: true, color: true } });
  assertCatalogRow(actor, current.branchId, { store: true });
  const nextCategory = data.category !== undefined ? data.category : current.category;
  const nextName = data.name !== undefined ? data.name : current.name;
  const nextColor = data.color !== undefined ? data.color : current.color;
  if (isColorRequiredPart(nextCategory, nextName) && !nextColor?.trim()) {
    throw HttpError.badRequest('Color is compulsory for Combo, Panel, and Full Housing', {
      color: ['Color is compulsory for Combo, Panel, and Full Housing'],
    });
  }
  const { branchId: _ignored, ...changes } = data;
  return prisma.$transaction(async (tx) => {
    const row = await tx.part.update({ where: { id }, data: changes, select: partSelect });
    await recordAudit(
      { actorId: actor.sub, action: 'part.updated', entityType: 'part', entityId: id, metadata: { ...data }, ip: actor.ip },
      tx,
    );
    return toPartDto(row);
  });
}

/** Read-only catalog + branch stock + customer rate for CCO lookup (Brand -> Model -> Part -> Variety -> Color). */
export async function ccoCatalogStock(query: PartListQuery, actor: Actor) {
  const branchId = actor.branchId ?? query.branchId ?? null;
  const where: Prisma.PartWhereInput = {
    ...catalogWhere(actor, query),
    isActive: true,
    brandId: query.brandId,
    deviceModelId: query.deviceModelId,
    ...(query.search && {
      OR: [
        { code: contains(query.search) },
        { name: contains(query.search) },
        { category: contains(query.search) },
        { subcategory: contains(query.search) },
        { color: contains(query.search) },
      ],
    }),
  };
  const [rows, total] = await prisma.$transaction([
    prisma.part.findMany({ where, select: partSelect, orderBy: [{ name: 'asc' }, { color: 'asc' }], ...pageArgs(query) }),
    prisma.part.count({ where }),
  ]);
  const stocks =
    branchId && rows.length
      ? await prisma.partStock.findMany({
          where: { branchId, partId: { in: rows.map((r) => r.id) } },
          select: { partId: true, quantity: true },
        })
      : [];
  const stockMap = new Map(stocks.map((s) => [s.partId, s.quantity]));
  return toPage(
    rows.map((r) => ({ ...toPartDto(r), stock: branchId ? (stockMap.get(r.id) ?? 0) : null })),
    total,
    query,
  );
}
