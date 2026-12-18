import { useState } from 'react';
import { Link } from 'react-router';
import type { Paginated, SalesReturnListItem } from '@msm/shared';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { FilterBar, SearchInput } from '@/components/ui/Filters';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { formatCurrency, formatDateTime } from '@/lib/format';
import { Badge, DateRange, useSales } from './common';

export function SalesReturnsPage() {
  const { branchId, picker } = useStoreBranch();
  const [f, setF] = useState({ search: '', from: '', to: '', page: 1 });
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, page: 1, ...patch }));
  const { data, isLoading } = useSales<Paginated<SalesReturnListItem>>('returns', { ...f, branchId });
  const columns: Column<SalesReturnListItem>[] = [
    { header: 'Credit note', cell: (r) => <><span className="font-medium whitespace-nowrap">{r.returnNumber}</span><div className="text-xs whitespace-nowrap text-slate-500">{formatDateTime(r.at)}</div></> },
    { header: 'Invoice', cell: (r) => <Link to={`/sales/invoices/${r.invoiceId}`} className="whitespace-nowrap text-brand-700 hover:underline">{r.invoiceNumber}</Link> },
    { header: 'Customer', cell: (r) => <>{r.customerName}<div className="text-xs text-slate-500">{r.customerPhone}</div></> },
    { header: 'Returned', cell: (r) => <>{r.items}<div className="text-xs text-slate-500">{r.reason}</div></> },
    { header: 'Value', className: 'text-right', cell: (r) => formatCurrency(r.total) },
    { header: 'Off balance', className: 'text-right', cell: (r) => formatCurrency(r.adjustedToDue) },
    { header: 'Refunded', className: 'text-right', cell: (r) => formatCurrency(r.refunded) },
    { header: 'Credit', cell: (r) => (r.credit > 0 ? <Badge tone={r.creditLeft > 0 ? 'green' : 'grey'}>{r.creditLeft > 0 ? `${formatCurrency(r.creditLeft)} left` : 'Used'}</Badge> : '—') },
    { header: 'By', cell: (r) => r.by },
  ];
  return (
    <div>
      <PageHeader title="Returns & Credit" description="Goods taken back. To take a return, open the invoice and press Return / exchange." actions={picker} />
      <FilterBar>
        <SearchInput onSearch={(search) => search !== f.search && set({ search })} placeholder="Credit note, invoice, customer, IMEI" className="w-72!" />
        <DateRange from={f.from} to={f.to} onChange={(from, to) => set({ from, to })} />
      </FilterBar>
      <DataTable columns={columns} rows={data?.items} rowKey={(r) => r.id} isLoading={isLoading} emptyMessage="No returns yet" />
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={(page) => set({ page })} />}
    </div>
  );
}
