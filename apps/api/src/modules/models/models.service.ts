import type {
  ModelCreateData,
  ModelBulkImportData,
  ModelBulkImportResultDto,
  ModelDto,
  ModelListQuery,
  ModelPriceDto,
  ModelPricesUpdateData,
  ModelUpdateData,
} from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { HttpError } from '../../lib/http-error.ts';
import type { Actor } from '../../lib/request-context.ts';
import { contains, pageArgs, toPage } from '../../lib/pagination.ts';
import { prisma } from '../../lib/prisma.ts';
import { recordAudit } from '../audit/audit.service.ts';
import { assertCatalogRow, catalogWhere, visiblePartsWhere, writeCatalogBranch } from '../../lib/catalog-scope.ts';
import { anyOf } from '../../lib/query-list.ts';

const select = {
  id: true,
  name: true,
  isActive: true,
  brand: { select: { id: true, name: true, branchId: true } },
  _count: { select: { partFits: true } },
} satisfies Prisma.DeviceModelSelect;

/** Same as `select`, but counts only the parts the viewer sees in the catalogue. */
const listSelect = (actor: Actor, query: ModelListQuery) =>
  ({ ...select, _count: { select: { partFits: { where: { part: visiblePartsWhere(actor, query) } } } } }) satisfies Prisma.DeviceModelSelect;

type Row = Prisma.DeviceModelGetPayload<{ select: typeof select }>;

const toDto = ({ _count, brand, ...m }: Row): ModelDto => ({
  ...m,
  brand: { id: brand.id, name: brand.name },
  partCount: _count.partFits,
  branchId: brand.branchId,
  isGlobal: brand.branchId === null,
});

export async function list(query: ModelListQuery, actor: Actor) {
  const scope = catalogWhere(actor, query);
  const where: Prisma.DeviceModelWhereInput = {
    isActive: query.isActive,
    brandId: anyOf(query.brandId),
    brand: scope,
    ...(query.search && { OR: [{ name: contains(query.search) }, { brand: { name: contains(query.search), ...scope } }] }),
  };
  const [rows, total] = await prisma.$transaction([
    prisma.deviceModel.findMany({
      where,
      select: listSelect(actor, query),
      orderBy: [{ brand: { name: 'asc' } }, { name: 'asc' }],
      ...pageArgs(query),
    }),
    prisma.deviceModel.count({ where }),
  ]);
  return toPage(rows.map(toDto), total, query);
}

export async function create(data: ModelCreateData, actor: Actor) {
  const brand = await prisma.brand.findUniqueOrThrow({ where: { id: data.brandId }, select: { branchId: true } });
  assertCatalogRow(actor, brand.branchId, { store: true });
  return prisma.$transaction(async (tx) => {
    const row = await tx.deviceModel.create({ data, select });
    await recordAudit(
      { actorId: actor.sub, action: 'model.created', entityType: 'device_model', entityId: row.id, metadata: data, ip: actor.ip },
      tx,
    );
    return toDto(row);
  });
}

export async function bulkImport(data: ModelBulkImportData, actor: Actor): Promise<ModelBulkImportResultDto> {
  const branchId = writeCatalogBranch(actor, data.branchId, { store: true });

  return prisma.$transaction(async (tx) => {
    let brands = await tx.brand.findMany({
      where: { branchId },
      select: { id: true, name: true },
    });
    let brandsByName = new Map(brands.map((brand) => [brand.name.toLocaleLowerCase(), brand]));
    const missingBrands = new Map<string, string>();
    for (const item of data.rows) {
      const key = item.brand.toLocaleLowerCase();
      if (!brandsByName.has(key) && !missingBrands.has(key)) missingBrands.set(key, item.brand);
    }

    const brandInsert = await tx.brand.createMany({
      data: [...missingBrands.values()].map((brandName) => ({ name: brandName, branchId })),
      skipDuplicates: true,
    });
    brands = await tx.brand.findMany({ where: { branchId }, select: { id: true, name: true } });
    brandsByName = new Map(brands.map((brand) => [brand.name.toLocaleLowerCase(), brand]));

    const existingModels = await tx.deviceModel.findMany({
      where: { brandId: { in: brands.map((brand) => brand.id) } },
      select: { brandId: true, name: true },
    });
    const modelKeys = new Set(existingModels.map((model) => `${model.brandId}:${model.name.toLocaleLowerCase()}`));
    const modelsToCreate: { brandId: string; name: string }[] = [];
    for (const item of data.rows) {
      const brand = brandsByName.get(item.brand.toLocaleLowerCase())!;
      const key = `${brand.id}:${item.model.toLocaleLowerCase()}`;
      if (modelKeys.has(key)) continue;
      modelKeys.add(key);
      modelsToCreate.push({ brandId: brand.id, name: item.model });
    }
    const modelInsert = await tx.deviceModel.createMany({ data: modelsToCreate, skipDuplicates: true });

    const result = {
      totalRows: data.rows.length,
      createdBrands: brandInsert.count,
      createdModels: modelInsert.count,
      skippedModels: data.rows.length - modelInsert.count,
    };
    await recordAudit(
      {
        actorId: actor.sub,
        action: 'model.bulk_imported',
        entityType: 'device_model',
        branchId,
        metadata: result,
        ip: actor.ip,
      },
      tx,
    );
    return result;
  });
}

export async function update(id: string, data: ModelUpdateData, actor: Actor) {
  const current = await prisma.deviceModel.findUniqueOrThrow({ where: { id }, select: { brand: { select: { branchId: true } } } });
  assertCatalogRow(actor, current.brand.branchId, { store: true });
  if (data.brandId) {
    const target = await prisma.brand.findUniqueOrThrow({ where: { id: data.brandId }, select: { branchId: true } });
    assertCatalogRow(actor, target.branchId, { store: true });
  }
  return prisma.$transaction(async (tx) => {
    const row = await tx.deviceModel.update({ where: { id }, data, select });
    await recordAudit(
      { actorId: actor.sub, action: 'model.updated', entityType: 'device_model', entityId: id, metadata: data, ip: actor.ip },
      tx,
    );
    return toDto(row);
  });
}

// ─── Pricing ────────────────────────────────────────────────────────────────

type Db = Prisma.TransactionClient | typeof prisma;

async function assertModelExists(db: Db, id: string) {
  const exists = await db.deviceModel.count({ where: { id } });
  if (!exists) throw HttpError.notFound('Model not found');
}

async function readPrices(db: Db, deviceModelId: string): Promise<ModelPriceDto[]> {
  const rows = await db.servicePrice.findMany({
    where: { deviceModelId },
    select: { id: true, faultId: true, label: true, price: true },
    orderBy: [{ faultId: 'asc' }, { price: 'asc' }],
  });
  return rows.map((r) => ({ ...r, price: r.price.toNumber() }));
}

export async function getPrices(deviceModelId: string) {
  await assertModelExists(prisma, deviceModelId);
  return readPrices(prisma, deviceModelId);
}

const optionsKey = (opts: { label: string; price: number }[]) =>
  JSON.stringify([...opts].map((o) => [o.label, o.price]).sort());

/**
 * Replace the price options of each listed fault. Options whose label is unchanged keep their id
 * (so references stay stable); others are added/removed. Faults not listed are untouched.
 */
export async function setPrices(deviceModelId: string, { prices }: ModelPricesUpdateData, actor: Actor) {
  const current = await prisma.deviceModel.findUniqueOrThrow({ where: { id: deviceModelId }, select: { brand: { select: { branchId: true } } } });
  assertCatalogRow(actor, current.brand.branchId);
  return prisma.$transaction(async (tx) => {
    await assertModelExists(tx, deviceModelId);
    const existing = await readPrices(tx, deviceModelId);

    const changes: { faultId: string; from: { label: string; price: number }[]; to: { label: string; price: number }[] }[] = [];
    for (const { faultId, options } of prices) {
      const current = existing.filter((p) => p.faultId === faultId);
      const from = current.map(({ label, price }) => ({ label, price }));
      if (optionsKey(from) === optionsKey(options)) continue;
      changes.push({ faultId, from, to: options });

      const keep = new Set(options.map((o) => o.label));
      await tx.servicePrice.deleteMany({ where: { deviceModelId, faultId, label: { notIn: [...keep] } } });
      for (const o of options) {
        await tx.servicePrice.upsert({
          where: { deviceModelId_faultId_label: { deviceModelId, faultId, label: o.label } },
          create: { deviceModelId, faultId, label: o.label, price: o.price },
          update: { price: o.price },
        });
      }
    }

    if (changes.length) {
      await recordAudit(
        {
          actorId: actor.sub,
          action: 'model.prices_updated',
          entityType: 'device_model',
          entityId: deviceModelId,
          metadata: { changes },
          ip: actor.ip,
        },
        tx,
      );
    }
    return readPrices(tx, deviceModelId);
  });
}
