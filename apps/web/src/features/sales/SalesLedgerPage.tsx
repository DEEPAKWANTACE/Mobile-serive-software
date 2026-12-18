import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { SALES_MOVEMENT_LABELS, type Paginated, type SalesLedgerRow } from '@msm/shared';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { FilterBar, FilterSelect, SearchInput } from '@/components/ui/Filters';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { formatCurrency, formatDateTime } from '@/lib/format';
import { DateRange, useSales } from './common';

/** Every change of Sales stock: who, when, why, and the quantity left after it. */
export function SalesLedgerPage() {
  const { branchId, picker } = useStoreBranch();
  const [params, setParams] = useSearchParams();
  const productId = params.get('productId') ?? '';
  const [f, setF] = useState({ search: '', type: '', from: '', to: '', page: 1 });
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, page: 1, ...patch }));
  const { data, isLoading } = useSales<Paginated<SalesLedgerRow>>('ledger', { ...f, productId, branchId });
  const showCost = data?.items.some((m) => m.unitCost !== null);
  const columns: Column<SalesLedgerRow>[] = [
    { header: 'Date', cell: (m) => <span className="whitespace-nowrap">{formatDateTime(m.at)}</span> },
    { header: 'Product', cell: (m) => <><span className="font-medium">{m.name}</span><div className="font-mono text-xs text-slate-500">{m.code}</div></> },
    { header: 'Change', cell: (m) => SALES_MOVEMENT_LABELS[m.type] },
    { header: 'Qty', className: 'text-right', cell: (m) => <b className={m.quantity > 0 ? 'text-emerald-700' : 'text-red-700'}>{m.quantity > 0 ? `+${m.quantity}` : m.quantity}</b> },
    { header: 'Balance', className: 'text-right', cell: (m) => m.balanceAfter },
    ...(showCost ? [{ header: 'Cost', className: 'text-right', cell: (m: SalesLedgerRow) => (m.unitCost !== null ? formatCurrency(m.unitCost) : '—') }] : []),
    { header: 'Details', cell: (m) => <div className="max-w-72">{[m.reference, m.note].filter(Boolean).join(' · ') || '—'}{m.imeis.length > 0 && <div className="font-mono text-xs break-words text-slate-500">{m.imeis.join(', ')}</div>}</div> },
    { header: 'By', cell: (m) => <>{m.by}<div className="text-xs text-slate-500">{m.branch}</div></> },
  ];
  return (
    <div>
      <PageHeader title="Sales Stock Ledger" description={productId ? `Only ${params.get('name') ?? 'one product'}` : 'Every change of Sales stock'} actions={picker} />
      <FilterBar>
        <SearchInput onSearch={(search) => search !== f.search && set({ search })} placeholder="Product, reference or full IMEI" className="w-72!" />
        <FilterSelect value={f.type} onChange={(type) => set({ type })} placeholder="All changes" options={Object.entries(SALES_MOVEMENT_LABELS).map(([value, label]) => ({ value, label }))} />
        <DateRange from={f.from} to={f.to} onChange={(from, to) => set({ from, to })} />
        {productId && <button type="button" onClick={() => setParams({})} className="text-sm font-medium text-brand-600 hover:underline">Show all products</button>}
      </FilterBar>
      <DataTable columns={columns} rows={data?.items} rowKey={(m) => m.id} isLoading={isLoading} emptyMessage="No stock changes found" />
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={(page) => set({ page })} />}
    </div>
  );
}
