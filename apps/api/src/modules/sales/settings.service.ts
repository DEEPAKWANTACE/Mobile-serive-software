import {
  ROLES,
  BLANK_CATEGORY_DEFAULT,
  SALES_GSTIN_ROLES,
  type SalesBranchSettingsData,
  type SalesGstinData,
  type SalesSettingsData,
  type SalesSettingsDto,
  type SalesSettingsUpdate,
  type SalesShop,
} from '@msm/shared';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import { assertCan, audit, financialYear, seriesNumber, viewBranch, workBranch, type Actor } from './core.ts';

const blank = BLANK_CATEGORY_DEFAULT;
export const DEFAULTS: SalesSettingsData = {
  costMethod: 'LATEST',
  taxInclusive: true,
  categoryDefaults: { MOBILE: { ...blank, hsnCode: '8517' }, ACCESSORY: blank, OTHER: blank },
  payModesOff: [],
  invoiceNotes: null,
};

export const defaultsOf = (s: Pick<SalesSettingsData, 'categoryDefaults'>, category: string) => s.categoryDefaults[category] ?? blank;

export async function salesSettings(): Promise<SalesSettingsData> {
  const row = await prisma.salesSettings.findUnique({ where: { id: 'default' } });
  if (!row) return DEFAULTS;
  return {
    costMethod: row.costMethod === 'AVERAGE' ? 'AVERAGE' : 'LATEST',
    taxInclusive: row.taxInclusive,
    categoryDefaults: { ...DEFAULTS.categoryDefaults, ...(row.categoryDefaults as SalesSettingsData['categoryDefaults']) },
    payModesOff: row.payModesOff as SalesSettingsData['payModesOff'],
    invoiceNotes: row.invoiceNotes,
  };
}

/** Branch rules and what is printed on its invoices: the branch's own sales details, else Shop Settings. */
export async function branchSettings(branchId: string) {
  const [branch, own, shop] = await Promise.all([
    prisma.branch.findUnique({ where: { id: branchId }, select: { code: true, name: true, type: true, address: true, phone: true, isActive: true } }),
    prisma.salesBranchSettings.findUnique({ where: { branchId } }),
    prisma.shopSettings.findUnique({ where: { id: 'default' } }),
  ]);
  if (!branch) throw HttpError.badRequest('Select a branch');
  const gstin = own?.gstin ?? shop?.gstin ?? null;
  const effective: SalesShop = {
    name: own?.shopName ?? shop?.shopName ?? branch.name,
    legalName: shop?.legalName ?? null,
    gstin,
    address: own?.address ?? branch.address ?? shop?.address ?? null,
    phone: own?.phone ?? branch.phone ?? shop?.phone ?? null,
    email: own?.email ?? shop?.email ?? null,
    terms: own?.invoiceTerms ?? null,
    stateCode: gstin?.slice(0, 2) ?? null,
  };
  return {
    branch,
    own,
    effective,
    gstPrefix: own?.gstPrefix ?? `G${branch.code}`,
    billPrefix: own?.billPrefix ?? `S${branch.code}`,
    maxDiscountPercent: own?.maxDiscountPercent.toNumber() ?? 10,
    counterCanEditRate: own?.counterCanEditRate ?? true,
    counterCanReturn: own?.counterCanReturn ?? true,
  };
}

/** The Main Store does not bill customers, so only ordinary branches need a GSTIN. */
async function needsGstin(branchId: string) {
  const [branch, own] = await Promise.all([
    prisma.branch.findUnique({ where: { id: branchId }, select: { type: true } }),
    prisma.salesBranchSettings.findUnique({ where: { branchId }, select: { gstin: true } }),
  ]);
  return !!branch && branch.type !== 'CENTRAL_STORE' && !own?.gstin;
}

/** No change in Sales before the branch has entered its own GSTIN. */
export async function assertGstin(branchId: string) {
  if (await needsGstin(branchId)) throw HttpError.conflict('Enter the GSTIN of this branch first. The Branch Manager or CCO can enter it');
}

export async function setGstin({ branchId: requested, gstin }: SalesGstinData, actor: Actor) {
  if (!SALES_GSTIN_ROLES.includes(actor.role)) throw HttpError.forbidden('Only the Branch Manager or CCO can enter the GSTIN');
  const branchId = await workBranch(actor, requested);
  if (!actor.can.has('settings') && !(await needsGstin(branchId))) throw HttpError.forbidden('The GSTIN is already entered. Only the Branch Manager can change it');
  await prisma.$transaction(async (tx) => {
    await tx.salesBranchSettings.upsert({ where: { branchId }, create: { branchId, gstin }, update: { gstin } });
    await audit(tx, actor, branchId, 'gstin_entered', 'sales_settings', branchId, { gstin });
  });
}

async function upcoming(prefix: string) {
  const fy = financialYear();
  const row = await prisma.salesCounter.findUnique({ where: { key: `${prefix}/${fy}` } });
  return seriesNumber(prefix, fy, (row?.lastValue ?? 0) + 1);
}

export async function getSettings(actor: Actor, requested?: string): Promise<SalesSettingsDto> {
  const branchId = viewBranch(actor, requested ?? actor.branchId);
  const settings = await salesSettings();
  if (!branchId) return { ...settings, branch: null };
  const b = await branchSettings(branchId);
  return {
    ...settings,
    branch: {
      branchId,
      shopName: b.own?.shopName ?? null, gstin: b.own?.gstin ?? null, address: b.own?.address ?? null, phone: b.own?.phone ?? null,
      email: b.own?.email ?? null, invoiceTerms: b.own?.invoiceTerms ?? null, gstPrefix: b.own?.gstPrefix ?? null, billPrefix: b.own?.billPrefix ?? null,
      maxDiscountPercent: b.maxDiscountPercent, counterCanEditRate: b.counterCanEditRate, counterCanReturn: b.counterCanReturn,
      needsGstin: b.branch.type !== 'CENTRAL_STORE' && !b.own?.gstin,
      effective: b.effective, nextGstNumber: await upcoming(b.gstPrefix), nextBillNumber: await upcoming(b.billPrefix),
    },
  };
}

export async function updateSettings({ updateProducts, ...data }: SalesSettingsUpdate, actor: Actor) {
  if (actor.role !== ROLES.SUPER_ADMIN) throw HttpError.forbidden('Only the Super Admin can change these settings');
  const old = await salesSettings();
  data.invoiceNotes ??= null;
  // A category added while this form was open keeps its defaults.
  data.categoryDefaults = { ...old.categoryDefaults, ...data.categoryDefaults };
  return prisma.$transaction(async (tx) => {
    await tx.salesSettings.upsert({ where: { id: 'default' }, create: { id: 'default', ...data }, update: data });
    const productsUpdated: Record<string, number> = {};
    for (const category of Object.keys(data.categoryDefaults).filter((c) => updateProducts.includes(c))) {
      const from = defaultsOf(old, category).gstRate;
      const to = defaultsOf(data, category).gstRate;
      if (from === to) continue;
      // Products with a rate of their own keep it; saved bills keep the rate they were made with.
      productsUpdated[category] = (await tx.salesProduct.updateMany({ where: { category, gstRate: from }, data: { gstRate: to } })).count;
    }
    await audit(tx, actor, null, 'settings_updated', 'sales_settings', 'default', { ...data, productsUpdated });
    return { productsUpdated: Object.values(productsUpdated).reduce((a, b) => a + b, 0) };
  });
}

export async function updateBranchSettings({ branchId: requested, ...data }: SalesBranchSettingsData, actor: Actor) {
  assertCan(actor, 'settings');
  const branchId = await workBranch(actor, requested);
  const branch = await prisma.branch.findUniqueOrThrow({ where: { id: branchId }, select: { code: true, type: true } });
  if (branch.type !== 'CENTRAL_STORE' && !data.gstin) throw HttpError.badRequest('Invalid request', { gstin: ['Enter the GSTIN'] });
  if ((data.gstPrefix ?? `G${branch.code}`) === (data.billPrefix ?? `S${branch.code}`)) {
    throw HttpError.badRequest('Invalid request', { billPrefix: ['GST and non-GST bills need different prefixes'] });
  }
  await prisma.$transaction(async (tx) => {
    await tx.salesBranchSettings.upsert({ where: { branchId }, create: { branchId, ...data }, update: data });
    await audit(tx, actor, branchId, 'branch_settings_updated', 'sales_settings', branchId, data);
  });
}
