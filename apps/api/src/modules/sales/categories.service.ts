import { randomBytes } from 'node:crypto';
import { BUILT_IN_CATEGORIES, IMEI_CATEGORY_PREFIX, QUANTITY_CATEGORY_PREFIX, tracksImei, type SalesCategoryCreate, type SalesCategoryDto, type SalesCategoryUpdate } from '@msm/shared';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import { assertCan, audit, type Actor } from './core.ts';
import { DEFAULTS, salesSettings } from './settings.service.ts';

const order = [{ sortOrder: 'asc' }, { name: 'asc' }] as const;

export async function listCategories(): Promise<SalesCategoryDto[]> {
  const [rows, stock] = await Promise.all([
    prisma.salesCategory.findMany({ include: { _count: { select: { products: true, subcategories: true } } }, orderBy: [...order] }),
    prisma.salesProduct.findMany({ where: { stocks: { some: { quantity: { gt: 0 } } } }, distinct: ['category'], select: { category: true } }),
  ]);
  const held = new Set(stock.map((s) => s.category));
  return rows.map((r) => ({
    key: r.key, name: r.name, isActive: r.isActive, imei: tracksImei(r.key), products: r._count.products, hasStock: held.has(r.key),
    canDelete: !BUILT_IN_CATEGORIES.includes(r.key) && !r._count.products && !r._count.subcategories,
  }));
}

/** Names for reports; a key without a name (never expected) is shown as it is. */
export async function categoryNames() {
  const names = new Map((await prisma.salesCategory.findMany({ select: { key: true, name: true } })).map((c) => [c.key, c.name]));
  return (key: string) => names.get(key) ?? key;
}

/** A product or subcategory can only go into a category that is in use. */
export async function assertCategory(key: string) {
  const row = await prisma.salesCategory.findUnique({ where: { key }, select: { isActive: true } });
  if (!row?.isActive) throw HttpError.badRequest('Invalid request', { category: ['Select a category'] });
}

async function assertFreeName(name: string, exceptKey?: string) {
  const taken = await prisma.salesCategory.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptKey && { key: { not: exceptKey } }) }, select: { isActive: true } });
  if (taken) throw HttpError.badRequest('Invalid request', { name: [taken.isActive ? 'This category already exists' : 'This category exists but is hidden. Show it again instead'] });
}

export async function createCategory({ name, imei, ...defaults }: SalesCategoryCreate, actor: Actor) {
  assertCan(actor, 'masters');
  await assertFreeName(name);
  const key = `${imei ? IMEI_CATEGORY_PREFIX : QUANTITY_CATEGORY_PREFIX}${randomBytes(5).toString('hex').toUpperCase()}`;
  return prisma.$transaction(async (tx) => {
    // After the last added one, before "Other".
    const last = await tx.salesCategory.aggregate({ where: { sortOrder: { lt: 1000 } }, _max: { sortOrder: true } });
    await tx.salesCategory.create({ data: { key, name, sortOrder: Math.min(999, (last._max.sortOrder ?? 0) + 1) } });
    const categoryDefaults = { ...(await salesSettings()).categoryDefaults, [key]: { gstRate: defaults.gstRate, hsnCode: defaults.hsnCode ?? null, warranty: defaults.warranty ?? null, warrantyTerms: null } };
    await tx.salesSettings.upsert({ where: { id: 'default' }, create: { id: 'default', ...DEFAULTS, categoryDefaults }, update: { categoryDefaults } });
    await audit(tx, actor, null, 'category_added', 'sales_category', key, { name, tracked: imei ? 'by IMEI' : 'by quantity', gstRate: defaults.gstRate });
    return { key };
  });
}

export async function updateCategory(key: string, data: SalesCategoryUpdate, actor: Actor) {
  assertCan(actor, 'masters');
  const row = (await listCategories()).find((c) => c.key === key);
  if (!row) throw HttpError.notFound('Category not found');
  if (data.name && data.name !== row.name) await assertFreeName(data.name, key);
  if (data.isActive === false) {
    // Old phones taken in exchange always go into this category.
    if (key === 'MOBILE') throw HttpError.conflict(`${row.name} is always needed and cannot be hidden`);
    if (row.hasStock) throw HttpError.conflict(`${row.name} still has stock, so it cannot be hidden`);
  }
  await prisma.$transaction(async (tx) => {
    await tx.salesCategory.update({ where: { key }, data });
    await audit(tx, actor, null, 'category_changed', 'sales_category', key, { from: row.name, ...data });
  });
}

export async function deleteCategory(key: string, actor: Actor) {
  assertCan(actor, 'masters');
  const row = (await listCategories()).find((c) => c.key === key);
  if (!row) throw HttpError.notFound('Category not found');
  if (!row.canDelete) throw HttpError.conflict(`${row.name} is used, so it cannot be deleted. Hide it instead`);
  await prisma.$transaction(async (tx) => {
    await tx.salesCategory.delete({ where: { key } });
    await audit(tx, actor, null, 'category_deleted', 'sales_category', key, { name: row.name });
  });
}
