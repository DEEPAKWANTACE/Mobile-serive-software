import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { hashPassword } from '../src/lib/password.ts';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

/** Creates the warehouse (Central Store) if missing, and its branch-less storekeeper login. Safe to re-run. */
async function main() {
  const username = process.env.WAREHOUSE_USERNAME ?? 'mainstore';
  const password = process.env.WAREHOUSE_PASSWORD ?? 'a';

  let warehouse = await prisma.branch.findFirst({ where: { type: 'CENTRAL_STORE' } });
  if (!warehouse) {
    const city = await prisma.city.findFirst({ orderBy: { createdAt: 'asc' } });
    if (!city) throw new Error('No city exists yet — add a state and city first');
    warehouse = await prisma.branch.create({ data: { code: 'CS', name: 'Central Store', cityId: city.id, type: 'CENTRAL_STORE' } });
  } else if (!warehouse.isActive) {
    warehouse = await prisma.branch.update({ where: { id: warehouse.id }, data: { isActive: true } });
  }

  const passwordHash = await hashPassword(password);
  const fields = { name: 'Main Store Keeper', role: 'CENTRAL_STOREKEEPER' as const, branchId: null, passwordHash, passwordChangedAt: new Date(), isActive: true };
  await prisma.user.upsert({ where: { username }, update: fields, create: { username, ...fields } });
  console.log(`Warehouse ${warehouse.code} ready; login "${username}" (no branch)`);
}

main().finally(() => prisma.$disconnect());
