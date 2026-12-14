import type { Prisma } from '../../generated/prisma/client.ts';
import { HttpError } from '../../lib/http-error.ts';

/**
 * Every branch keeps its own copy of a branch part (same code, own stock). Stock that moves between branches leaves
 * the sender's copy and arrives on the receiver's copy; these helpers find the right one.
 */

type Db = Prisma.TransactionClient;

/** The branch's own parts list: its own and the shared ones it has not deleted, plus anything else it really holds. */
export const branchPartsWhere = (branchId: string): Prisma.PartWhereInput => ({
  OR: [{ branchId }, { branchId: null, hiddenIn: { none: { branchId } } }, { stocks: { some: { branchId, quantity: { not: 0 } } } }],
});

const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function pairs(s: string) {
  const out = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) out.set(s.slice(i, i + 2), (out.get(s.slice(i, i + 2)) ?? 0) + 1);
  return out;
}

/**
 * Codes can be typed by hand, so two branches may use one code for different parts. The names must be (nearly) the
 * same, so a corrected spelling ("BORD" / "BOARD") still matches, and two different colours never do.
 */
export function sameProduct(a: { name: string; color: string | null }, b: { name: string; color: string | null }) {
  if (a.color && b.color && letters(a.color) !== letters(b.color)) return false;
  const [x, y] = [letters(a.name), letters(b.name)];
  if (x === y) return true;
  const [px, py] = [pairs(x), pairs(y)];
  let shared = 0;
  for (const [k, n] of px) shared += Math.min(n, py.get(k) ?? 0);
  return (2 * shared) / Math.max(1, x.length + y.length - 2) >= 0.7;
}

/** The copy of this part that belongs to `branchId` (a shared part is its own copy everywhere); null when it has none. */
export async function ownCopy(db: Db, partId: string, branchId: string): Promise<string | null> {
  const part = await db.part.findUniqueOrThrow({ where: { id: partId }, select: { branchId: true, code: true, name: true, color: true } });
  if (part.branchId === null || part.branchId === branchId) return partId;
  const own = await db.part.findUnique({ where: { branchId_code: { branchId, code: part.code } }, select: { id: true, name: true, color: true, isActive: true } });
  return own?.isActive && sameProduct(part, own) ? own.id : null;
}

/** Where arriving stock goes: the branch's own copy, added to its list when it has no part with this code yet. */
export async function arrivalPart(db: Db, partId: string, branchId: string): Promise<string> {
  const own = await ownCopy(db, partId, branchId);
  if (own) return own;
  const { id: _id, branchId: _b, createdAt: _c, updatedAt: _u, fits, ...part } = await db.part.findUniqueOrThrow({
    where: { id: partId },
    include: { fits: { select: { brandId: true, deviceModelId: true, sortOrder: true }, orderBy: { sortOrder: 'asc' } } },
  });
  // The code is taken by a different (or switched-off) part: keep the stock on the sender's part, so it stays visible.
  if (await db.part.findUnique({ where: { branchId_code: { branchId, code: part.code } }, select: { id: true } })) return partId;
  const created = await db.part.create({ data: { ...part, branchId, isActive: true, ...(fits.length && { fits: { create: fits } }) }, select: { id: true } });
  return created.id;
}

/** Which part the stock leaves from: the branch's own copy, or the very part asked for when only that has enough. */
export async function sourcePart(db: Db, partId: string, branchId: string, quantity: number): Promise<string> {
  const own = await ownCopy(db, partId, branchId);
  const held = await db.partStock.findMany({ where: { branchId, partId: { in: [...new Set([own ?? partId, partId])] } }, select: { partId: true, quantity: true } });
  const enough = (id: string | null) => !!id && held.some((s) => s.partId === id && s.quantity >= quantity);
  if (enough(own)) return own!;
  if (enough(partId)) return partId;
  const { code } = await db.part.findUniqueOrThrow({ where: { id: partId }, select: { code: true } });
  const most = Math.max(0, ...held.map((s) => s.quantity));
  throw HttpError.conflict(`Not enough stock of ${code}: ${most} available, ${quantity} needed`);
}
