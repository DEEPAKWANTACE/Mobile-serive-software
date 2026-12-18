import { useState } from 'react';
import type { Paginated, SalesAuditRow } from '@msm/shared';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { FilterBar, SearchInput } from '@/components/ui/Filters';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { formatDateTime } from '@/lib/format';
import { DateRange, useSales } from './common';

/** Who changed what in the Sales department. */
export function SalesHistoryPage() {
  const { branchId, picker } = useStoreBranch();
  const [f, setF] = useState({ search: '', from: '', to: '', page: 1 });
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, page: 1, ...patch }));
  const { data, isLoading } = useSales<Paginated<SalesAuditRow>>('audit', { ...f, branchId });
  const columns: Column<SalesAuditRow>[] = [
    { header: 'Date', cell: (r) => <span className="whitespace-nowrap">{formatDateTime(r.at)}</span> },
    { header: 'Action', cell: (r) => <span className="font-medium whitespace-nowrap first-letter:uppercase inline-block">{r.action}</span> },
    { header: 'Details', cell: (r) => <span className="break-words text-slate-600">{r.details}</span> },
    { header: 'By', cell: (r) => <>{r.by}<div className="text-xs text-slate-500">{r.branch}</div></> },
  ];
  return (
    <div>
      <PageHeader title="Change History" description="Every purchase, sale, stock and payment change, with the person and time" actions={picker} />
      <FilterBar>
        <SearchInput onSearch={(search) => search !== f.search && set({ search })} placeholder="Action or person" />
        <DateRange from={f.from} to={f.to} onChange={(from, to) => set({ from, to })} />
      </FilterBar>
      <DataTable columns={columns} rows={data?.items} rowKey={(r) => r.id} isLoading={isLoading} emptyMessage="No changes found" />
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={(page) => set({ page })} />}
    </div>
  );
}
