import type { SalesOptionCreate, SalesOptionDto, SalesOptionType, SalesOptionUpdate } from '@msm/shared';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import { assertCan, audit, type Actor, type Tx } from './core.ts';

/** Records keep the text they were saved with, so a list can be changed or cleaned up without touching old bills. */

const same = (equals: string) => ({ equals, mode: 'insensitive' as const });

export async function listOptions(): Promise<SalesOptionDto[]> {
  const [rows, products] = await Promise.all([
    prisma.salesOption.findMany({ orderBy: [{ parent: 'asc' }, { name: 'asc' }] }),
    prisma.salesProduct.groupBy({ by: ['brand', 'model', 'color'], _count: { _all: true } }),
  ]);
  const counts = new Map<string, number>();
  const add = (key: string, n: number) => counts.set(key, (counts.get(key) ?? 0) + n);
  const key = (type: string, parent: string | null, name: string | null) => `${type}|${parent ?? ''}|${name ?? ''}`.toLowerCase();
  for (const p of products) {
    add(key('BRAND', '', p.brand), p._count._all);
    add(key('MODEL', p.brand, p.model), p._count._all);
    add(key('COLOUR', '', p.color), p._count._all);
  }
  return rows.map((r) => ({ ...r, type: r.type as SalesOptionType, used: ['BRAND', 'MODEL', 'COLOUR'].includes(r.type) ? (counts.get(key(r.type, r.parent, r.name)) ?? 0) : null }));
}

async function assertFree(type: string, parent: string, name: string, exceptId?: string) {
  const taken = await prisma.salesOption.findFirst({ where: { type, parent: same(parent), name: same(name), ...(exceptId && { id: { not: exceptId } }) }, select: { isActive: true } });
  if (taken) throw HttpError.badRequest('Invalid request', { name: [taken.isActive ? 'Already in the list' : 'Already in the list, but hidden. Show it again instead'] });
}

export async function createOption(data: SalesOptionCreate, actor: Actor) {
  assertCan(actor, 'masters');
  if (data.type === 'MODEL' && !(await prisma.salesOption.findFirst({ where: { type: 'BRAND', name: data.parent }, select: { id: true } }))) throw HttpError.badRequest('Invalid request', { parent: ['Select the brand'] });
  await assertFree(data.type, data.parent, data.name);
  return prisma.$transaction(async (tx) => {
    const row = await tx.salesOption.create({ data });
    await audit(tx, actor, null, 'list_item_added', 'sales_option', row.id, data);
    return { id: row.id };
  });
}

/** A new name for a brand, model or colour is also written on its products. */
export async function updateOption(id: string, data: SalesOptionUpdate, actor: Actor) {
  assertCan(actor, 'masters');
  const row = await prisma.salesOption.findUnique({ where: { id } });
  if (!row) throw HttpError.notFound('Not found in the list');
  const name = data.name ?? row.name;
  if (name !== row.name) await assertFree(row.type, row.parent, name, id);
  return prisma.$transaction(async (tx) => {
    await tx.salesOption.update({ where: { id }, data });
    let products = 0;
    if (name !== row.name) {
      if (row.type === 'BRAND') {
        await tx.salesOption.updateMany({ where: { type: 'MODEL', parent: row.name }, data: { parent: name } });
        products = (await tx.salesProduct.updateMany({ where: { brand: same(row.name) }, data: { brand: name } })).count;
      } else if (row.type === 'MODEL') products = (await tx.salesProduct.updateMany({ where: { brand: same(row.parent), model: same(row.name) }, data: { model: name } })).count;
      else if (row.type === 'COLOUR') products = (await tx.salesProduct.updateMany({ where: { color: same(row.name) }, data: { color: name } })).count;
    }
    await audit(tx, actor, null, 'list_item_changed', 'sales_option', id, { type: row.type, from: row.name, ...data, ...(products && { products }) });
    return { products };
  });
}

export async function deleteOption(id: string, actor: Actor) {
  assertCan(actor, 'masters');
  const row = (await listOptions()).find((o) => o.id === id);
  if (!row) throw HttpError.notFound('Not found in the list');
  if (row.used) throw HttpError.conflict(`${row.name} is used on ${row.used} product${row.used === 1 ? '' : 's'}. Hide it instead`);
  await prisma.$transaction(async (tx) => {
    if (row.type === 'BRAND') await tx.salesOption.deleteMany({ where: { type: 'MODEL', parent: row.name } });
    await tx.salesOption.delete({ where: { id } });
    await audit(tx, actor, null, 'list_item_deleted', 'sales_option', id, { type: row.type, name: row.name });
  });
}

/** A brand, model or colour typed on a product joins the lists, so the next person can pick it. */
export async function rememberOptions(tx: Tx, p: { brand?: string | null; model?: string | null; color?: string | null }) {
  const keep = async (type: SalesOptionType, parent: string, name?: string | null) => {
    if (!name) return '';
    const found = await tx.salesOption.findFirst({ where: { type, parent: same(parent), name: same(name) }, select: { name: true } });
    if (found) return found.name;
    await tx.salesOption.createMany({ data: [{ type, parent, name }], skipDuplicates: true });
    return name;
  };
  const brand = await keep('BRAND', '', p.brand);
  if (brand) await keep('MODEL', brand, p.model);
  await keep('COLOUR', '', p.color);
}
