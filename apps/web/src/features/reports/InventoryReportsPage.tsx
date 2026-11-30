import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  FINANCIAL_INVENTORY_REPORT_ROLES,
  ROLES,
  type BranchDto,
  type BrandDto,
  type ConsumptionReportDto,
  type ConsumptionReportRowDto,
  type FinancialInventoryBranchRowDto,
  type FinancialInventoryReportDto,
  type InventoryReportDto,
  type InventoryReportRowDto,
  type ModelDto,
  type RedistributionSuggestionDto,
} from '@msm/shared';
import { Card } from '@/components/ui/Card';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { inputClass } from '@/components/ui/Field';
import { PageHeader } from '@/components/ui/PageHeader';
import { useAuth } from '@/features/auth/auth-context';
import { api } from '@/lib/api-client';
import { toQueryString, useOptions } from '@/lib/crud';
import { formatCurrency, todayIso } from '@/lib/format';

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
  const [brandId, setBrandId] = useState('');
  const [deviceModelId, setDeviceModelId] = useState('');
  const [color, setColor] = useState('');
  const [movementFilter, setMovementFilter] = useState<'ALL' | 'MOVING' | 'SLOW' | 'NON_MOVING'>('ALL');

  const branches = useOptions<BranchDto>('branches', {}, { enabled: isGlobal });
  const brands = useOptions<BrandDto>('brands');
  const models = useOptions<ModelDto>('models', brandId ? { brandId } : {}, { enabled: !!brandId });

  const qs = toQueryString({
    from,
    to,
    branchId: branchId || undefined,
    brandId: brandId || undefined,
    deviceModelId: deviceModelId || undefined,
    color: color.trim() || undefined,
  });

  const invQuery = useQuery({
    queryKey: ['reports', 'inventory', qs],
    queryFn: () => api.get<InventoryReportDto>(`/reports/inventory?${qs}`),
    enabled: tab === 'inventory',
  });

  const consQuery = useQuery({
    queryKey: ['reports', 'consumption', qs],
    queryFn: () => api.get<ConsumptionReportDto>(`/reports/consumption?${qs}`),
    enabled: tab === 'consumption',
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

  const consRows = (consQuery.data?.rows ?? []).filter((r) => movementFilter === 'ALL' || r.movementClass === movementFilter);

  const invColumns: Column<InventoryReportRowDto>[] = [
    { header: 'Branch', cell: (r) => r.branchCode },
    { header: 'Code', cell: (r) => <span className="font-mono text-xs">{r.code}</span> },
    { header: 'Part', cell: (r) => `${r.brand ? `${r.brand} ` : ''}${r.model ? `${r.model} ` : ''}${r.name}${r.color ? ` (${r.color})` : ''}` },
    {
      header: 'Available',
      className: 'text-right',
      cell: (r) => (
        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${r.isOut ? 'bg-rose-50 text-rose-700' : r.isLow ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
          {r.availableQty}
        </span>
      ),
    },
    { header: 'Received', className: 'text-right', cell: (r) => r.receivedInPeriod },
    { header: 'Dispatched', className: 'text-right', cell: (r) => r.dispatchedInPeriod },
    { header: 'Stock Value', className: 'text-right', cell: (r) => formatCurrency(r.stockValueAtCost) },
  ];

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
              <select className={inputClass} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <option value="">All Branches</option>
                {branches.items.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {tab !== 'financial' && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Brand</label>
                <select
                  className={inputClass}
                  value={brandId}
                  onChange={(e) => {
                    setBrandId(e.target.value);
                    setDeviceModelId('');
                  }}
                >
                  <option value="">All Brands</option>
                  {brands.items.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Model / Color</label>
                <div className="flex gap-1.5">
                  <select className={inputClass} value={deviceModelId} onChange={(e) => setDeviceModelId(e.target.value)} disabled={!brandId}>
                    <option value="">Model</option>
                    {models.items.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <input className={inputClass} value={color} onChange={(e) => setColor(e.target.value)} placeholder="Color" />
                </div>
              </div>
            </>
          )}
        </div>
      </Card>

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
          <DataTable columns={invColumns} rows={invQuery.data.rows} rowKey={(r) => `${r.branchId}:${r.partId}`} isLoading={invQuery.isLoading} emptyMessage="No stock records" />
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
