import { useState } from 'react';
import { Link } from 'react-router';
import { KeyRound, Lock } from 'lucide-react';
import type { SalesBranchOverview } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { formatCurrency, formatDateTime } from '@/lib/format';
import { Badge, Tabs, useSales } from './common';
import { GstinForm } from './SalesGstinGate';

/** Super Admin: every branch in Sales, and which ones are still locked because no GSTIN is entered. */
export function SalesBranchesPage() {
  const { data, isLoading } = useSales<SalesBranchOverview[]>('branches');
  const [show, setShow] = useState<'all' | 'locked' | 'open'>('all');
  const [entering, setEntering] = useState<SalesBranchOverview | null>(null);
  const locked = data?.filter((b) => !b.gstin).length ?? 0;
  const rows = data?.filter((b) => show === 'all' || (show === 'locked') === !b.gstin);

  const columns: Column<SalesBranchOverview>[] = [
    { header: 'Branch', cell: (b) => <><span className="font-medium">{b.name}</span><div className="text-xs text-slate-500">{b.code}</div></> },
    { header: 'Sales', cell: (b) => (b.gstin ? <Badge tone="green">Open</Badge> : <Badge tone="red">Locked: no GSTIN</Badge>) },
    { header: 'GSTIN', cell: (b) => (b.gstin ? <span className="font-mono text-xs">{b.gstin}</span> : <Button size="sm" className="whitespace-nowrap" onClick={() => setEntering(b)}><KeyRound className="size-4" /> Enter GSTIN</Button>) },
    { header: 'Branch Manager, CCO', cell: (b) => (b.staff.length ? <span className="text-slate-600">{b.staff.join(', ')}</span> : <Badge tone="amber">None yet</Badge>) },
    { header: 'Billed this month', className: 'text-right', cell: (b) => <>{formatCurrency(b.monthSales)}<div className="text-xs text-slate-500">{b.monthBills} {b.monthBills === 1 ? 'bill' : 'bills'}</div></> },
    { header: 'Balance due', className: 'text-right', cell: (b) => formatCurrency(b.due) },
    { header: 'Stock', className: 'text-right', cell: (b) => <><span className="whitespace-nowrap">{b.pieces} pieces</span>{b.incoming > 0 && <div className="text-xs text-amber-700">{b.incoming} on the way</div>}</> },
    { header: 'Last bill', cell: (b) => <span className="whitespace-nowrap">{b.lastBillAt ? formatDateTime(b.lastBillAt) : '—'}</span> },
    { header: 'Actions', className: 'text-right', cell: (b) => <Link to={`/sales/settings?branchId=${b.id}`} className="text-sm font-medium whitespace-nowrap text-brand-700 hover:underline">Settings</Link> },
  ];
  return (
    <div>
      <PageHeader title="Branch Overview" description="Sales & Trading in every branch. A branch stays locked until its GSTIN is entered." />
      {locked > 0 && <p className="mb-4 flex items-center gap-2 rounded-lg bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"><Lock className="size-4 shrink-0" aria-hidden /> {locked} {locked === 1 ? 'branch is' : 'branches are'} locked because no GSTIN is entered</p>}
      <div className="mb-4 flex"><Tabs label="Branches" value={show} onChange={setShow} options={[{ value: 'all', label: `All (${data?.length ?? 0})` }, { value: 'locked', label: `Locked (${locked})` }, { value: 'open', label: `Open (${(data?.length ?? 0) - locked})` }]} /></div>
      <DataTable columns={columns} rows={rows} rowKey={(b) => b.id} isLoading={isLoading} emptyMessage={show === 'locked' ? 'No branch is locked' : 'No branches here'} />
      <p className="mt-3 text-xs text-slate-500">The Main Store does not bill customers, so it is not listed. Billed this month leaves out cancelled bills; returns are not taken off.</p>
      <Modal open={!!entering} onClose={() => setEntering(null)} title={`GSTIN of ${entering?.name ?? ''}`} size="sm">{entering && <GstinForm initial="" branchId={entering.id} onDone={() => setEntering(null)} />}</Modal>
    </div>
  );
}
