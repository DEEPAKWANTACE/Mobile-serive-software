import { linkKey, parseLink, ROLES, type PartCatalogueDto, type PartCatalogueQuery, type PartCatalogueView, type PartCategoryLink, type PartFitData, type PartCreateData, type PartDto, type PartListQuery, type PartLookupDto, type PartUpdateData, roundMoney, type StockListDto, type StockLogQuery } from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { HttpError } from '../../lib/http-error.ts';
import { contains, pageArgs, toPage } from '../../lib/pagination.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { recordAudit } from '../audit/audit.service.ts';
import { assertCatalogRow, catalogWhere, writeCatalogBranch } from '../../lib/catalog-scope.ts';
import { assertBranchAccess } from '../../lib/access.ts';
import { applyMovement } from '../inventory/stock.ts';

export const partSelect = {
  id: true,
  branchId: true,
  code: true,
  name: true,
  category: true,
  subcategory: true,
  categories: true,
  color: true,
  sellingPrice: true,
  branchSalePrice: true,
  costPrice: true,
  reorderLevel: true,
  warranty: true,
  isActive: true,
  brand: { select: { id: true, name: true } },
  deviceModel: { select: { id: true, name: true } },
  fits: {
    select: { brand: { select: { id: true, name: true } }, deviceModel: { select: { id: true, name: true } } },
    orderBy: { sortOrder: 'asc' },
  },
} satisfies Prisma.PartSelect;

type Row = Prisma.PartGetPayload<{ select: typeof partSelect }>;

export const toPartDto = ({ deviceModel, sellingPrice, branchSalePrice, costPrice, categories, fits, ...p }: Row): PartDto => ({
  ...p,
  fits: fits.map((f) => ({ brand: f.brand, model: f.deviceModel })),
  categories: categories.map(parseLink),
  model: deviceModel,
  sellingPrice: sellingPrice.toNumber(),
  branchSalePrice: branchSalePrice?.toNumber() ?? null,
  costPrice: costPrice?.toNumber() ?? null,
  isGlobal: p.branchId === null,
});

/** Branch whose hidden shared parts are left out of the lists: the caller's own branch, or the one picked. */
const hidingBranch = (actor: Actor, query: { branchId?: string; scope?: string }) =>
  query.scope === 'global' ? null : (actor.branchId ?? query.branchId ?? null);

/**
 * Parts that fit the brand / model asked for, through any of their fits. A model also matches parts that fit its
 * whole brand (a fit with no model).
 */
export const fitsFilter = (q: { brandId?: string[]; deviceModelId?: string[] }): Prisma.PartWhereInput => {
  // Ticked models win (each model already belongs to one brand); otherwise any part of a ticked brand.
  if (q.deviceModelId?.length) {
    const ids = q.deviceModelId;
    return {
      fits: {
        some: { OR: [{ deviceModelId: { in: ids } }, { deviceModelId: null, brand: { models: { some: { id: { in: ids } } } } }] },
      },
    };
  }
  return q.brandId?.length ? { fits: { some: { brandId: { in: q.brandId } } } } : {};
};

/** Leaves out shared parts that `branchId` has hidden, or with `only` lists just those. */
export const notHiddenIn = (branchId: string | null | undefined, only?: boolean): Prisma.PartWhereInput =>
  branchId ? { hiddenIn: only ? { some: { branchId } } : { none: { branchId } } } : {};

export async function list(query: PartListQuery, actor: Actor) {
  const where: Prisma.PartWhereInput = {
    ...catalogWhere(actor, query),
    ...notHiddenIn(hidingBranch(actor, query), query.hidden),
    isActive: query.isActive,
    ...fitsFilter(query),
    // Under AND: the branch scope above is an OR too, and a second OR would replace it.
    ...(query.search && { AND: [{ OR: [{ code: contains(query.search) }, { name: contains(query.search) }] }] }),
  };
  const [rows, total] = await prisma.$transaction([
    prisma.part.findMany({ where, select: partSelect, orderBy: { code: 'asc' }, ...pageArgs(query) }),
    prisma.part.count({ where }),
  ]);
  return toPage(rows.map(toPartDto), total, query);
}

/** A branch hides (or shows again) a shared part in its own lists. Stock, transfers and old jobs are untouched. */
export async function setHidden(id: string, hidden: boolean, actor: Actor) {
  const branchId = actor.branchId;
  if (!branchId || (actor.role !== ROLES.BRANCH_MANAGER && actor.role !== ROLES.STOREKEEPER)) {
    throw HttpError.forbidden('Only the Branch Manager or a branch storekeeper can hide parts for their branch');
  }
  const part = await prisma.part.findUniqueOrThrow({ where: { id }, select: { branchId: true, code: true, name: true } });
  if (part.branchId !== null) throw HttpError.badRequest('Only shared parts can be hidden; deactivate your own parts instead');
  if (hidden) {
    // Stock the branch still holds would vanish from its lists: it has to be used or adjusted to 0 first.
    const stock = await prisma.partStock.findUnique({ where: { partId_branchId: { partId: id, branchId } }, select: { quantity: true } });
    if (stock && stock.quantity > 0) {
      throw HttpError.conflict(`${part.code} has ${stock.quantity} in stock at this branch. Use or adjust the stock to 0 first.`);
    }
    await prisma.branchHiddenPart.upsert({ where: { branchId_partId: { branchId, partId: id } }, create: { branchId, partId: id }, update: {} });
  } else {
    await prisma.branchHiddenPart.deleteMany({ where: { branchId, partId: id } });
  }
  await recordAudit({ actorId: actor.sub, action: hidden ? 'part.hidden' : 'part.unhidden', entityType: 'part', entityId: id, branchId, metadata: { code: part.code, name: part.name }, ip: actor.ip });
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

async function assertModelMatchesBrand(data: { brandId?: string | null; deviceModelId?: string | null; fits?: PartFitData[] }) {
  const pairs = data.fits ?? (data.deviceModelId ? [{ brandId: data.brandId ?? null, deviceModelId: data.deviceModelId }] : []);
  const ids = pairs.map((p) => p.deviceModelId).filter((id): id is string => !!id);
  if (!ids.length) return;
  const models = new Map((await prisma.deviceModel.findMany({ where: { id: { in: ids } }, select: { id: true, brandId: true } })).map((m) => [m.id, m.brandId]));
  for (const p of pairs) {
    if (!p.deviceModelId) continue;
    const brandId = models.get(p.deviceModelId);
    if (!brandId || (p.brandId && brandId !== p.brandId)) {
      throw HttpError.badRequest('Invalid request', { fits: ['A model does not belong to the brand picked next to it'] });
    }
  }
}

/**
 * The phones a part fits: the list sent, or (older screens) the single brand / model. Duplicates are dropped;
 * the first fit becomes the part's main brand / model.
 */
function fitFields(data: { brandId?: string | null; deviceModelId?: string | null; fits?: PartFitData[] }) {
  let fits = data.fits;
  if (!fits && (data.brandId !== undefined || data.deviceModelId !== undefined)) {
    fits = data.brandId ? [{ brandId: data.brandId, deviceModelId: data.deviceModelId ?? null }] : [];
  }
  if (!fits) return null;
  const seen = new Set<string>();
  const unique = fits.filter((f) => {
    const k = `${f.brandId}:${f.deviceModelId ?? ''}`;
    return !seen.has(k) && seen.add(k);
  });
  return {
    columns: { brandId: unique[0]?.brandId ?? null, deviceModelId: unique[0]?.deviceModelId ?? null },
    rows: unique.map((f, i) => ({ brandId: f.brandId, deviceModelId: f.deviceModelId ?? null, sortOrder: i })),
  };
}

/**
 * Lowest whole number (1, 2, 3 …) not yet used as a part code by any part, shared or of any branch, so a
 * typed code always finds one part. Codes like "001" count as 1.
 */
export async function nextCode(): Promise<string> {
  const rows = await prisma.$queryRaw<{ code: string }[]>`SELECT code FROM parts WHERE code ~ '^[0-9]{1,9}$'`;
  const used = new Set(rows.map((r) => Number(r.code)));
  let n = 1;
  while (used.has(n)) n++;
  return String(n);
}

const isUniqueClash = (e: unknown) => (e as { code?: string }).code === 'P2002';

/**
 * The category columns to save: the full list, with the first entry as the main category / subcategory.
 * A save that sends only category / subcategory (older screens) sets a one-entry list.
 */
function categoryFields(data: { category?: string | null; subcategory?: string | null; categories?: PartCategoryLink[] }) {
  let links: PartCategoryLink[] | undefined = data.categories;
  if (!links && (data.category !== undefined || data.subcategory !== undefined)) {
    links = data.category ? [{ category: data.category, subcategory: data.subcategory ?? null }] : [];
  }
  if (!links) return {};
  const seen = new Set<string>();
  const unique = links.filter((l) => {
    const k = linkKey(l).toLowerCase();
    return !seen.has(k) && seen.add(k);
  });
  return {
    categories: unique.map(linkKey),
    category: unique[0]?.category ?? null,
    subcategory: unique[0]?.subcategory ?? null,
  };
}

const OPENING_STOCK = 'Opening stock';

/**
 * Puts the opening stock of a new part on the shelf of one branch, straight away for everyone who can add parts.
 * This is the one way a branch storekeeper adds stock without approval; it is in the ledger and the audit log.
 */
async function addOpeningStock(tx: Prisma.TransactionClient, part: { id: string; code: string }, branchId: string, quantity: number, unitCost: number | null | undefined, actor: Actor) {
  const m = await applyMovement(tx, { partId: part.id, branchId, type: 'RECEIPT', quantity, unitCost, reference: OPENING_STOCK, actorId: actor.sub });
  await recordAudit(
    { actorId: actor.sub, action: 'stock.received', entityType: 'part', entityId: part.id, branchId, metadata: { code: part.code, quantity, balanceAfter: m.balanceAfter, reference: OPENING_STOCK }, ip: actor.ip },
    tx,
  );
}

/**
 * Picks the code to save for a new part:
 * - Blank: lowest free whole number via `nextCode()`.
 * - Typed number that already exists: checks the next 10 numbers (`n+1 .. n+10`) and uses the first free one;
 *   if all 10 are taken, throws a conflict error on the `code` field.
 */
async function resolveNewPartCode(tx: Prisma.TransactionClient, typed?: string): Promise<string> {
  if (!typed) return nextCode();
  if (!/^[0-9]{1,9}$/.test(typed)) {
    const clash = await tx.part.findFirst({ where: { code: typed }, select: { id: true } });
    if (clash) throw new HttpError(409, 'A part with this code already exists', 'CONFLICT', { code: ['A part with this code already exists'] });
    return typed;
  }
  const start = Number(typed);
  const candidates = [typed, ...Array.from({ length: 10 }, (_, i) => String(start + i + 1))];
  const taken = new Set((await tx.part.findMany({ where: { code: { in: candidates } }, select: { code: true } })).map((p) => p.code));
  const free = candidates.find((c) => !taken.has(c));
  if (!free) {
    const msg = `Part code ${typed} and the next 10 numbers (${start + 1}–${start + 10}) already exist`;
    throw new HttpError(409, msg, 'CONFLICT', { code: [msg] });
  }
  return free;
}

export async function create(data: PartCreateData, actor: Actor) {
  await assertModelMatchesBrand(data);
  const branchId = writeCatalogBranch(actor, data.branchId, { store: true });
  const { branchId: _ignored, code: typed, categories: _links, fits: _fits, openingStock, openingStockBranchId, ...rest } = data;
  const stockBranch = branchId ?? actor.branchId ?? openingStockBranchId;
  if (openingStock) {
    if (!stockBranch) throw HttpError.badRequest('Invalid request', { openingStock: ['Pick the branch that has this stock'] });
    assertBranchAccess(actor, stockBranch);
  }
  const fit = fitFields(data);
  const fields = { ...rest, ...categoryFields(data), ...fit?.columns, ...(fit?.rows.length && { fits: { create: fit.rows } }) };
  // A blank code gets the next free number; a typed numeric code retries up to the next 10 numbers if taken.
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const code = await resolveNewPartCode(tx, typed);
        const row = await tx.part.create({ data: { ...fields, code, branchId }, select: partSelect });
        // A branch part is added to every other branch too (same code, prices, categories and phones), each with
        // its own stock, which starts empty. Branches that already have this code keep their own part.
        let copiedTo = 0;
        if (branchId) {
          const taken = new Set((await tx.part.findMany({ where: { code, branchId: { not: null } }, select: { branchId: true } })).map((p) => p.branchId));
          const others = await tx.branch.findMany({ where: { id: { not: branchId } }, select: { id: true } });
          for (const b of others) {
            if (taken.has(b.id)) continue;
            await tx.part.create({ data: { ...fields, code, branchId: b.id }, select: { id: true } });
            copiedTo++;
          }
        }
        if (openingStock && stockBranch) await addOpeningStock(tx, row, stockBranch, openingStock, data.costPrice, actor);
        await recordAudit(
          { actorId: actor.sub, action: 'part.created', entityType: 'part', entityId: row.id, metadata: { ...data, code, copiedTo }, ip: actor.ip },
          tx,
        );
        return toPartDto(row);
      });
    } catch (e) {
      if ((typed && !/^[0-9]{1,9}$/.test(typed)) || attempt >= 4 || !isUniqueClash(e)) throw e;
    }
  }
}

/**
 * Deletes a part that was never used: no stock left, no stock history, jobs, bills, transfers or
 * adjustment requests. A part with history can only be deactivated, so old records keep their part.
 */
export async function remove(id: string, actor: Actor) {
  const part = await prisma.part.findUnique({
    where: { id },
    select: {
      branchId: true,
      code: true,
      name: true,
      stocks: { where: { quantity: { not: 0 } }, select: { quantity: true } },
      _count: { select: { movements: true, jobParts: true, estimateLines: true, quotedParts: true, billItems: true, stockTransfers: true, adjustmentRequests: true } },
    },
  });
  if (!part) throw HttpError.notFound('Part not found');
  assertCatalogRow(actor, part.branchId, { store: true });
  if (part.stocks.length) throw HttpError.conflict(`${part.code} still has stock. Adjust the stock to 0 first, or deactivate the part.`);
  const c = part._count;
  const uses = ([
    [c.jobParts + c.estimateLines + c.quotedParts, 'jobs'],
    [c.movements, 'stock history'],
    [c.billItems, 'purchase bills'],
    [c.stockTransfers, 'stock transfers'],
    [c.adjustmentRequests, 'adjustment requests'],
  ] as const).filter(([n]) => n > 0).map(([, what]) => what);
  if (uses.length) throw HttpError.conflict(`${part.code} is used in ${uses.join(', ')}, so it cannot be deleted. Deactivate it instead.`);
  await prisma.$transaction(async (tx) => {
    await tx.partStock.deleteMany({ where: { partId: id } });
    await tx.part.delete({ where: { id } });
    await recordAudit(
      { actorId: actor.sub, action: 'part.deleted', entityType: 'part', entityId: id, branchId: part.branchId, metadata: { code: part.code, name: part.name }, ip: actor.ip },
      tx,
    );
  });
}

export async function update(id: string, data: PartUpdateData, actor: Actor) {
  await assertModelMatchesBrand(data);
  const current = await prisma.part.findUniqueOrThrow({ where: { id }, select: { branchId: true } });
  assertCatalogRow(actor, current.branchId, { store: true });
  const { branchId: _ignored, categories: _links, fits: _fits, ...rest } = data;
  const fit = fitFields(data);
  const changes = { ...rest, ...categoryFields(data), ...fit?.columns, ...(fit && { fits: { deleteMany: {}, create: fit.rows } }) };
  return prisma.$transaction(async (tx) => {
    const row = await tx.part.update({ where: { id }, data: changes, select: partSelect });
    await recordAudit(
      { actorId: actor.sub, action: 'part.updated', entityType: 'part', entityId: id, metadata: { ...data }, ip: actor.ip },
      tx,
    );
    return toPartDto(row);
  });
}

const CATALOGUE_MANAGERS: string[] = [ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.STOREKEEPER];

/** Read-only catalog + branch stock + customer rate for CCO lookup (Brand -> Model -> Part -> Variety -> Color). */
export async function ccoCatalogStock(query: PartListQuery, actor: Actor) {
  const branchId = actor.branchId ?? query.branchId ?? null;
  // Parts managers may list inactive parts (explicit isActive=false) and see purchase / branch rates.
  const manages = CATALOGUE_MANAGERS.includes(actor.role);
  const where: Prisma.PartWhereInput = {
    ...catalogWhere(actor, query),
    ...notHiddenIn(hidingBranch(actor, query), query.hidden),
    isActive: manages && query.isActive !== undefined ? query.isActive : true,
    ...fitsFilter(query),
    // Under AND: the branch scope above is an OR too, and a second OR would replace it.
    ...(query.search && {
      AND: [{
        OR: [
          { code: contains(query.search) },
          { name: contains(query.search) },
          { category: contains(query.search) },
          { subcategory: contains(query.search) },
          { color: contains(query.search) },
        ],
      }],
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
    rows.map((r) => ({
      ...toPartDto(r),
      ...(!manages && { costPrice: null, branchSalePrice: null }),
      stock: branchId ? (stockMap.get(r.id) ?? 0) : null,
    })),
    total,
    query,
  );
}

const byText = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
const sameName = (a: string | null, b: string | null) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();

/** Every word must match somewhere, so "y20 battery" finds batteries that fit a Y20. */
export const searchFilter = (search?: string): Prisma.PartWhereInput[] =>
  (search?.split(/\s+/).filter(Boolean).slice(0, 6) ?? []).map((w) => ({
    OR: [
      { code: contains(w) },
      { name: contains(w) },
      { color: contains(w) },
      { category: contains(w) },
      { subcategory: contains(w) },
      { fits: { some: { OR: [{ brand: { name: contains(w) } }, { deviceModel: { name: contains(w) } }] } } },
    ],
  }));

/** Is a part with these categories under one of the ticked ones? A category alone takes in all its subcategories. */
function underLinks(categories: string[], ticked?: string[]) {
  if (!ticked?.length) return true;
  const wanted = ticked.map(parseLink);
  return categories.map(parseLink).some((l) => wanted.some((w) => sameName(w.category, l.category) && (!w.subcategory || sameName(w.subcategory, l.subcategory))));
}

/** The search, brand, model and category filters of a list of stock entries, as a filter on their part. */
export async function partFilterOf(query: StockLogQuery): Promise<Prisma.PartWhereInput | undefined> {
  const filters = [...searchFilter(query.search), ...(query.brandId?.length || query.deviceModelId?.length ? [fitsFilter(query)] : [])];
  if (query.links?.length) {
    const listed = await prisma.part.findMany({ where: { categories: { isEmpty: false } }, select: { id: true, categories: true } });
    filters.push({ id: { in: listed.filter((p) => underLinks(p.categories, query.links)).map((p) => p.id) } });
  }
  return filters.length ? { AND: filters } : undefined;
}

/**
 * Parts Catalogue page: search, filters, status tabs with their counts, and sorting (also by the branch's stock, which
 * SQL cannot compare with each part's alert level here). All matching parts are read slim, then one page in full.
 */
export async function catalogue(query: PartCatalogueQuery, actor: Actor): Promise<PartCatalogueDto> {
  const { pieces: _pieces, value: _value, ...list } = await listParts(query, {
    branchId: actor.branchId ?? query.branchId ?? null,
    scope: catalogWhere(actor, { ...query, scope: 'effective' }),
    manages: CATALOGUE_MANAGERS.includes(actor.role),
    hides: !!actor.branchId && (actor.role === ROLES.BRANCH_MANAGER || actor.role === ROLES.STOREKEEPER),
  });
  return list;
}

/**
 * Stock page: the branch's own parts list (the same as its Parts Catalogue) with what it holds. Other branches keep
 * their own copies of a part, so those are left out unless this branch really holds some.
 */
export const branchStock = (query: PartCatalogueQuery, branchId: string): Promise<StockListDto> =>
  listParts(query, {
    branchId,
    scope: { isActive: true, OR: [{ branchId }, { branchId: null }, { stocks: { some: { branchId, quantity: { not: 0 } } } }] },
    manages: true,
    hides: false,
    stockPage: true,
  });

async function listParts(
  query: PartCatalogueQuery,
  { branchId, scope, manages, hides, stockPage }: { branchId: string | null; scope: Prisma.PartWhereInput; manages: boolean; hides: boolean; stockPage?: boolean },
): Promise<StockListDto> {
  const where: Prisma.PartWhereInput = {
    AND: [
      scope,
      fitsFilter(query),
      ...(manages ? [] : [{ isActive: true }]),
      { sellingPrice: { gte: query.minPrice, lte: query.maxPrice } },
      ...searchFilter(query.search),
    ],
  };
  const [slim, stocks, hiddenRows] = await Promise.all([
    prisma.part.findMany({
      where,
      select: { id: true, code: true, name: true, color: true, isActive: true, categories: true, reorderLevel: true, sellingPrice: true, costPrice: true, createdAt: true, fits: { select: { brandId: true, deviceModelId: true }, orderBy: { sortOrder: 'asc' }, take: 1 } },
    }),
    branchId ? prisma.partStock.findMany({ where: { branchId }, select: { partId: true, quantity: true } }) : [],
    branchId ? prisma.branchHiddenPart.findMany({ where: { branchId }, select: { partId: true } }) : [],
  ]);
  const stockOf = new Map(stocks.map((s) => [s.partId, s.quantity]));
  const hidden = new Set(hiddenRows.map((h) => h.partId));
  const rows = slim
    .filter((p) => underLinks(p.categories, query.links))
    .map((p) => ({ ...p, price: p.sellingPrice.toNumber(), stock: stockOf.get(p.id) ?? 0, hidden: hidden.has(p.id) }))
    // Pieces the branch still holds count as stock even if it deleted the part from its lists.
    .map((p) => ({ ...p, listed: p.isActive && (!p.hidden || (!!stockPage && p.stock !== 0)) }));
  type SlimRow = (typeof rows)[number];

  const tabs: Partial<Record<PartCatalogueView, (p: SlimRow) => boolean>> = {
    all: (p) => p.listed,
    ...(branchId && {
      in: (p: SlimRow) => p.listed && p.stock > 0,
      low: (p: SlimRow) => p.listed && p.stock > 0 && p.stock <= p.reorderLevel,
      out: (p: SlimRow) => p.listed && p.stock <= 0,
    }),
    ...(stockPage && { need: (p: SlimRow) => p.listed && p.stock <= p.reorderLevel }),
    ...(manages && !stockPage && {
      nocat: (p: SlimRow) => p.listed && !p.categories.length,
      nocost: (p: SlimRow) => p.listed && p.costPrice === null,
      inactive: (p: SlimRow) => !p.isActive && !p.hidden,
    }),
    ...(hides && { hidden: (p: SlimRow) => p.isActive && p.hidden }),
  };
  const counts = Object.fromEntries(Object.entries(tabs).map(([k, test]) => [k, rows.filter(test).length])) as PartCatalogueDto['counts'];

  const byName = (a: SlimRow, b: SlimRow) => byText(a.name, b.name) || byText(a.color ?? '', b.color ?? '') || byText(a.code, b.code);
  const order: Record<PartCatalogueQuery['sort'], (a: SlimRow, b: SlimRow) => number> = {
    name: byName,
    code: (a, b) => byText(a.code, b.code),
    recent: (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || byName(a, b),
    stock: (a, b) => a.stock - b.stock || byName(a, b),
    'stock-desc': (a, b) => b.stock - a.stock || byName(a, b),
    price: (a, b) => a.price - b.price || byName(a, b),
    'price-desc': (a, b) => b.price - a.price || byName(a, b),
  };
  const matching = rows.filter(tabs[query.view] ?? tabs.all!).sort(order[query.sort]);
  // Each colour is a part of its own; the same name for the same (main) phone is listed as one group, placed where
  // its first colour falls in the chosen order.
  const groups = new Map<string, string[]>();
  for (const p of matching) {
    const key = [p.name.trim().replace(/\s+/g, ' ').toLowerCase(), p.fits[0]?.brandId ?? '', p.fits[0]?.deviceModelId ?? ''].join('|');
    groups.set(key, [...(groups.get(key) ?? []), p.id]);
  }
  // A page that no longer exists (filters changed, parts removed) falls back to the last one.
  const page = Math.min(query.page, Math.max(1, Math.ceil(groups.size / query.pageSize)));
  const shown = [...groups].slice((page - 1) * query.pageSize, page * query.pageSize).flatMap(([group, list]) => list.map((id) => ({ id, group })));
  const ids = shown.map((s) => s.id);
  const full = new Map((ids.length ? await prisma.part.findMany({ where: { id: { in: ids } }, select: partSelect }) : []).map((r) => [r.id, r]));
  return {
    items: shown.flatMap(({ id, group }) => {
      const r = full.get(id);
      return r ? [{ ...toPartDto(r), group, ...(!manages && { costPrice: null, branchSalePrice: null }), stock: branchId ? (stockOf.get(id) ?? 0) : null }] : [];
    }),
    total: matching.length,
    totalGroups: groups.size,
    page,
    pageSize: query.pageSize,
    counts,
    pieces: matching.reduce((s, p) => s + Math.max(0, p.stock), 0),
    value: roundMoney(matching.reduce((s, p) => s + Math.max(0, p.stock) * (p.costPrice?.toNumber() ?? 0), 0)),
  };
}
