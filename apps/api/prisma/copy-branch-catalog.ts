/**
 * One-off: copy a branch's part categories and its own parts to every other branch.
 *  - Categories / subcategories: its own list plus names its parts use; only what a branch is missing is added
 *    (names compared without case). Nothing is renamed or removed.
 *  - Parts: each part (with the phones it fits) is created in every branch that has no part with that code yet.
 *    Existing parts are left as they are.
 *  - --global: the categories are also added to the shared default list (Super Admin defaults, copied to new
 *    branches). Parts stay per branch.
 *  - Stock: only for the branch given with --stock-to, and only for parts this script creates there: the source
 *    branch's quantity is booked as an opening-stock ADJUSTMENT in the stock ledger.
 * Dry run:  npx tsx --env-file=.env prisma/copy-branch-catalog.ts T1 --stock-to B1 --global
 * Write:    npx tsx --env-file=.env prisma/copy-branch-catalog.ts T1 --stock-to B1 --global --apply
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { parseLink } from '@msm/shared';
import { PrismaClient, type Prisma } from '../src/generated/prisma/client.ts';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const key = (s: string) => s.trim().toLowerCase();
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};

/** category name → its subcategory names. */
type Tree = Map<string, Set<string>>;

async function categoryTree(branchId: string): Promise<Tree> {
  const tree: Tree = new Map();
  const add = (cat: string, sub?: string | null) => {
    const c = cat.trim();
    if (!c) return;
    const found = [...tree.keys()].find((k) => key(k) === key(c)) ?? c;
    const subs = tree.get(found) ?? tree.set(found, new Set()).get(found)!;
    const s = sub?.trim();
    if (s && ![...subs].some((x) => key(x) === key(s))) subs.add(s);
  };
  const rows = await prisma.partCategory.findMany({ where: { branchId }, select: { id: true, name: true, parentId: true }, orderBy: { createdAt: 'asc' } });
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const r of rows) if (!r.parentId) add(r.name);
  for (const r of rows) if (r.parentId && byId.get(r.parentId)) add(byId.get(r.parentId)!.name, r.name);
  const parts = await prisma.part.findMany({ where: { branchId }, select: { categories: true, category: true, subcategory: true } });
  for (const p of parts) {
    if (p.category) add(p.category, p.subcategory);
    for (const l of p.categories.map(parseLink)) add(l.category, l.subcategory);
  }
  return tree;
}

/** Adds the categories `branchId` is missing (null = the shared default list). */
async function addCategories(tx: Prisma.TransactionClient, branchId: string | null, wanted: Tree, apply: boolean) {
  const rows = await tx.partCategory.findMany({ where: { branchId }, select: { id: true, name: true, parentId: true } });
  const tops = new Map(rows.filter((r) => !r.parentId).map((r) => [key(r.name), r.id]));
  let cats = 0;
  let subs = 0;
  for (const [cat, wantedSubs] of wanted) {
    let parentId = tops.get(key(cat));
    if (!parentId) {
      cats++;
      if (apply) parentId = (await tx.partCategory.create({ data: { branchId, name: cat }, select: { id: true } })).id;
    }
    const have = new Set(rows.filter((r) => parentId && r.parentId === parentId).map((r) => key(r.name)));
    for (const s of wantedSubs) {
      if (have.has(key(s))) continue;
      subs++;
      if (apply) await tx.partCategory.create({ data: { branchId, name: s, parentId: parentId! } });
    }
  }
  return { cats, subs };
}

async function main() {
  const code = process.argv[2];
  const apply = process.argv.includes('--apply');
  const stockToCode = arg('--stock-to');
  if (!code || code.startsWith('--')) throw new Error('Pass the source branch code, e.g. T1');

  const source = await prisma.branch.findUniqueOrThrow({ where: { code }, select: { id: true, name: true } });
  const stockTo = stockToCode ? await prisma.branch.findUniqueOrThrow({ where: { code: stockToCode }, select: { id: true, name: true } }) : null;
  if (stockTo?.id === source.id) throw new Error('--stock-to must be another branch');
  const admin = await prisma.user.findFirstOrThrow({ where: { role: 'SUPER_ADMIN', isActive: true }, select: { id: true }, orderBy: { createdAt: 'asc' } });

  const wanted = await categoryTree(source.id);
  const parts = await prisma.part.findMany({
    where: { branchId: source.id },
    orderBy: { code: 'asc' },
    include: {
      fits: { orderBy: { sortOrder: 'asc' }, select: { brandId: true, deviceModelId: true, sortOrder: true } },
      stocks: { where: { branchId: source.id }, select: { quantity: true } },
      brand: { select: { name: true, branchId: true } },
      deviceModel: { select: { name: true, brand: { select: { branchId: true } } } },
    },
  });
  const subCount = [...wanted.values()].reduce((n, s) => n + s.size, 0);
  const stockUnits = parts.reduce((n, p) => n + Math.max(0, p.stocks[0]?.quantity ?? 0), 0);
  console.log(`${apply ? '' : '[DRY RUN — add --apply to write]\n'}Source ${source.name} (${code}): ${wanted.size} categories, ${subCount} subcategories, ${parts.length} parts, ${stockUnits} units in stock`);
  if (stockTo) console.log(`Stock goes only to ${stockTo.name} (${stockToCode})`);

  // A part that points at a brand / model only the source branch has would show an unknown phone elsewhere.
  const branchOnly = parts.filter((p) => p.brand?.branchId === source.id || p.deviceModel?.brand.branchId === source.id);
  if (branchOnly.length) {
    console.log(`WARNING: ${branchOnly.length} parts use a brand/model that belongs only to ${code}: ${branchOnly.map((p) => p.code).join(', ')}`);
    console.log('  Make those brands global first (prisma/promote-branch-brands.ts), or they will show without a phone in other branches.');
  }

  if (process.argv.includes('--global')) {
    const g = await prisma.$transaction((tx) => addCategories(tx, null, wanted, apply));
    console.log(`  Global defaults: ${apply ? 'added' : 'would add'} ${g.cats} categories, ${g.subs} subcategories`);
  }

  const targets = await prisma.branch.findMany({ where: { id: { not: source.id } }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } });
  const totals = { cats: 0, subs: 0, parts: 0, skipped: 0, stockParts: 0, stockUnits: 0 };
  for (const b of targets) {
    const n = { cats: 0, subs: 0, parts: 0, skipped: 0, stockParts: 0, stockUnits: 0 };
    const existingCodes = new Set((await prisma.part.findMany({ where: { branchId: b.id }, select: { code: true } })).map((p) => p.code));

    await prisma.$transaction(
      async (tx) => {
        const c = await addCategories(tx, b.id, wanted, apply);
        n.cats = c.cats;
        n.subs = c.subs;

        for (const p of parts) {
          if (existingCodes.has(p.code)) {
            n.skipped++;
            continue;
          }
          n.parts++;
          const qty = stockTo?.id === b.id ? Math.max(0, p.stocks[0]?.quantity ?? 0) : 0;
          if (qty > 0) (n.stockParts++, (n.stockUnits += qty));
          if (!apply) continue;
          const created = await tx.part.create({
            data: {
              branchId: b.id,
              code: p.code,
              name: p.name,
              category: p.category,
              subcategory: p.subcategory,
              categories: p.categories,
              color: p.color,
              brandId: p.brandId,
              deviceModelId: p.deviceModelId,
              sellingPrice: p.sellingPrice,
              branchSalePrice: p.branchSalePrice,
              warranty: p.warranty,
              costPrice: p.costPrice,
              reorderLevel: p.reorderLevel,
              isActive: p.isActive,
              ...(p.fits.length && { fits: { create: p.fits } }),
            },
            select: { id: true },
          });
          if (qty > 0) {
            await tx.partStock.create({ data: { partId: created.id, branchId: b.id, quantity: qty } });
            await tx.stockMovement.create({
              data: {
                partId: created.id,
                branchId: b.id,
                type: 'ADJUSTMENT',
                quantity: qty,
                balanceAfter: qty,
                unitCost: p.costPrice,
                note: `Opening stock copied from ${code}`,
                createdById: admin.id,
              },
            });
          }
        }
      },
      { timeout: 120_000 },
    );
    for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += n[k];
    const verb = apply ? 'added' : 'would add';
    console.log(
      `  ${b.code} ${b.name}: ${verb} ${n.cats} categories, ${n.subs} subcategories, ${n.parts} parts` +
        (n.skipped ? ` (${n.skipped} codes already there, left as is)` : '') +
        (n.stockParts ? `; stock ${n.stockUnits} units on ${n.stockParts} parts` : ''),
    );
  }
  console.log(
    `${apply ? 'Done' : 'Would do'}: ${totals.cats} categories, ${totals.subs} subcategories, ${totals.parts} parts across ${targets.length} branches` +
      (stockTo ? `; ${totals.stockUnits} stock units on ${totals.stockParts} parts at ${stockToCode}` : ''),
  );
}

main().finally(() => prisma.$disconnect());
