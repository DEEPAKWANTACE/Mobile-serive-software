import {
  tracksImei,
  salesImportRowSchema,
  type SalesCategory,
  type SalesCondition,
  type SalesImportData,
  type SalesImportResult,
  type SalesImportRow,
  type SalesPhoneData,
  type SalesProductCreateData,
  type SalesProductDto,
  type SalesProductPage,
  type SalesProductQuery,
  type SalesProductUpdateData,
  type SalesSubcategoryDto,
} from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import { addPhones, assertCan, audit, imeisInStock, moveStock, nextNumber, pieceCost, recordCost, searchWords, seesCost, sum, viewBranch, workBranch, type Tx, type Actor } from './core.ts';
import { assertCategory, categoryNames } from './categories.service.ts';
import { rememberOptions } from './options.service.ts';
import { defaultsOf, salesSettings } from './settings.service.ts';

// ─── Subcategories ──────────────────────────────────────────────────────────

export async function listSubcategories(): Promise<SalesSubcategoryDto[]> {
  const rows = await prisma.salesSubcategory.findMany({ include: { _count: { select: { products: true } } }, orderBy: [{ category: 'asc' }, { name: 'asc' }] });
  return rows.map(({ _count, ...r }) => ({ ...r, productCount: _count.products }));
}

async function assertFreeSubcategory(category: SalesCategory, name: string, exceptId?: string) {
  const taken = await prisma.salesSubcategory.findFirst({ where: { category, name: { equals: name, mode: 'insensitive' }, ...(exceptId && { id: { not: exceptId } }) }, select: { id: true } });
  if (taken) throw HttpError.badRequest('Invalid request', { name: ['This subcategory already exists'] });
}

export async function createSubcategory(data: { category: SalesCategory; name: string }, actor: Actor) {
  assertCan(actor, 'manageProducts');
  await assertCategory(data.category);
  await assertFreeSubcategory(data.category, data.name);
  return prisma.$transaction(async (tx) => {
    const row = await tx.salesSubcategory.create({ data });
    await audit(tx, actor, null, 'subcategory_created', 'sales_subcategory', row.id, data);
    return row;
  });
}

export async function updateSubcategory(id: string, data: { name?: string; isActive?: boolean }, actor: Actor) {
  assertCan(actor, 'manageProducts');
  const row = await prisma.salesSubcategory.findUnique({ where: { id } });
  if (!row) throw HttpError.notFound('Subcategory not found');
  if (data.name) await assertFreeSubcategory(row.category, data.name, id);
  await prisma.$transaction(async (tx) => {
    await tx.salesSubcategory.update({ where: { id }, data });
    await audit(tx, actor, null, 'subcategory_updated', 'sales_subcategory', id, { from: row.name, ...data });
  });
}

// ─── Products ───────────────────────────────────────────────────────────────

export const productSelect = {
  id: true, code: true, name: true, category: true, brand: true, model: true, color: true, condition: true, hsnCode: true, gstRate: true,
  taxInclusive: true, sellingPrice: true, warranty: true, reorderLevel: true, isActive: true, latestCost: true, averageCost: true,
  subcategory: { select: { id: true, name: true } },
} satisfies Prisma.SalesProductSelect;
type ProductRow = Prisma.SalesProductGetPayload<{ select: typeof productSelect }>;

export const toProductDto = ({ latestCost, averageCost, gstRate, sellingPrice, ...p }: ProductRow, stock: number, cost: boolean, method: string): SalesProductDto => ({
  ...p,
  gstRate: gstRate.toNumber(),
  sellingPrice: sellingPrice.toNumber(),
  stock,
  cost: cost ? pieceCost({ latestCost, averageCost }, method) : null,
});

/** Products matching every word in code, name, brand, model, colour or subcategory (or an IMEI in stock). */
export function productSearch(search?: string): Prisma.SalesProductWhereInput[] {
  return searchWords(search).map((w) => {
    const has = { contains: w, mode: 'insensitive' as const };
    return {
      OR: [
        { code: has }, { name: has }, { brand: has }, { model: has }, { color: has }, { subcategory: { name: has } },
        ...(/^\d{4,15}$/.test(w) ? [{ units: { some: { activeImei: { not: null }, OR: [{ imei1: { contains: w } }, { imei2: { contains: w } }] } } }] : []),
      ],
    };
  });
}

/** Pieces held per product (at one branch or everywhere). */
export async function stockMap(branchId?: string, productIds?: string[]) {
  const rows = await prisma.salesStock.groupBy({
    by: ['productId'],
    where: { ...(branchId && { branchId }), ...(productIds && { productId: { in: productIds } }) },
    _sum: { quantity: true },
  });
  return new Map(rows.map((r) => [r.productId, r._sum.quantity ?? 0]));
}

export async function listProducts(q: SalesProductQuery, actor: Actor): Promise<SalesProductPage> {
  const branchId = viewBranch(actor, q.branchId);
  const cost = seesCost(actor);
  const { costMethod } = await salesSettings();
  const [rows, stock, phoneValue] = await Promise.all([
    prisma.salesProduct.findMany({
      where: {
        AND: productSearch(q.search),
        ...(q.category && { category: q.category }),
        ...(q.subcategoryId && { subcategoryId: q.subcategoryId }),
        ...(q.condition && { condition: q.condition }),
        ...(q.isActive !== undefined && { isActive: q.isActive }),
      },
      select: productSelect,
      orderBy: [{ category: 'asc' }, { name: 'asc' }, { code: 'asc' }],
    }),
    stockMap(branchId),
    // Each phone has its own cost.
    prisma.salesUnit.groupBy({ by: ['productId'], where: { status: 'IN_STOCK', ...(branchId && { branchId }) }, _sum: { cost: true } }),
  ]);
  const phoneCost = new Map(phoneValue.map((r) => [r.productId, r._sum.cost?.toNumber() ?? 0]));
  const all = rows
    .map((r) => toProductDto(r, stock.get(r.id) ?? 0, cost, costMethod))
    .filter((p) => !q.stock || (q.stock === 'IN' ? p.stock > 0 : q.stock === 'OUT' ? p.stock === 0 : p.stock <= p.reorderLevel));
  return {
    items: all.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
    total: all.length,
    page: q.page,
    pageSize: q.pageSize,
    totals: {
      pieces: all.reduce((s, p) => s + p.stock, 0),
      saleValue: sum(all.map((p) => p.stock * p.sellingPrice)),
      costValue: cost ? sum(all.map((p) => phoneCost.get(p.id) ?? p.stock * (p.cost ?? 0))) : null,
    },
  };
}

/** Brands and models already used, for the type-ahead boxes and filters. */
export async function listNames() {
  const rows = await prisma.salesProduct.findMany({ where: { brand: { not: null } }, distinct: ['brand', 'model'], select: { brand: true, model: true }, orderBy: [{ brand: 'asc' }, { model: 'asc' }] });
  return { brands: [...new Set(rows.map((r) => r.brand!))], models: rows.filter((r) => r.model).map((r) => ({ brand: r.brand!, model: r.model! })) };
}

/** MOB-0001, ACC-0001…; an added category uses the first letters of its name. */
const CODE_PREFIX: Record<string, string> = { MOBILE: 'MOB', ACCESSORY: 'ACC', OTHER: 'OTH' };
async function freeCode(tx: Tx, category: SalesCategory, condition: SalesCondition) {
  const prefix = condition === 'USED' ? 'OLD' : (CODE_PREFIX[category] ?? ((await categoryNames())(category).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3) || 'PRD'));
  for (;;) {
    const code = `${prefix}-${String(await nextNumber(tx, `CODE:${prefix}`)).padStart(4, '0')}`;
    if (!(await tx.salesProduct.findUnique({ where: { code }, select: { id: true } }))) return code;
  }
}

async function assertSubcategory(category: SalesCategory, id?: string | null) {
  if (!id) return;
  const row = await prisma.salesSubcategory.findUnique({ where: { id }, select: { category: true } });
  if (row?.category !== category) throw HttpError.badRequest('Invalid request', { subcategoryId: ['Select a subcategory of this category'] });
}

const duplicateCode = () => HttpError.badRequest('Invalid request', { code: ['This part code is already used'] });

export async function createProduct({ code, ...data }: SalesProductCreateData, actor: Actor) {
  assertCan(actor, 'manageProducts');
  await assertCategory(data.category);
  await assertSubcategory(data.category, data.subcategoryId);
  if (code && (await prisma.salesProduct.findUnique({ where: { code }, select: { id: true } }))) throw duplicateCode();
  return prisma.$transaction(async (tx) => {
    const row = await tx.salesProduct.create({ data: { ...data, code: code || (await freeCode(tx, data.category, data.condition)) }, select: productSelect });
    await rememberOptions(tx, data);
    await audit(tx, actor, null, 'product_created', 'sales_product', row.id, { code: row.code, name: row.name, sellingPrice: data.sellingPrice });
    return toProductDto(row, 0, true, 'LATEST');
  });
}

export async function updateProduct(id: string, data: SalesProductUpdateData, actor: Actor) {
  assertCan(actor, 'manageProducts');
  const before = await prisma.salesProduct.findUnique({ where: { id }, include: { _count: { select: { movements: true } }, stocks: { select: { quantity: true } } } });
  if (!before) throw HttpError.notFound('Product not found');
  const category = data.category ?? before.category;
  if (category !== before.category && before._count.movements) throw HttpError.badRequest('Invalid request', { category: ['This product already has stock records, so its category is fixed'] });
  if (category !== before.category) await assertCategory(category);
  if (data.subcategoryId || data.category) await assertSubcategory(category, data.subcategoryId === undefined ? before.subcategoryId : data.subcategoryId);
  if (data.isActive === false && before.stocks.some((s) => s.quantity > 0)) throw HttpError.conflict(`${before.name} still has stock`);
  if (data.code && data.code !== before.code && (await prisma.salesProduct.findUnique({ where: { code: data.code }, select: { id: true } }))) throw duplicateCode();
  await prisma.$transaction(async (tx) => {
    await tx.salesProduct.update({ where: { id }, data });
    await rememberOptions(tx, { brand: before.brand, ...data });
    await audit(tx, actor, null, 'product_updated', 'sales_product', id, {
      code: before.code,
      ...(data.sellingPrice !== undefined && data.sellingPrice !== before.sellingPrice.toNumber() && { sellingPrice: { from: before.sellingPrice.toNumber(), to: data.sellingPrice } }),
      fields: Object.keys(data),
    });
  });
}

/** The second-hand product an exchanged phone is kept under; created the first time that model comes in. */
export async function usedPhoneProduct(tx: Tx, brand: string, model: string) {
  const same = (equals: string) => ({ equals, mode: 'insensitive' as const });
  const found = await tx.salesProduct.findFirst({ where: { category: 'MOBILE', condition: 'USED', isActive: true, brand: same(brand), model: same(model) }, select: { id: true, name: true } });
  if (found) return found;
  const settings = await salesSettings();
  const defaults = defaultsOf(settings, 'MOBILE');
  await rememberOptions(tx, { brand, model });
  return tx.salesProduct.create({
    data: {
      code: await freeCode(tx, 'MOBILE', 'USED'), name: `${brand} ${model} (second-hand)`, category: 'MOBILE', condition: 'USED', brand, model,
      hsnCode: defaults.hsnCode, gstRate: defaults.gstRate, taxInclusive: settings.taxInclusive,
    },
    select: { id: true, name: true },
  });
}

// ─── Opening stock from Excel ───────────────────────────────────────────────

type Group = { first: SalesImportRow; productId: string | null; category: SalesCategory; quantity: number; value: number; phones: (SalesPhoneData & { cost: number })[]; sellingPrice: number | null };

/** Checks every row first; saves all of them, or none when any row has a mistake. */
export async function importStock(data: SalesImportData, actor: Actor): Promise<SalesImportResult> {
  assertCan(actor, 'adjustStock');
  const branchId = await workBranch(actor, data.branchId);
  const mayCreate = actor.can.has('manageProducts');
  const errors: SalesImportResult['errors'] = [];
  // Row 1 of the sheet is the heading.
  const fail = (index: number, message: string) => errors.push({ row: index + 2, message });

  const rows: { index: number; row: SalesImportRow }[] = [];
  data.rows.forEach((raw, index) => {
    const r = salesImportRowSchema.safeParse(raw);
    if (r.success) rows.push({ index, row: r.data });
    else fail(index, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  });

  const known = new Map(
    (await prisma.salesProduct.findMany({ where: { code: { in: rows.map((r) => r.row.code) } }, select: { id: true, code: true, category: true, isActive: true } })).map((p) => [p.code, p]),
  );
  const inStock = new Set(await imeisInStock(prisma, rows.flatMap(({ row }) => [row.imei1, row.imei2].filter((v): v is string => !!v))));
  const active = await prisma.salesCategory.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } });
  /** By its name in the sheet; "mobiles", "acc" and the like still mean the first three. */
  const categoryOf = (text?: string | null) => {
    if (!text) return undefined;
    const t = text.toLowerCase();
    const named = active.find((c) => c.name.toLowerCase() === t || c.key.toLowerCase() === t);
    const short = /^mob|phone/.test(t) ? 'MOBILE' : /^acc/.test(t) ? 'ACCESSORY' : /^oth/.test(t) ? 'OTHER' : undefined;
    return named?.key ?? active.find((c) => c.key === short)?.key;
  };
  const seen = new Set<string>();
  const groups = new Map<string, Group>();

  for (const { index, row } of rows) {
    const product = known.get(row.code);
    let group = groups.get(row.code);
    if (!group) {
      const category = product?.category ?? categoryOf(row.category);
      if (!product && !mayCreate) { fail(index, `Part code ${row.code} is not in the product list`); continue; }
      if (product && !product.isActive) { fail(index, `${row.code} is switched off in the product list`); continue; }
      if (!category) { fail(index, `category: ${active.map((c) => c.name).join(', ')}`); continue; }
      if (!product && !row.name) { fail(index, 'name: Enter the product name'); continue; }
      group = { first: row, productId: product?.id ?? null, category, quantity: 0, value: 0, phones: [], sellingPrice: null };
      groups.set(row.code, group);
    }
    if (row.sellingPrice != null) group.sellingPrice = row.sellingPrice;
    // Without a cost the whole selling price would count as profit.
    if ((row.quantity > 0 || row.imei1) && !row.purchaseRate) { fail(index, 'purchaseRate: Enter the purchase rate'); continue; }
    if (tracksImei(group.category)) {
      if (!row.imei1) {
        if (row.quantity > 0) fail(index, 'imei1: One row per phone, with its IMEI');
        continue;
      }
      if (row.quantity > 1) { fail(index, 'quantity: One row per phone'); continue; }
      const imeis = [row.imei1, row.imei2].filter((v): v is string => !!v);
      const repeated = imeis.find((i, n) => seen.has(i) || imeis.indexOf(i) !== n);
      const held = imeis.find((i) => inStock.has(i));
      if (repeated) { fail(index, `IMEI ${repeated} is in the file twice`); continue; }
      if (held) { fail(index, `IMEI ${held} is already in stock`); continue; }
      imeis.forEach((i) => seen.add(i));
      // Second-hand phones are priced one by one.
      group.phones.push({ imei1: row.imei1, imei2: row.imei2 ?? null, sellingPrice: row.condition === 'USED' && row.sellingPrice ? row.sellingPrice : null, cost: row.purchaseRate });
      group.quantity += 1;
      group.value += row.purchaseRate;
    } else {
      group.quantity += row.quantity;
      group.value += row.quantity * row.purchaseRate;
    }
  }

  const result = { newProducts: [...groups.values()].filter((g) => !g.productId).length, pieces: [...groups.values()].reduce((s, g) => s + g.quantity, 0) };
  if (errors.length || data.dryRun) return { errors: errors.sort((a, b) => a.row - b.row), ...result, saved: false };

  const settings = await salesSettings();
  await prisma.$transaction(
    async (tx) => {
      const subcategories = new Map((await tx.salesSubcategory.findMany()).map((s) => [`${s.category}|${s.name.toLowerCase()}`, s.id]));
      for (const g of groups.values()) {
        const r = g.first;
        const defaults = defaultsOf(settings, g.category);
        let productId = g.productId;
        if (!productId) {
          let subcategoryId: string | null = null;
          if (r.subcategory) {
            const key = `${g.category}|${r.subcategory.toLowerCase()}`;
            subcategoryId = subcategories.get(key) ?? (await tx.salesSubcategory.create({ data: { category: g.category, name: r.subcategory } })).id;
            subcategories.set(key, subcategoryId);
          }
          const created = await tx.salesProduct.create({
            data: {
              code: r.code, name: r.name!, category: g.category, subcategoryId, brand: r.brand ?? null, model: r.model ?? null, color: r.color ?? null,
              condition: r.condition ?? 'NEW', hsnCode: r.hsnCode ?? defaults.hsnCode, gstRate: r.gstRate ?? defaults.gstRate, taxInclusive: settings.taxInclusive,
              sellingPrice: g.sellingPrice ?? 0, warranty: r.warranty ?? defaults.warranty,
            },
          });
          productId = created.id;
          await rememberOptions(tx, r);
        } else if (g.sellingPrice !== null && mayCreate) {
          await tx.salesProduct.update({ where: { id: productId }, data: { sellingPrice: g.sellingPrice } });
        }
        if (!g.quantity) continue;
        const cost = sum([g.value / g.quantity]);
        await recordCost(tx, productId, g.quantity, cost);
        if (g.phones.length) await addPhones(tx, { productId, branchId, phones: g.phones, cost });
        await moveStock(tx, { productId, branchId, type: 'OPENING', quantity: g.quantity, unitCost: cost, imeis: g.phones.map((p) => p.imei1), reference: 'Excel', actorId: actor.sub });
      }
      await audit(tx, actor, branchId, 'stock_imported', 'sales_stock', branchId, { rows: data.rows.length, ...result });
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
  return { errors: [], ...result, saved: true };
}
