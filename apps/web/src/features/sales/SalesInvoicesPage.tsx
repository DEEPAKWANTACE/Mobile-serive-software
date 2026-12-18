import { useState } from 'react';
import { Link } from 'react-router';
import type { Paginated, SalesInvoiceListItem } from '@msm/shared';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { FilterBar, FilterSelect, SearchInput } from '@/components/ui/Filters';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { formatCurrency, formatDateTime } from '@/lib/format';
import { Badge, DateRange, Tabs, useSales } from './common';

const STATUS = [
  { value: '', label: 'All' },
  { value: 'DUE', label: 'Balance due' },
  { value: 'RETURNED', label: 'Returned' },
  { value: 'CANCELLED', label: 'Cancelled' },
] as const;

export function SalesInvoicesPage() {
  const { branchId, picker } = useStoreBranch();
  const [f, setF] = useState({ search: '', from: '', to: '', status: '' as (typeof STATUS)[number]['value'], gst: '', page: 1 });
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, page: 1, ...patch }));
  const { data, isLoading } = useSales<Paginated<SalesInvoiceListItem>>('invoices', { ...f, branchId });

  const columns: Column<SalesInvoiceListItem>[] = [
    { header: 'Invoice', cell: (i) => <><Link to={`/sales/invoices/${i.id}`} className="font-medium whitespace-nowrap text-brand-700 hover:underline">{i.invoiceNumber}</Link><div className="text-xs whitespace-nowrap text-slate-500">{formatDateTime(i.createdAt)}</div></> },
    { header: 'Customer', cell: (i) => <>{i.customerName}<div className="text-xs text-slate-500">{i.customerPhone}</div></> },
    { header: 'Products', cell: (i) => <span className="line-clamp-2 min-w-40">{i.items}</span> },
    { header: 'Bill', cell: (i) => (i.isGst ? 'GST' : 'Non-GST') },
    { header: 'Total', className: 'text-right', cell: (i) => formatCurrency(i.total) },
    { header: 'Received', className: 'text-right', cell: (i) => formatCurrency(i.paid) },
    {
      header: 'Status',
      cell: (i) => (
        <div className="flex flex-wrap gap-1">
          {i.status === 'CANCELLED' ? <Badge tone="red">Cancelled</Badge> : i.due > 0 ? <Badge tone="amber">Due {formatCurrency(i.due)}</Badge> : <Badge tone="green">Paid</Badge>}
          {i.returned > 0 && <Badge tone="blue">Returned {formatCurrency(i.returned)}</Badge>}
        </div>
      ),
    },
    { header: 'By', cell: (i) => <>{i.createdBy}<div className="text-xs text-slate-500">{i.branch}</div></> },
  ];
  return (
    <div>
      <PageHeader title="Sales Invoices" description="Bills of the Sales & Trading department" actions={picker} />
      <FilterBar>
        <Tabs label="Invoice status" value={f.status} onChange={(status) => set({ status })} options={[...STATUS]} />
        <SearchInput onSearch={(search) => search !== f.search && set({ search })} placeholder="Invoice, customer, mobile, IMEI, product" className="w-72!" />
        <FilterSelect value={f.gst} onChange={(gst) => set({ gst })} placeholder="GST and non-GST" options={[{ value: 'true', label: 'GST bills' }, { value: 'false', label: 'Non-GST bills' }]} />
        <DateRange from={f.from} to={f.to} onChange={(from, to) => set({ from, to })} />
      </FilterBar>
      <DataTable columns={columns} rows={data?.items} rowKey={(i) => i.id} isLoading={isLoading} emptyMessage="No invoices found" />
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={(page) => set({ page })} />}
    </div>
  );
}
