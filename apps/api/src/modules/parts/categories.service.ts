import { linkKey, linkLabel, parseLink, ROLES, type CategoryQuery, type CategoryUsageDto, type PartCategoryDto, type PartCategoryLink } from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { assertBranchAccess } from '../../lib/access.ts';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { recordAudit } from '../audit/audit.service.ts';

/**
 * Part categories / subcategories. Parts store the names as text (a part may be listed under several, or none);
 * this master list lets managers and store keepers create entries before any part uses them, and rename or remove
 * them in one place.
 */

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();

/** Does this link fall under the category (or the subcategory of `parent`) being changed? */
const matches = (l: PartCategoryLink, name: string, parent?: string) =>
  parent ? same(l.category, parent) && same(l.subcategory, name) : same(l.category, name);

/** Saves a part's new list of links, keeping the main category / subcategory in step with the first one. */
async function saveLinks(tx: Prisma.TransactionClient, id: string, links: PartCategoryLink[]) {
  const seen = new Set<string>();
  const unique = links.filter((l) => {
    const k = linkKey(l).toLowerCase();
    return !seen.has(k) && seen.add(k);
  });
  await tx.part.update({
    where: { id },
    data: { categories: unique.map(linkKey), category: unique[0]?.category ?? null, subcategory: unique[0]?.subcategory ?? null },
  });
}

/** Parts of `branchId`'s own list that are listed under the category / subcategory. */
async function partsUnder(db: Prisma.TransactionClient | typeof prisma, branchId: string | null, name: string, parent?: string) {
  // Narrow in SQL by the main category or any link starting with the category name, then check each link exactly.
  const head = parent ?? name;
  const rows = await db.part.findMany({
    where: { branchId, OR: [{ category: { equals: head, mode: 'insensitive' } }, { categories: { isEmpty: false } }] },
    select: { id: true, code: true, name: true, color: true, categories: true, brand: { select: { name: true } }, deviceModel: { select: { name: true } } },
    orderBy: { code: 'asc' },
  });
  return rows
    .map((r) => ({ ...r, links: r.categories.map(parseLink) }))
    .filter((r) => r.links.some((l) => matches(l, name, parent)));
}

function writeBranch(actor: Actor, requested?: string | null) {
  if (actor.role === ROLES.SUPER_ADMIN) return requested ?? null;
  if ((actor.role === ROLES.BRANCH_MANAGER || actor.role === ROLES.STOREKEEPER) && actor.branchId) return actor.branchId;
  throw HttpError.forbidden('Only Super Admin, Branch Manager or Store Keeper can manage categories');
}

export async function list(query: CategoryQuery, actor: Actor): Promise<PartCategoryDto[]> {
  const branchId = actor.branchId ?? query.branchId;
  // A branch keeps its own copy of the categories (copied from the shared list when the branch was made), so it
  // sees only its own entries; shared parts still count towards the names they use.
  const branchMode = !!branchId && query.scope !== 'global';
  const masterScope = branchMode ? { branchId } : { branchId: null };
  const partScope = branchMode ? { OR: [{ branchId: null }, { branchId }] } : { branchId: null };
  const [used, master] = await Promise.all([
    prisma.part.findMany({ where: { ...partScope, categories: { isEmpty: false } }, select: { branchId: true, categories: true } }),
    prisma.partCategory.findMany({ where: masterScope, select: { id: true, name: true, parentId: true } }),
  ]);
  const tree = new Map<string, { count: number; subs: Map<string, number> }>();
  const cat = (name: string) => tree.get(name) ?? tree.set(name, { count: 0, subs: new Map() }).get(name)!;
  const byId = new Map(master.map((m) => [m.id, m]));
  for (const m of master) {
    if (!m.parentId) cat(m.name);
  }
  for (const m of master) {
    if (m.parentId) {
      const parent = byId.get(m.parentId);
      if (parent) {
        const c = cat(parent.name);
        if (!c.subs.has(m.name)) c.subs.set(m.name, 0);
      }
    }
  }
  for (const part of used) {
    // In a branch, names used only by shared parts are not added back once the branch removed them.
    const own = !branchMode || part.branchId !== null;
    const counted = new Set<string>();
    for (const l of part.categories.map(parseLink)) {
      if (!l.category || (!own && !tree.has(l.category))) continue;
      const c = cat(l.category);
      // A part listed twice under one category (two subcategories) counts once for the category.
      if (!counted.has(l.category)) {
        c.count += 1;
        counted.add(l.category);
      }
      if (l.subcategory && (own || c.subs.has(l.subcategory))) c.subs.set(l.subcategory, (c.subs.get(l.subcategory) ?? 0) + 1);
    }
  }
  return [...tree]
    .map(([name, v]) => ({ name, count: v.count, subcategories: [...v.subs].map(([n, count]) => ({ name: n, count })).sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Give a new branch its own copy of the shared categories (master list plus names used by shared parts). */
export async function copySharedToBranch(tx: Prisma.TransactionClient, branchId: string) {
  const [master, used] = await Promise.all([
    tx.partCategory.findMany({ where: { branchId: null }, select: { id: true, name: true, parentId: true } }),
    tx.part.findMany({ where: { branchId: null, category: { not: null } }, distinct: ['category', 'subcategory'], select: { category: true, subcategory: true } }),
  ]);
  const tree = new Map<string, Set<string>>();
  const add = (c: string, s?: string | null) => {
    const key = [...tree.keys()].find((k) => k.toLowerCase() === c.toLowerCase()) ?? c;
    const subs = tree.get(key) ?? tree.set(key, new Set()).get(key)!;
    if (s && ![...subs].some((x) => x.toLowerCase() === s.toLowerCase())) subs.add(s);
  };
  const byId = new Map(master.map((m) => [m.id, m]));
  for (const m of master) if (!m.parentId) add(m.name);
  for (const m of master) if (m.parentId && byId.get(m.parentId)) add(byId.get(m.parentId)!.name, m.name);
  for (const u of used) if (u.category?.trim()) add(u.category, u.subcategory?.trim() || null);
  for (const [name, subs] of tree) {
    const parent = await tx.partCategory.create({ data: { branchId, name }, select: { id: true } });
    if (subs.size) await tx.partCategory.createMany({ data: [...subs].map((s) => ({ branchId, name: s, parentId: parent.id })) });
  }
}

export async function create(data: { name: string; parent?: string; branchId?: string | null }, actor: Actor) {
  const branchId = writeBranch(actor, data.branchId);
  await prisma.$transaction(async (tx) => {
    let parent = data.parent ? await tx.partCategory.findFirst({ where: { branchId, name: data.parent, parentId: null } }) : null;
    if (data.parent && !parent) parent = await tx.partCategory.create({ data: { branchId, name: data.parent } });
    const exists = await tx.partCategory.findFirst({ where: { branchId, name: { equals: data.name, mode: 'insensitive' }, parentId: parent?.id ?? null } });
    if (exists) throw HttpError.conflict(`${data.parent ? 'Subcategory' : 'Category'} “${data.name}” already exists`);
    const row = await tx.partCategory.create({ data: { branchId, name: data.name, parentId: parent?.id ?? null } });
    await recordAudit({ actorId: actor.sub, action: 'part_category.created', entityType: 'part_category', entityId: row.id, branchId, metadata: { name: data.name, parent: data.parent ?? null }, ip: actor.ip }, tx);
  });
}

export async function rename(data: { from: string; to: string; parent?: string; branchId?: string | null }, actor: Actor) {
  const branchId = writeBranch(actor, data.branchId);
  if (branchId) assertBranchAccess(actor, branchId);
  await prisma.$transaction(async (tx) => {
    const affected = await partsUnder(tx, branchId, data.from, data.parent);
    for (const p of affected) {
      const links = p.links.map((l) => {
        if (!matches(l, data.from, data.parent)) return l;
        return data.parent ? { ...l, subcategory: data.to } : { ...l, category: data.to };
      });
      await saveLinks(tx, p.id, links);
    }
    const parts = affected.length;
    if (data.parent) {
      const parent = await tx.partCategory.findFirst({ where: { branchId, name: data.parent, parentId: null }, select: { id: true } });
      if (parent) await tx.partCategory.updateMany({ where: { branchId, parentId: parent.id, name: data.from }, data: { name: data.to } });
    } else {
      await tx.partCategory.updateMany({ where: { branchId, parentId: null, name: data.from }, data: { name: data.to } });
    }
    await recordAudit({ actorId: actor.sub, action: 'part_category.renamed', entityType: 'part_category', entityId: data.from, branchId, metadata: { ...data, partsUpdated: parts }, ip: actor.ip }, tx);
  });
}

/** Parts listed under a category / subcategory, shown before it is removed. */
export async function usage(query: { name: string; parent?: string; branchId?: string }, actor: Actor): Promise<CategoryUsageDto[]> {
  const branchId = writeBranch(actor, query.branchId);
  const rows = await partsUnder(prisma, branchId, query.name, query.parent);
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    color: r.color,
    brand: r.brand?.name ?? null,
    model: r.deviceModel?.name ?? null,
    otherCategories: r.links.filter((l) => !matches(l, query.name, query.parent)).map(linkLabel),
  }));
}

/**
 * Removes a category / subcategory. Parts listed under it are moved to `moveTo`, or else just lose that
 * category (keeping any others; a part left with none has no category).
 */
export async function remove(
  data: { name: string; parent?: string; branchId?: string | null; moveTo?: { category: string; subcategory?: string } },
  actor: Actor,
) {
  const branchId = writeBranch(actor, data.branchId);
  if (data.moveTo && matches({ category: data.moveTo.category, subcategory: data.moveTo.subcategory ?? null }, data.name, data.parent)) {
    throw HttpError.badRequest('Invalid request', { moveTo: ['Pick a different category to move the parts to'] });
  }
  await prisma.$transaction(async (tx) => {
    const affected = await partsUnder(tx, branchId, data.name, data.parent);
    for (const p of affected) {
      const links: PartCategoryLink[] = [];
      for (const l of p.links) {
        if (!matches(l, data.name, data.parent)) links.push(l);
        // Removing a main category moves its subcategory links too, keeping the subcategory name when moving.
        else if (data.moveTo) links.push({ category: data.moveTo.category, subcategory: data.moveTo.subcategory ?? (data.parent ? null : l.subcategory) });
      }
      await saveLinks(tx, p.id, links);
    }
    if (data.moveTo) {
      // Make sure the target exists in the list.
      let target = await tx.partCategory.findFirst({ where: { branchId, parentId: null, name: { equals: data.moveTo.category, mode: 'insensitive' } }, select: { id: true } });
      target ??= await tx.partCategory.create({ data: { branchId, name: data.moveTo.category }, select: { id: true } });
      if (data.moveTo.subcategory) {
        const sub = await tx.partCategory.findFirst({ where: { branchId, parentId: target.id, name: { equals: data.moveTo.subcategory, mode: 'insensitive' } }, select: { id: true } });
        if (!sub) await tx.partCategory.create({ data: { branchId, name: data.moveTo.subcategory, parentId: target.id } });
      }
    }
    if (data.parent) {
      const parent = await tx.partCategory.findFirst({ where: { branchId, name: data.parent, parentId: null }, select: { id: true } });
      if (parent) await tx.partCategory.deleteMany({ where: { branchId, parentId: parent.id, name: data.name } });
    } else {
      const cat = await tx.partCategory.findFirst({ where: { branchId, name: data.name, parentId: null }, select: { id: true } });
      if (cat) {
        await tx.partCategory.deleteMany({ where: { parentId: cat.id } });
        await tx.partCategory.delete({ where: { id: cat.id } });
      }
    }
    await recordAudit({ actorId: actor.sub, action: 'part_category.deleted', entityType: 'part_category', entityId: data.name, branchId, metadata: { ...data, partsChanged: affected.length }, ip: actor.ip }, tx);
  });
}
