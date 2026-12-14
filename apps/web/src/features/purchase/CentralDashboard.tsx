import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Building2, Boxes, CircleDollarSign, Inbox, PackageCheck, ShoppingCart, Truck } from 'lucide-react';
import { PO_STAGE_LABELS, type CentralOverviewDto } from '@msm/shared';
import { Card } from '@/components/ui/Card';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { StatCard } from '@/features/dashboard/StatCard';
import { api } from '@/lib/api-client';
import { formatCurrency } from '@/lib/format';

type Branch = CentralOverviewDto['branches'][number];

/** Main Store Keeper Dashboard (Head Office): Pending PO, Pending Dispatch, Low Stock, PO Tracking & Branch Stock Overview. */
export function CentralDashboard() {
  const q = useQuery({ queryKey: ['central', 'overview'], queryFn: () => api.get<CentralOverviewDto>('/central/overview'), refetchInterval: 120_000 });
  const d = q.data;
  const maxBranchUnits = Math.max(1, ...(d?.branches.map((b) => b.units) ?? [1]));

  const columns: Column<Branch>[] = [
    { header: 'Branch store', cell: (b) => <span className="font-medium">{b.name} <span className="text-slate-500">({b.code})</span></span> },
    { header: 'Part items', className: 'text-right', cell: (b) => b.items },
    { header: 'Units', className: 'text-right', cell: (b) => b.units },
    { header: 'Stock value', className: 'text-right', cell: (b) => formatCurrency(b.value) },
    { header: 'Low stock', className: 'text-right', cell: (b) => <span className={b.low ? 'font-semibold text-red-600' : ''}>{b.low}</span> },
    { header: 'Open orders', className: 'text-right', cell: (b) => (b.openOrders ? <Link to={`/store/purchase-orders?view=open&branchId=${b.id}`} className="font-semibold text-brand-600 hover:underline">{b.openOrders}</Link> : 0) },
    { header: 'On the way', className: 'text-right', cell: (b) => b.inTransit },
    {
      header: '',
      className: 'text-right',
      cell: (b) => (
        <span className="flex justify-end gap-3 text-sm font-medium whitespace-nowrap">
          <Link to={`/store/stock?branchId=${b.id}`} className="text-brand-600 hover:underline">View stock</Link>
          <Link to={`/store/ledger?branchId=${b.id}`} className="text-brand-600 hover:underline">Ledger</Link>
        </span>
      ),
    },
  ];

  if (q.error) return <p className="text-sm text-red-600">{q.error.message}</p>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Pending PO" value={d?.newOrders} to="/store/purchase-orders?view=new" tone={d?.newOrders ? 'info' : 'default'} icon={Inbox} hint="View Details →" />
        <StatCard label="Pending Stock Dispatch" value={d?.ordersToSupply} to="/store/purchase-orders?view=supply" tone="warning" icon={Truck} hint="View Details →" />
        <StatCard label="Branch Wise Low Stock Alert" value={d?.branchLowStockAlerts} to="/store/reports" tone={d?.branchLowStockAlerts ? 'critical' : 'default'} icon={AlertTriangle} hint="View Details →" />
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label="Total Purchase" value={d ? formatCurrency(d.totalPurchaseAmount) : undefined} to="/central/purchase-bills" tone="brand" icon={ShoppingCart} hint="Purchase Bills" />
        <StatCard label="Total Inventory Stock" value={d ? formatCurrency(d.central.value) : undefined} to="/store/stock" tone="info" icon={Boxes} hint={d ? `${d.central.units} units` : undefined} />
        <StatCard label="Total Branches" value={d?.totalBranches} to="/store/reports" icon={Building2} />
        <StatCard label="Pending Receiving" value={d?.linesInTransit} to="/central/supplies?view=transit" tone="info" icon={PackageCheck} hint="In transit to branches" />
        <StatCard label="Out of Stock" value={d?.outOfStockCount} to="/store/stock?view=out" tone={d?.outOfStockCount ? 'critical' : 'default'} icon={CircleDollarSign} hint="In Central Store" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="PO Tracking" subtitle="Latest branch & auto-generated job POs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2">PO No.</th>
                  <th className="py-2 pr-2">Branch Name</th>
                  <th className="py-2 pr-2">Part Name</th>
                  <th className="py-2 pr-2 text-right">Qty</th>
                  <th className="py-2 pr-2">PO Date</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(d?.recentPos ?? []).map((po) => (
                  <tr key={po.id}>
                    <td className="py-2 pr-2 font-mono font-semibold">{po.poNumber}</td>
                    <td className="py-2 pr-2">{po.branchName}</td>
                    <td className="py-2 pr-2">{po.partName}</td>
                    <td className="py-2 pr-2 text-right">{po.quantity}</td>
                    <td className="py-2 pr-2">{po.date}</td>
                    <td className="py-2">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${po.stage === 'SENT' ? 'bg-amber-50 text-amber-700' : po.stage === 'UNAVAILABLE' ? 'bg-rose-50 text-rose-700' : 'bg-brand-50 text-brand-700'}`}>
                        {PO_STAGE_LABELS[po.stage] ?? po.stage}
                      </span>
                    </td>
                  </tr>
                ))}
                {!d?.recentPos?.length && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-400">
                      No open purchase orders
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Branch Stock Overview" subtitle="Available units across branches">
          <div className="flex h-48 items-end gap-3 pt-4">
            {(d?.branches ?? []).slice(0, 8).map((b) => {
              const pct = Math.max(8, Math.round((b.units / maxBranchUnits) * 100));
              return (
                <div key={b.id} className="flex flex-1 flex-col items-center gap-1">
                  <span className="text-[11px] font-semibold text-slate-700">{b.units}</span>
                  <div className="w-full max-w-[36px] rounded-t-md bg-brand-600 transition-all" style={{ height: `${pct}%` }} />
                  <span className="truncate text-[10px] font-medium text-slate-500 max-w-[56px]" title={b.name}>
                    {b.code}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      <Card title="Branch stores" subtitle="Stock, low items and orders at every branch" icon={Boxes}>
        <DataTable columns={columns} rows={d?.branches} rowKey={(b) => b.id} isLoading={q.isLoading} emptyMessage="No branches yet" />
      </Card>
    </div>
  );
}
