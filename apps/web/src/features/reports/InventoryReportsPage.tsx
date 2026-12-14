import { useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  FINANCIAL_INVENTORY_REPORT_ROLES,
  LINK_LIST_SEP,
  linkKey,
  linkLabel,
  parseLink,
  ROLES,
  type BranchDto,
  type BrandDto,
  type ConsumptionReportDto,
  type ConsumptionReportRowDto,
  type FinancialInventoryBranchRowDto,
  type FinancialInventoryReportDto,
  type InventoryReportDto,
  type ModelDto,
  type PartCategoryDto,
  type RedistributionSuggestionDto,
} from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { ExportButtons } from '@/components/ui/ExportButtons';
import { inputClass } from '@/components/ui/Field';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { PageHeader } from '@/components/ui/PageHeader';
import { useAuth } from '@/features/auth/auth-context';
import { api } from '@/lib/api-client';
import { toQueryString, useOptions } from '@/lib/crud';
import { formatCurrency, formatDate, todayIso } from '@/lib/format';
import { InventoryTree, levelNames, sortByLevels } from './InventoryTree';

export function InventoryReportsPage() {
  const { user } = useAuth();
  const canSeeFinancial = user ? FINANCIAL_INVENTORY_REPORT_ROLES.includes(user.role) : false;
  const isGlobal = user?.role === ROLES.SUPER_ADMIN || user?.role === ROLES.CENTRAL_STOREKEEPER;

  const today = todayIso();
  const monthStart = `${today.slice(0, 8)}01`;

  const [tab, setTab] = useState<'inventory' | 'consumption' | 'financial'>('inventory');
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [branchId, setBranchId] = useState('');
  // The four levels; each can have several ticked. Unticking a category / brand drops what was ticked under it.
  const [categories, setCategories] = useState<string[]>([]);
  /** Ticked sub-categories as `linkKey`s (category + sub-category). */
  const [subs, setSubs] = useState<string[]>([]);
  const [brandIds, setBrandIds] = useState<string[]>([]);
  const [modelIds, setModelIds] = useState<string[]>([]);
  const [color, setColor] = useState('');
  const [movementFilter, setMovementFilter] = useState<'ALL' | 'MOVING' | 'SLOW' | 'NON_MOVING'>('ALL');

  const branches = useOptions<BranchDto>('branches', {}, { enabled: isGlobal });
  const scope = { branchId: branchId || undefined };
  const cats = useQuery({ queryKey: ['part-categories', 'report', branchId], queryFn: () => api.get<PartCategoryDto[]>(`/parts/categories?${toQueryString(scope)}`) });
  const brands = useOptions<BrandDto>('brands', scope);
  const models = useOptions<ModelDto>('models', { brandId: brandIds.join(','), ...scope }, { enabled: brandIds.length > 0 });
  /** Every model seen, so a ticked one keeps its name and brand while the list reloads. */
  const seenModels = useRef(new Map<string, ModelDto>());
  for (const m of models.items) seenModels.current.set(m.id, m);

  const subOptions = (cats.data ?? [])
    .filter((c) => categories.includes(c.name))
    .flatMap((c) => c.subcategories.map((s) => ({ value: linkKey({ category: c.name, subcategory: s.name }), label: categories.length > 1 ? linkLabel({ category: c.name, subcategory: s.name }) : s.name })));
  const modelOptions = brandIds.length ? models.items.map((m) => ({ value: m.id, label: brandIds.length > 1 ? `${m.brand.name} ${m.name}` : m.name })) : [];

  const pickCategories = (next: string[]) => {
    setCategories(next);
    setSubs((cur) => cur.filter((k) => next.includes(parseLink(k).category)));
  };
  const pickBrands = (next: string[]) => {
    setBrandIds(next);
    setModelIds((cur) => cur.filter((id) => next.includes(seenModels.current.get(id)?.brand.id ?? '')));
  };
  const hasFilters = categories.length > 0 || brandIds.length > 0 || !!color;
  const clearFilters = () => (pickCategories([]), pickBrands([]), setColor(''));

  // A ticked category with sub-categories ticked under it means just those; otherwise all of it. Same for brand / model.
  const links = categories.flatMap((c) => {
    const under = subs.filter((k) => parseLink(k).category === c);
    return under.length ? under : [c];
  });
  const brandsOfModels = new Set(modelIds.map((id) => seenModels.current.get(id)?.brand.id));
  const wholeBrands = brandIds.filter((id) => !brandsOfModels.has(id));

  const qs = toQueryString({
    from,
    to,
    branchId: branchId || undefined,
    links: links.join(LINK_LIST_SEP) || undefined,
    brandId: wholeBrands.join(',') || undefined,
    deviceModelId: modelIds.join(',') || undefined,
    color: color.trim() || undefined,
  });

  const invQuery = useQuery({
    queryKey: ['reports', 'inventory', qs],
    queryFn: () => api.get<InventoryReportDto>(`/reports/inventory?${qs}`),
    enabled: tab === 'inventory',
    placeholderData: keepPreviousData,
  });

  const consQuery = useQuery({
    queryKey: ['reports', 'consumption', qs],
    queryFn: () => api.get<ConsumptionReportDto>(`/reports/consumption?${qs}`),
    enabled: tab === 'consumption',
    placeholderData: keepPreviousData,
  });

  const finQuery = useQuery({
    queryKey: ['reports', 'financial-inventory', qs],
    queryFn: () => api.get<FinancialInventoryReportDto>(`/reports/financial-inventory?${qs}`),
    enabled: tab === 'financial' && canSeeFinancial,
  });

  const applyQuickPeriod = (preset: 'today' | 'month') => {
    if (preset === 'today') {
      setFrom(today);
      setTo(today);
    } else {
      setFrom(monthStart);
      setTo(today);
    }
  };

  const invRows = useMemo(() => sortByLevels(invQuery.data?.rows ?? []), [invQuery.data]);
  const brandName = (id: string) => brands.items.find((b) => b.id === id)?.name ?? '';
  const filterText = [
    `${formatDate(from)} to ${formatDate(to)}`,
    links.map((k) => linkLabel(parseLink(k))).join(', '),
    [...wholeBrands.map(brandName), ...modelIds.map((id) => { const m = seenModels.current.get(id); return m ? `${m.brand.name} ${m.name}` : ''; })].filter(Boolean).join(', '),
    color.trim(),
  ].filter(Boolean).join(' · ');

  const consRows = (consQuery.data?.rows ?? []).filter((r) => movementFilter === 'ALL' || r.movementClass === movementFilter);

  const consColumns: Column<ConsumptionReportRowDto>[] = [
    { header: 'Branch', cell: (r) => r.branchCode },
    { header: 'Part', cell: (r) => `${r.code} · ${r.name}${r.color ? ` (${r.color})` : ''}` },
    { header: 'Opening', className: 'text-right', cell: (r) => r.openingStock },
    { header: 'Received', className: 'text-right', cell: (r) => r.stockReceived },
    { header: 'Total Avail', className: 'text-right', cell: (r) => r.totalAvailable },
    { header: 'Consumed', className: 'text-right', cell: (r) => <span className="font-semibold">{r.quantityConsumed}</span> },
    { header: 'Closing', className: 'text-right', cell: (r) => r.closingStock },
    { header: 'Pending Req', className: 'text-right', cell: (r) => r.pendingRequirements },
    { header: 'Next Month Est.', className: 'text-right', cell: (r) => <span className="font-semibold text-brand-700">{r.estimatedNextMonthNeed}</span> },
    {
      header: 'Movement',
      cell: (r) => (
        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${r.movementClass === 'MOVING' ? 'bg-emerald-50 text-emerald-700' : r.movementClass === 'SLOW' ? 'bg-amber-50 text-amber-700' : 'bg-rose-50 text-rose-700'}`}>
          {r.movementClass === 'NON_MOVING' ? 'Non-Moving' : r.movementClass}
        </span>
      ),
    },
  ];

  const redColumns: Column<RedistributionSuggestionDto>[] = [
    { header: 'Part', cell: (s) => `${s.code} · ${s.name}${s.color ? ` (${s.color})` : ''}` },
    { header: 'Excess Branch', cell: (s) => `${s.excessBranch.name} (Avail: ${s.excessBranch.availableQty})` },
    { header: 'Demand Branch', cell: (s) => `${s.demandBranch.name} (Avail: ${s.demandBranch.availableQty}, Need: ${s.demandBranch.pendingNeed})` },
    { header: 'Suggested Transfer', className: 'text-right', cell: (s) => <span className="font-semibold text-brand-700">{s.suggestedQty} pcs</span> },
  ];

  const finColumns: Column<FinancialInventoryBranchRowDto>[] = [
    { header: 'Branch', cell: (b) => <span className="font-semibold">{b.branchName}</span> },
    { header: 'Purchase Value', className: 'text-right', cell: (b) => formatCurrency(b.totalPurchaseValue) },
    { header: 'Supplied (Branch Rate)', className: 'text-right', cell: (b) => formatCurrency(b.totalStockSuppliedValue) },
    { header: 'Consumed Cost', className: 'text-right', cell: (b) => formatCurrency(b.totalConsumedCost) },
    { header: 'Customer Value', className: 'text-right', cell: (b) => formatCurrency(b.totalCustomerSellingValue) },
    { header: 'Profit', className: 'text-right', cell: (b) => <span className="font-semibold text-emerald-700">{formatCurrency(b.inventoryProfit)}</span> },
    { header: 'Loss / Write-off', className: 'text-right', cell: (b) => <span className="text-rose-600">{formatCurrency(b.inventoryLoss)}</span> },
    { header: 'Closing Stock Value', className: 'text-right', cell: (b) => formatCurrency(b.closingStockValue) },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inventory & Store Reports"
        description="Inventory valuation, daily/monthly consumption, moving & non-moving parts, and branch-wise financial P&L"
      />

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTab('inventory')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${tab === 'inventory' ? 'bg-brand-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'}`}
        >
          1. Inventory Report
        </button>
        <button
          type="button"
          onClick={() => setTab('consumption')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${tab === 'consumption' ? 'bg-brand-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'}`}
        >
          2. Consumption & Moving/Non-Moving
        </button>
        {canSeeFinancial && (
          <button
            type="button"
            onClick={() => setTab('financial')}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${tab === 'financial' ? 'bg-brand-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'}`}
          >
            3. Branch Financial P&L
          </button>
        )}
      </div>

      <Card>
        <div className="grid gap-3 sm:grid-cols-6 items-end">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">From</label>
            <input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">To</label>
            <input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => applyQuickPeriod('today')} className="rounded-lg bg-slate-100 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200">
              Today
            </button>
            <button type="button" onClick={() => applyQuickPeriod('month')} className="rounded-lg bg-slate-100 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200">
              This Month
            </button>
          </div>
          {isGlobal && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Branch</label>
              <select className={inputClass} value={branchId} onChange={(e) => (setBranchId(e.target.value), pickCategories([]), pickBrands([]))}>
                <option value="">All Branches</option>
                {branches.items.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        {tab !== 'financial' && (
          <div className="mt-3 grid items-end gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">1. Category</label>
              <MultiSelect value={categories} onChange={pickCategories} placeholder="All categories" options={(cats.data ?? []).map((x) => ({ value: x.name, label: x.name }))} summary={(n) => `${n} categories`} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">2. Sub-Category</label>
              <MultiSelect
                value={subs}
                onChange={setSubs}
                disabled={!subOptions.length}
                placeholder={!categories.length ? 'Pick a category first' : subOptions.length ? 'All sub-categories' : 'No sub-categories'}
                options={subOptions}
                summary={(n) => `${n} sub-categories`}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">3. Brand</label>
              <MultiSelect value={brandIds} onChange={pickBrands} placeholder="All brands" options={brands.items.map((b) => ({ value: b.id, label: b.name }))} summary={(n) => `${n} brands`} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">4. Model</label>
              <MultiSelect
                value={modelIds}
                onChange={setModelIds}
                disabled={!brandIds.length}
                placeholder={brandIds.length ? 'All models' : 'Pick a brand first'}
                options={modelOptions}
                summary={(n) => `${n} models`}
              />
            </div>
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <label className="mb-1 block text-xs font-medium text-slate-600">Colour</label>
                <input className={inputClass} value={color} onChange={(e) => setColor(e.target.value)} placeholder="Any colour" />
              </div>
              {hasFilters && <Button type="button" variant="secondary" onClick={clearFilters}>Clear</Button>}
            </div>
          </div>
        )}
      </Card>

      {tab !== 'financial' && (tab === 'inventory' ? invQuery : consQuery).isPending && <p className="py-6 text-center text-sm text-slate-500">Loading…</p>}
      {tab !== 'financial' && (tab === 'inventory' ? invQuery : consQuery).isError && <p className="py-6 text-center text-sm text-red-600">Could not load the report. Please try again.</p>}

      {tab === 'inventory' && invQuery.data && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card>
              <div className="text-xs text-slate-500">Available Stock Units</div>
              <div className="text-xl font-bold text-slate-900">{invQuery.data.summary.totalUnits.toLocaleString('en-IN')}</div>
            </Card>
            <Card>
              <div className="text-xs text-slate-500">Stock Value (Cost)</div>
              <div className="text-xl font-bold text-brand-700">{formatCurrency(invQuery.data.summary.totalValueCost)}</div>
            </Card>
            <Card>
              <div className="text-xs text-slate-500">Received / Dispatched</div>
              <div className="text-xl font-bold text-slate-900">
                {invQuery.data.summary.totalReceived} / {invQuery.data.summary.totalDispatched}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-500">Low / Out of Stock</div>
              <div className="text-xl font-bold text-rose-600">
                {invQuery.data.summary.lowStockCount} / {invQuery.data.summary.outOfStockCount}
              </div>
            </Card>
          </div>
          <div className={`space-y-2 transition-opacity duration-150 ${invQuery.isPlaceholderData ? 'opacity-60' : ''}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-slate-500">
                {invRows.length} item{invRows.length === 1 ? '' : 's'} · {filterText}
              </p>
              <ExportButtons
                title="Inventory report"
                subtitle={filterText}
                headers={['Category', 'Sub-Category', 'Brand', 'Model', 'Code', 'Part', 'Colour', 'Branch', 'Available', 'Received', 'Dispatched', 'Stock Value']}
                rows={invRows.map((r) => [...levelNames(r), r.code, r.name, r.color, r.branchCode, r.availableQty, r.receivedInPeriod, r.dispatchedInPeriod, r.stockValueAtCost])}
              />
            </div>
            <InventoryTree key={String(invRows.length <= 60)} rows={invRows} showBranch={isGlobal && !branchId} />
          </div>
        </div>
      )}

      {tab === 'consumption' && consQuery.data && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card>
              <div className="text-xs text-slate-500">Consumed in Period</div>
              <div className="text-xl font-bold text-slate-900">{consQuery.data.summary.totalConsumed}</div>
            </Card>
            <Card>
              <div className="text-xs text-slate-500">Pending Requirements</div>
              <div className="text-xl font-bold text-amber-600">{consQuery.data.summary.totalPending}</div>
            </Card>
            <Card>
              <div className="text-xs text-slate-500">Moving Parts</div>
              <div className="text-xl font-bold text-emerald-700">{consQuery.data.summary.movingCount}</div>
            </Card>
            <Card>
              <div className="text-xs text-slate-500">Non-Moving / Dead Stock</div>
              <div className="text-xl font-bold text-rose-600">{consQuery.data.summary.nonMovingCount}</div>
            </Card>
          </div>

          <div className="flex gap-2">
            {(['ALL', 'MOVING', 'SLOW', 'NON_MOVING'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setMovementFilter(k)}
                className={`rounded-lg px-3 py-1 text-xs font-medium ${movementFilter === k ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'}`}
              >
                {k === 'ALL' ? 'All Parts' : k === 'NON_MOVING' ? 'Non-Moving / Dead' : k}
              </button>
            ))}
          </div>

          <DataTable columns={consColumns} rows={consRows} rowKey={(r) => `${r.branchId}:${r.partId}`} isLoading={consQuery.isLoading} emptyMessage="No consumption data" />

          {consQuery.data.redistribution.length > 0 && (
            <Card title="Excess Stock Redistribution Suggestions">
              <DataTable columns={redColumns} rows={consQuery.data.redistribution} rowKey={(s) => `${s.partId}:${s.excessBranch.id}:${s.demandBranch.id}`} />
            </Card>
          )}
        </div>
      )}

      {tab === 'financial' && canSeeFinancial && finQuery.data && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card>
              <div className="text-xs text-slate-500">Total Purchase Value</div>
              <div className="text-xl font-bold text-slate-900">{formatCurrency(finQuery.data.summary.totalPurchaseValue)}</div>
            </Card>
            <Card>
              <div className="text-xs text-slate-500">Customer Selling Value</div>
              <div className="text-xl font-bold text-brand-700">{formatCurrency(finQuery.data.summary.totalCustomerSellingValue)}</div>
            </Card>
            <Card>
              <div className="text-xs text-slate-500">Inventory Profit</div>
              <div className="text-xl font-bold text-emerald-700">{formatCurrency(finQuery.data.summary.inventoryProfit)}</div>
            </Card>
            <Card>
              <div className="text-xs text-slate-500">Closing Stock Value</div>
              <div className="text-xl font-bold text-slate-900">{formatCurrency(finQuery.data.summary.closingStockValue)}</div>
            </Card>
          </div>
          <DataTable columns={finColumns} rows={finQuery.data.branches} rowKey={(b) => b.branchId} isLoading={finQuery.isLoading} />
        </div>
      )}
    </div>
  );
}
