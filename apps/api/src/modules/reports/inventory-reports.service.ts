import {
  parseLink,
  ROLES,
  roundMoney,
  type ConsumptionReportDto,
  type ConsumptionReportRowDto,
  type FinancialInventoryBranchRowDto,
  type FinancialInventoryReportDto,
  type InventoryReportDto,
  type InventoryReportQuery,
  type RedistributionSuggestionDto,
} from '@msm/shared';
import type { Prisma } from '../../generated/prisma/client.ts';
import { businessRange, businessToday } from '../../lib/business-date.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { fitsFilter } from '../parts/parts.service.ts';

function scopeBranch(actor: Actor, requested?: string) {
  if (actor.role === ROLES.SUPER_ADMIN || actor.role === ROLES.CENTRAL_STOREKEEPER) return requested;
  return actor.branchId ?? requested;
}

function periodBounds(query: InventoryReportQuery) {
  const today = businessToday();
  const from = query.from ?? `${today.slice(0, 8)}01`;
  const to = query.to ?? today;
  return { from, to, range: businessRange(from, to) };
}

function partFilter(query: InventoryReportQuery): Prisma.PartWhereInput {
  const phones = [
    ...(query.deviceModelId?.length ? [fitsFilter({ deviceModelId: query.deviceModelId })] : []),
    ...(query.brandId?.length ? [fitsFilter({ brandId: query.brandId })] : []),
  ];
  return {
    isActive: true,
    ...(phones.length && { OR: phones }),
    ...(query.partId && { id: query.partId }),
    ...(query.color && { color: { contains: query.color, mode: 'insensitive' as const } }),
  };
}

/** What `placer` and `listedIn` need to know about a part. */
const placeSelect = {
  branchId: true,
  category: true,
  subcategory: true,
  categories: true,
  fits: {
    select: { brandId: true, deviceModelId: true, brand: { select: { name: true } }, deviceModel: { select: { name: true } } },
    orderBy: { sortOrder: 'asc' },
  },
  hiddenIn: { select: { branchId: true } },
} satisfies Prisma.PartSelect;
type Placeable = Prisma.PartGetPayload<{ select: typeof placeSelect }>;

const same = (a: string | null, b: string | null) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();

/**
 * Where a part sits in Category → Sub-Category → Brand → Model, or null when the category filter leaves it out.
 * A part can have several categories and phones but is counted once: under the first one the filters ask for,
 * else under its main one.
 */
async function placer(query: InventoryReportQuery) {
  const wanted = query.links?.map(parseLink) ?? [];
  const models = new Set(query.deviceModelId);
  const brands = new Set(query.brandId);
  const brandsOfModels = new Set(
    models.size ? (await prisma.deviceModel.findMany({ where: { id: { in: [...models] } }, select: { brandId: true } })).map((m) => m.brandId) : [],
  );
  return (p: Placeable) => {
    const links = p.categories.length ? p.categories.map(parseLink) : p.category ? [{ category: p.category, subcategory: p.subcategory }] : [];
    const link = wanted.length
      ? links.find((l) => wanted.some((w) => same(w.category, l.category) && (!w.subcategory || same(w.subcategory, l.subcategory))))
      : links[0];
    if (wanted.length && !link) return null;
    const fit =
      p.fits.find((f) => f.deviceModelId && models.has(f.deviceModelId)) ??
      p.fits.find((f) => brands.has(f.brandId) || (!f.deviceModelId && brandsOfModels.has(f.brandId))) ??
      p.fits[0];
    return {
      category: link?.category ?? null,
      subcategory: link?.subcategory ?? null,
      brand: fit?.brand.name ?? null,
      model: fit?.deviceModel?.name ?? null,
    };
  };
}

/** Is the part in this branch's own list: shared (and not hidden there) or the branch's own, not another branch's copy? */
const listedIn = (p: Placeable, branchId: string) =>
  p.branchId === branchId || (p.branchId === null && !p.hiddenIn.some((h) => h.branchId === branchId));

// ─── A. Inventory Report ────────────────────────────────────────────────────

export async function inventoryReport(query: InventoryReportQuery, actor: Actor): Promise<InventoryReportDto> {
  const branchId = scopeBranch(actor, query.branchId);
  const { range } = periodBounds(query);
  const place = await placer(query);

  const [branches, parts, stocks, movements] = await Promise.all([
    prisma.branch.findMany({
      where: { isActive: true, ...(branchId && { id: branchId }) },
      select: { id: true, code: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.part.findMany({
      where: partFilter(query),
      select: {
        id: true,
        code: true,
        name: true,
        color: true,
        reorderLevel: true,
        costPrice: true,
        branchSalePrice: true,
        sellingPrice: true,
        ...placeSelect,
      },
      orderBy: { code: 'asc' },
    }),
    prisma.partStock.findMany({
      where: { ...(branchId && { branchId }), part: partFilter(query) },
      select: { partId: true, branchId: true, quantity: true },
    }),
    prisma.stockMovement.findMany({
      where: {
        ...(branchId && { branchId }),
        createdAt: range,
        type: { in: ['RECEIPT', 'TRANSFER_IN', 'TRANSFER_OUT', 'ISSUE'] },
        part: partFilter(query),
      },
      select: { partId: true, branchId: true, type: true, quantity: true },
    }),
  ]);

  const stockMap = new Map(stocks.map((s) => [`${s.branchId}:${s.partId}`, s.quantity]));
  const receivedMap = new Map<string, number>();
  const dispatchedMap = new Map<string, number>();
  for (const m of movements) {
    const k = `${m.branchId}:${m.partId}`;
    if (m.type === 'RECEIPT' || m.type === 'TRANSFER_IN') {
      receivedMap.set(k, (receivedMap.get(k) ?? 0) + Math.max(0, m.quantity));
    } else if (m.type === 'TRANSFER_OUT' || m.type === 'ISSUE') {
      dispatchedMap.set(k, (dispatchedMap.get(k) ?? 0) + Math.abs(m.quantity));
    }
  }

  const placed = parts.flatMap((p) => { const at = place(p); return at ? [{ p, at }] : []; });
  const rows: InventoryReportDto['rows'] = [];
  for (const b of branches) {
    for (const { p, at } of placed) {
      const k = `${b.id}:${p.id}`;
      const availableQty = stockMap.get(k) ?? 0;
      const receivedInPeriod = receivedMap.get(k) ?? 0;
      const dispatchedInPeriod = dispatchedMap.get(k) ?? 0;
      // One branch: its whole list, even with no stock. Otherwise only what the branch holds or moved.
      if (!(branchId && listedIn(p, b.id)) && availableQty === 0 && receivedInPeriod === 0 && dispatchedInPeriod === 0) continue;

      const purchaseRate = p.costPrice?.toNumber() ?? 0;
      const branchSaleRate = p.branchSalePrice?.toNumber() ?? purchaseRate;
      const customerRate = p.sellingPrice.toNumber();
      const isOut = availableQty <= 0;
      const isLow = !isOut && availableQty <= p.reorderLevel;

      rows.push({
        partId: p.id,
        code: p.code,
        name: p.name,
        ...at,
        color: p.color,
        branchId: b.id,
        branchCode: b.code,
        branchName: b.name,
        availableQty,
        receivedInPeriod,
        dispatchedInPeriod,
        reorderLevel: p.reorderLevel,
        isLow,
        isOut,
        purchaseRate,
        branchSaleRate,
        customerRate,
        stockValueAtCost: roundMoney(availableQty * purchaseRate),
        stockValueAtCustomer: roundMoney(availableQty * customerRate),
      });
    }
  }

  return {
    summary: {
      totalItems: rows.length,
      totalUnits: rows.reduce((s, r) => s + r.availableQty, 0),
      totalReceived: rows.reduce((s, r) => s + r.receivedInPeriod, 0),
      totalDispatched: rows.reduce((s, r) => s + r.dispatchedInPeriod, 0),
      totalValueCost: roundMoney(rows.reduce((s, r) => s + r.stockValueAtCost, 0)),
      totalValueCustomer: roundMoney(rows.reduce((s, r) => s + r.stockValueAtCustomer, 0)),
      lowStockCount: rows.filter((r) => r.isLow).length,
      outOfStockCount: rows.filter((r) => r.isOut).length,
    },
    rows,
  };
}

// ─── B. Consumption, Moving / Non-Moving & Redistribution Report ────────────

export async function consumptionReport(query: InventoryReportQuery, actor: Actor): Promise<ConsumptionReportDto> {
  const branchId = scopeBranch(actor, query.branchId);
  const { from, to, range } = periodBounds(query);
  const daysInPeriod = Math.max(1, Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000) + 1);
  const now = Date.now();
  const place = await placer(query);

  const [branches, parts, stocks, periodMovements, postPeriodMovements, lastUses, openRequests] = await Promise.all([
    prisma.branch.findMany({
      where: { isActive: true, ...(branchId && { id: branchId }) },
      select: { id: true, code: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.part.findMany({
      where: partFilter(query),
      select: {
        id: true,
        code: true,
        name: true,
        color: true,
        reorderLevel: true,
        ...placeSelect,
      },
      orderBy: { code: 'asc' },
    }),
    prisma.partStock.findMany({
      where: { ...(branchId && { branchId }), part: partFilter(query) },
      select: { partId: true, branchId: true, quantity: true },
    }),
    prisma.stockMovement.findMany({
      where: { ...(branchId && { branchId }), createdAt: range, part: partFilter(query) },
      select: { partId: true, branchId: true, type: true, quantity: true },
    }),
    prisma.stockMovement.findMany({
      where: { ...(branchId && { branchId }), createdAt: { gte: range.lt }, part: partFilter(query) },
      select: { partId: true, branchId: true, quantity: true },
    }),
    prisma.stockMovement.groupBy({
      by: ['branchId', 'partId'],
      where: { ...(branchId && { branchId }), type: 'ISSUE', part: partFilter(query) },
      _max: { createdAt: true },
    }),
    prisma.jobPart.findMany({
      where: {
        status: { in: ['REQUESTED', 'NOT_AVAILABLE'] },
        job: { ...(branchId && { currentBranchId: branchId }), status: { notIn: ['DELIVERED', 'CANCELLED'] } },
      },
      select: { partId: true, quantity: true, job: { select: { currentBranchId: true } } },
    }),
  ]);

  const currentMap = new Map(stocks.map((s) => [`${s.branchId}:${s.partId}`, s.quantity]));
  const postDeltaMap = new Map<string, number>();
  for (const m of postPeriodMovements) {
    const k = `${m.branchId}:${m.partId}`;
    postDeltaMap.set(k, (postDeltaMap.get(k) ?? 0) + m.quantity);
  }

  const receivedMap = new Map<string, number>();
  const consumedMap = new Map<string, number>();
  const netPeriodMap = new Map<string, number>();
  for (const m of periodMovements) {
    const k = `${m.branchId}:${m.partId}`;
    netPeriodMap.set(k, (netPeriodMap.get(k) ?? 0) + m.quantity);
    if (m.type === 'RECEIPT' || m.type === 'TRANSFER_IN') {
      receivedMap.set(k, (receivedMap.get(k) ?? 0) + Math.max(0, m.quantity));
    } else if (m.type === 'ISSUE') {
      consumedMap.set(k, (consumedMap.get(k) ?? 0) + Math.abs(m.quantity));
    } else if (m.type === 'RETURN') {
      consumedMap.set(k, Math.max(0, (consumedMap.get(k) ?? 0) - m.quantity));
    }
  }

  const lastUseMap = new Map(lastUses.map((u) => [`${u.branchId}:${u.partId}`, u._max.createdAt]));
  const pendingMap = new Map<string, number>();
  for (const r of openRequests) {
    const k = `${r.job.currentBranchId}:${r.partId}`;
    pendingMap.set(k, (pendingMap.get(k) ?? 0) + r.quantity);
  }

  const placed = parts.flatMap((p) => { const at = place(p); return at ? [{ p, at }] : []; });
  const rows: ConsumptionReportRowDto[] = [];
  for (const b of branches) {
    for (const { p, at } of placed) {
      const k = `${b.id}:${p.id}`;
      const currentQty = currentMap.get(k) ?? 0;
      const closingStock = currentQty - (postDeltaMap.get(k) ?? 0);
      const openingStock = closingStock - (netPeriodMap.get(k) ?? 0);
      const stockReceived = receivedMap.get(k) ?? 0;
      const quantityConsumed = consumedMap.get(k) ?? 0;
      const pendingRequirements = pendingMap.get(k) ?? 0;
      if (!(branchId && listedIn(p, b.id)) && currentQty === 0 && stockReceived === 0 && quantityConsumed === 0 && pendingRequirements === 0) continue;

      const totalAvailable = Math.max(0, openingStock) + stockReceived;
      const lastAt = lastUseMap.get(k) ?? null;
      const daysSinceLastUse = lastAt ? Math.floor((now - lastAt.getTime()) / 86_400_000) : null;
      const movementClass: ConsumptionReportRowDto['movementClass'] =
        quantityConsumed >= 3 || (daysSinceLastUse !== null && daysSinceLastUse <= 14 && quantityConsumed > 0)
          ? 'MOVING'
          : daysSinceLastUse === null || daysSinceLastUse >= query.nonMovingDays
            ? 'NON_MOVING'
            : 'SLOW';
      const monthlyRate = Math.ceil((quantityConsumed / daysInPeriod) * 30);
      const estimatedNextMonthNeed = Math.max(0, monthlyRate + pendingRequirements - Math.max(0, closingStock));

      rows.push({
        partId: p.id,
        code: p.code,
        name: p.name,
        brand: at.brand,
        model: at.model,
        color: p.color,
        branchId: b.id,
        branchCode: b.code,
        branchName: b.name,
        openingStock,
        stockReceived,
        totalAvailable,
        quantityConsumed,
        closingStock,
        pendingRequirements,
        estimatedNextMonthNeed,
        lastConsumedAt: lastAt?.toISOString() ?? null,
        daysSinceLastUse,
        movementClass,
      });
    }
  }

  // Build branch-to-branch redistribution suggestions (excess branch -> demand branch)
  const redistribution: RedistributionSuggestionDto[] = [];
  const byPart = new Map<string, ConsumptionReportRowDto[]>();
  for (const r of rows) {
    const list = byPart.get(r.partId) ?? [];
    list.push(r);
    byPart.set(r.partId, list);
  }
  for (const [, group] of byPart) {
    const excess = group.filter((g) => g.closingStock >= 3 && g.quantityConsumed === 0 && g.pendingRequirements === 0);
    const demand = group.filter((g) => g.closingStock <= 1 && (g.quantityConsumed > 0 || g.pendingRequirements > 0));
    if (excess.length > 0 && demand.length > 0) {
      const ex = excess[0]!;
      const dm = demand[0]!;
      const suggestedQty = Math.min(ex.closingStock - 1, Math.max(1, dm.pendingRequirements + dm.quantityConsumed - dm.closingStock));
      if (suggestedQty > 0) {
        redistribution.push({
          partId: ex.partId,
          code: ex.code,
          name: ex.name,
          color: ex.color,
          excessBranch: { id: ex.branchId, code: ex.branchCode, name: ex.branchName, availableQty: ex.closingStock, recentConsumed: ex.quantityConsumed },
          demandBranch: { id: dm.branchId, code: dm.branchCode, name: dm.branchName, availableQty: dm.closingStock, recentConsumed: dm.quantityConsumed, pendingNeed: dm.pendingRequirements },
          suggestedQty,
        });
      }
    }
  }

  return {
    from,
    to,
    summary: {
      totalOpening: rows.reduce((s, r) => s + r.openingStock, 0),
      totalReceived: rows.reduce((s, r) => s + r.stockReceived, 0),
      totalConsumed: rows.reduce((s, r) => s + r.quantityConsumed, 0),
      totalClosing: rows.reduce((s, r) => s + r.closingStock, 0),
      totalPending: rows.reduce((s, r) => s + r.pendingRequirements, 0),
      movingCount: rows.filter((r) => r.movementClass === 'MOVING').length,
      slowCount: rows.filter((r) => r.movementClass === 'SLOW').length,
      nonMovingCount: rows.filter((r) => r.movementClass === 'NON_MOVING').length,
    },
    rows,
    redistribution,
  };
}

// ─── C. Branch-wise Inventory Financial / P&L Report ────────────────────────

export async function financialInventoryReport(query: InventoryReportQuery, actor: Actor): Promise<FinancialInventoryReportDto> {
  const branchId = scopeBranch(actor, query.branchId);
  const { from, to, range } = periodBounds(query);

  const [branches, stocks, bills, transfersIn, movements] = await Promise.all([
    prisma.branch.findMany({
      where: { isActive: true, ...(branchId && { id: branchId }) },
      select: { id: true, code: true, name: true, type: true },
      orderBy: { name: 'asc' },
    }),
    prisma.partStock.findMany({
      where: { ...(branchId && { branchId }), part: { isActive: true } },
      select: {
        branchId: true,
        quantity: true,
        part: { select: { costPrice: true, branchSalePrice: true, sellingPrice: true } },
      },
    }),
    prisma.purchaseBill.findMany({
      where: { ...(branchId && { branchId }), purchaseDate: { gte: from, lte: to } },
      select: { branchId: true, totalAmount: true },
    }),
    prisma.stockTransfer.findMany({
      where: {
        ...(branchId && { toBranchId: branchId }),
        status: { in: ['RECEIVED', 'PARTIALLY_RECEIVED'] },
        receivedAt: range,
      },
      select: {
        toBranchId: true,
        quantity: true,
        receivedQuantity: true,
        unitRate: true,
        part: { select: { branchSalePrice: true, costPrice: true } },
      },
    }),
    prisma.stockMovement.findMany({
      where: {
        ...(branchId && { branchId }),
        createdAt: range,
        type: { in: ['ISSUE', 'RETURN', 'ADJUSTMENT'] },
      },
      select: {
        branchId: true,
        type: true,
        quantity: true,
        unitCost: true,
        part: { select: { costPrice: true, branchSalePrice: true, sellingPrice: true } },
      },
    }),
  ]);

  const branchRows: FinancialInventoryBranchRowDto[] = branches.map((b) => {
    const bStocks = stocks.filter((s) => s.branchId === b.id);
    const totalPurchaseValue = bills.filter((bl) => bl.branchId === b.id).reduce((s, bl) => s + bl.totalAmount.toNumber(), 0);
    const totalStockSuppliedValue = transfersIn
      .filter((t) => t.toBranchId === b.id)
      .reduce((s, t) => {
        const qty = t.receivedQuantity ?? t.quantity;
        const rate = t.unitRate?.toNumber() ?? t.part.branchSalePrice?.toNumber() ?? t.part.costPrice?.toNumber() ?? 0;
        return s + qty * rate;
      }, 0);

    let totalConsumedCost = 0;
    let totalCustomerSellingValue = 0;
    let inventoryLoss = 0;
    for (const m of movements.filter((mv) => mv.branchId === b.id)) {
      const cost = m.unitCost?.toNumber() ?? m.part.costPrice?.toNumber() ?? 0;
      const cust = m.part.sellingPrice.toNumber();
      if (m.type === 'ISSUE') {
        const qty = Math.abs(m.quantity);
        totalConsumedCost += qty * cost;
        totalCustomerSellingValue += qty * cust;
      } else if (m.type === 'RETURN') {
        totalConsumedCost -= m.quantity * cost;
        totalCustomerSellingValue -= m.quantity * cust;
      } else if (m.type === 'ADJUSTMENT' && m.quantity < 0) {
        inventoryLoss += Math.abs(m.quantity) * cost;
      }
    }

    const currentInventoryValueCost = bStocks.reduce((s, st) => s + st.quantity * (st.part.costPrice?.toNumber() ?? 0), 0);
    const currentInventoryValueBranchRate = bStocks.reduce(
      (s, st) => s + st.quantity * (st.part.branchSalePrice?.toNumber() ?? st.part.costPrice?.toNumber() ?? 0),
      0,
    );
    const inventoryProfit = totalCustomerSellingValue - totalConsumedCost;

    return {
      branchId: b.id,
      branchCode: b.code,
      branchName: b.name,
      totalPurchaseValue: roundMoney(totalPurchaseValue),
      totalStockSuppliedValue: roundMoney(totalStockSuppliedValue),
      totalConsumedCost: roundMoney(totalConsumedCost),
      totalCustomerSellingValue: roundMoney(totalCustomerSellingValue),
      currentInventoryValueCost: roundMoney(currentInventoryValueCost),
      currentInventoryValueBranchRate: roundMoney(currentInventoryValueBranchRate),
      inventoryProfit: roundMoney(inventoryProfit),
      inventoryLoss: roundMoney(inventoryLoss),
      closingStockValue: roundMoney(currentInventoryValueCost),
    };
  });

  return {
    from,
    to,
    summary: {
      totalPurchaseValue: roundMoney(branchRows.reduce((s, r) => s + r.totalPurchaseValue, 0)),
      totalStockSuppliedValue: roundMoney(branchRows.reduce((s, r) => s + r.totalStockSuppliedValue, 0)),
      totalConsumedCost: roundMoney(branchRows.reduce((s, r) => s + r.totalConsumedCost, 0)),
      totalCustomerSellingValue: roundMoney(branchRows.reduce((s, r) => s + r.totalCustomerSellingValue, 0)),
      currentInventoryValueCost: roundMoney(branchRows.reduce((s, r) => s + r.currentInventoryValueCost, 0)),
      currentInventoryValueBranchRate: roundMoney(branchRows.reduce((s, r) => s + r.currentInventoryValueBranchRate, 0)),
      inventoryProfit: roundMoney(branchRows.reduce((s, r) => s + r.inventoryProfit, 0)),
      inventoryLoss: roundMoney(branchRows.reduce((s, r) => s + r.inventoryLoss, 0)),
      closingStockValue: roundMoney(branchRows.reduce((s, r) => s + r.closingStockValue, 0)),
    },
    branches: branchRows,
  };
}
