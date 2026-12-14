import type React from 'react';
import { ManagerAlerts } from '@/features/manager/BranchInsightsPage';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  Boxes,
  CalendarClock,
  CircleDollarSign,
  ClipboardList,
  Clock,
  FilePlus2,
  HandCoins,
  Inbox,
  PackageCheck,
  PackageSearch,
  PhoneCall,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  ShieldAlert,
  TestTube2,
  Truck,
  UserCheck,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import {
  JOB_STATUS_LABELS,
  ROLES,
  type BranchStoreDashboardDto,
  type JobStatus,
  type TransferDto,
  type DayBookDto,
  type PendingCollectionSummaryDto,
  type Paginated,
  type PartRequestDto,
  type StockRowDto,
  type AuthUser,
  type EngineerWorkloadDto,
  type JobListItemDto,
  type JobStatsDto,
  type JobTrendDto,
} from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Modal } from '@/components/ui/Modal';
import { inputClass } from '@/components/ui/Field';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { useAuth } from '@/features/auth/auth-context';
import { AssignEngineerDialog } from '@/features/jobs/AssignEngineerDialog';
import { api } from '@/lib/api-client';
import { useList } from '@/lib/crud';
import { formatCurrency, formatJobNumber, timeAgo, todayIso } from '@/lib/format';
import { JobStatusBadge } from '@/features/jobs/JobStatusBadge';
import { InlineJobStatus } from '@/features/jobs/InlineJobStatus';
import { SearchInput } from '@/components/ui/Filters';
import { StatCard } from './StatCard';
import { DashboardHero, HeroAction } from './DashboardHero';
import { TrendChart } from '@/components/charts/TrendChart';
import { BarList } from '@/components/charts/BarList';
import { FranchisePicker, type FranchiseSelection } from './FranchisePicker';
import { AgeBadge, OverdueCard } from './OverdueCard';
import { CancelTransferButton, TransferResponseButtons } from '@/features/jobs/TransferActions';
import { DashboardSummary } from './DashboardSummary';
import { PaymentSummary } from './PaymentSummary';
import { CentralDashboard } from '@/features/purchase/CentralDashboard';

const useStats = () => useQuery({ queryKey: ['jobs', 'stats'], queryFn: () => api.get<JobStatsDto>('/jobs/stats') });

const jobLink = (j: JobListItemDto) => (
  <Link to={`/jobs/${j.id}`} className="font-mono text-sm font-semibold whitespace-nowrap text-brand-600 hover:underline">
    {formatJobNumber(j.jobNumber)}
  </Link>
);

const link = (to: string, label: string, Icon: React.ComponentType<{ className?: string }>) => (
  <Link to={to}>
    <HeroAction>
      <Icon className="size-4" />
      {label}
    </HeroAction>
  </Link>
);

function heroActions(role: string, onFindJob: () => void) {
  switch (role) {
    case ROLES.CCO:
    case ROLES.BRANCH_MANAGER:
      return (
        <>
          {link('/jobs/new', 'New job sheet', Plus)}
          {link('/calling', 'Customer calling', PhoneCall)}
          <button type="button" onClick={onFindJob}>
            <HeroAction>
              <Search className="size-4" />
              Find a job
            </HeroAction>
          </button>
        </>
      );
    case ROLES.ENGINEER:
      return link('/jobs', 'My jobs', ClipboardList);
    case ROLES.STOREKEEPER:
      return (
        <>
          {link('/store/requests', 'Part requests', Inbox)}
          {link('/store/purchase-orders', 'Purchase orders', ClipboardList)}
          {link('/store/stock', 'Stock', Boxes)}
        </>
      );
    case ROLES.CENTRAL_STOREKEEPER:
      return (
        <>
          {link('/store/purchase-orders', 'Branch orders', Inbox)}
          {link('/store/stock', 'Central stock', Boxes)}
          {link('/central/supplies', 'Supply records', ClipboardList)}
        </>
      );
    case ROLES.ACCOUNTS:
      return (
        <>
          {link('/accounts/day-book', 'Day book', Wallet)}
          {link('/reports', 'Reports', ClipboardList)}
        </>
      );
    case ROLES.SUPER_ADMIN:
      return (
        <>
          {link('/reports', 'Reports', ClipboardList)}
          {link('/accounts/day-book', 'Day book', Wallet)}
          {link('/jobs', 'All jobs', Search)}
        </>
      );
    default:
      return null;
  }
}

export function DashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [findJobOpen, setFindJobOpen] = useState(false);
  const [jobSearch, setJobSearch] = useState('');
  if (!user) return null;

  const findJob = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const search = jobSearch.trim();
    if (!search) return;
    setFindJobOpen(false);
    navigate(`/jobs?search=${encodeURIComponent(search)}`);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <DashboardHero user={user} actions={heroActions(user.role, () => setFindJobOpen(true))} />
      {user.role === ROLES.ENGINEER && <EngineerDashboard />}
      {user.role === ROLES.STOREKEEPER && <StoreDashboard />}
      {user.role === ROLES.CENTRAL_STOREKEEPER && <CentralDashboard />}
      {user.role === ROLES.ACCOUNTS && <AccountsDashboard />}
      {user.role === ROLES.SUPER_ADMIN && <AdminDashboard user={user} />}
      {user.role === ROLES.BRANCH_MANAGER && <ManagerAlerts />}
      {(user.role === ROLES.BRANCH_MANAGER || user.role === ROLES.CCO) && <BranchDashboard user={user} />}
      <Modal open={findJobOpen} onClose={() => setFindJobOpen(false)} title="Find a job" size="sm">
        <form onSubmit={findJob} className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-slate-700">Search jobs</span>
            <input
              type="search"
              value={jobSearch}
              onChange={(event) => setJobSearch(event.target.value)}
              placeholder="Mobile, job no., customer or device"
              className={inputClass}
              data-autofocus
            />
          </label>
          <p className="text-xs text-slate-500">You can also search by IMEI, serial number, city or problem.</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setFindJobOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!jobSearch.trim()}>
              <Search className="size-4" /> Find job
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

/** Section heading between dashboard blocks. */
function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">{children}</h2>;
}

// ─── Accounts ───────────────────────────────────────────────────────────────

function AccountsDashboard() {
  const book = useQuery({ queryKey: ['accounts', 'day-book', 'today'], queryFn: () => api.get<DayBookDto>('/accounts/day-book') });
  const pending = useQuery({ queryKey: ['calling', 'summary', 'dash'], queryFn: () => api.get<PendingCollectionSummaryDto>('/calling/summary') });
  const money = (v?: number) => (v === undefined ? undefined : formatCurrency(v));
  return (
    <>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <StatCard label="Received today" value={money(book.data?.received.total)} to="/accounts/day-book" tone="brand" icon={Banknote} />
        <StatCard label="Expenses today" value={money(book.data?.expenses.total)} to="/accounts/day-book" icon={Receipt} />
        <StatCard label="Net today" value={money(book.data?.net)} to="/accounts/day-book" tone="brand" icon={CircleDollarSign} />
        <StatCard label="Cash in hand" value={money(book.data?.cashInHand)} to="/accounts/day-book" icon={Wallet} />
        <StatCard label="Pending collection" value={money(pending.data?.ready.amount)} to="/calling" tone="warning" icon={HandCoins} />
      </div>
      <DashboardSummary linkable={false} />
      <TrendCard />
    </>
  );
}

// ─── Storekeeper ────────────────────────────────────────────────────────────

function StoreDashboard() {
  const q = useQuery({
    queryKey: ['inventory', 'branch-dashboard'],
    queryFn: () => api.get<BranchStoreDashboardDto>('/inventory/branch-dashboard'),
    refetchInterval: 120_000,
  });
  const d = q.data;

  const needOrder = (d?.lowStockAlert ?? 0) + (d?.outOfStock ?? 0);

  return (
    <div className="space-y-4">
      {needOrder > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <div className="flex items-center gap-3 text-sm text-amber-900">
            <AlertTriangle className="size-5 shrink-0 text-amber-600" />
            <span>
              <b>{needOrder} spare part{needOrder === 1 ? '' : 's'}</b> {needOrder === 1 ? 'is' : 'are'} at or below the minimum level ({d?.lowStockAlert} low, {d?.outOfStock} out of stock). Order from the Main Store now.
            </span>
          </div>
          <Link to="/store/purchase-orders?new=low" className="rounded-lg bg-amber-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-amber-700">
            Order now
          </Link>
        </div>
      )}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <StatCard label="Total Available Stock" value={d?.totalAvailableStock} to="/store/stock" tone="brand" icon={PackageCheck} />
        <StatCard label="Stock Value" value={d ? formatCurrency(d.stockValue) : undefined} to="/store/stock" tone="info" icon={Wallet} />
        <StatCard label="Pending Receiving" value={d?.pendingReceiving} to="/store/transfers" tone={d?.pendingReceiving ? 'warning' : 'default'} icon={ArrowLeftRight} hint="View Details →" />
        <StatCard label="Today's Received" value={d?.todayReceived} to="/store/ledger" tone="brand" icon={Inbox} />
        <StatCard label="Low Stock Alert" value={d?.lowStockAlert} to="/store/stock?view=low" tone={d?.lowStockAlert ? 'critical' : 'default'} icon={AlertTriangle} />
        <StatCard label="Out of Stock" value={d?.outOfStock} to="/store/stock?view=out" tone={d?.outOfStock ? 'critical' : 'default'} icon={PackageSearch} />
        <StatCard label="Today's Consumption" value={d?.todayConsumption} to="/store/reports" icon={Wrench} />
        <StatCard label="Pending Spare Parts" value={d?.pendingSpareParts} to="/store/requests" tone={d?.pendingSpareParts ? 'warning' : 'default'} icon={Clock} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Stock Receiving" subtitle="Verify physical stock before clicking Receive">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2">Transfer No.</th>
                  <th className="py-2 pr-2">Dispatch Date</th>
                  <th className="py-2 pr-2">Product</th>
                  <th className="py-2 pr-2 text-right">Qty</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(d?.recentReceiving ?? []).map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 pr-2 font-mono font-semibold">{r.transferNo}</td>
                    <td className="py-2 pr-2">{r.dispatchDate}</td>
                    <td className="py-2 pr-2">{r.product}</td>
                    <td className="py-2 pr-2 text-right">{r.quantity}</td>
                    <td className="py-2">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${r.status === 'RECEIVED' ? 'bg-emerald-50 text-emerald-700' : r.status === 'SENT' ? 'bg-amber-50 text-amber-700' : 'bg-rose-50 text-rose-700'}`}>
                        {r.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {!d?.recentReceiving?.length && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-400">
                      No incoming dispatches
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Branch Inventory" subtitle="Current branch spare part availability">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2">Brand</th>
                  <th className="py-2 pr-2">Model</th>
                  <th className="py-2 pr-2">Part Name</th>
                  <th className="py-2 pr-2 text-right">Available Qty</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(d?.inventoryPreview ?? []).map((item) => (
                  <tr key={item.partId}>
                    <td className="py-2 pr-2">{item.brand ?? '–'}</td>
                    <td className="py-2 pr-2">{item.model ?? '–'}</td>
                    <td className="py-2 pr-2">
                      {item.partName}
                      {item.color ? ` (${item.color})` : ''}
                    </td>
                    <td className="py-2 pr-2 text-right font-semibold">{item.availableQty}</td>
                    <td className="py-2">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${item.status === 'In Stock' ? 'bg-emerald-50 text-emerald-700' : item.status === 'Low Stock' ? 'bg-amber-50 text-amber-700' : 'bg-rose-50 text-rose-700'}`}>
                        {item.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}

// ─── Engineer ───────────────────────────────────────────────────────────────

function EngineerDashboard() {
  const stats = useStats();
  const by = stats.data?.today.byStatus;
  const all = stats.data?.byStatus;

  const incoming = useQuery({ queryKey: ['jobs', 'transfers', 'incoming'], queryFn: () => api.get<TransferDto[]>('/jobs/transfers?direction=incoming') });
  const outgoing = useQuery({ queryKey: ['jobs', 'transfers', 'outgoing'], queryFn: () => api.get<TransferDto[]>('/jobs/transfers?direction=outgoing') });
  const accepted = useQuery({ queryKey: ['jobs', 'transfers', 'accepted'], queryFn: () => api.get<TransferDto[]>('/jobs/transfers?direction=incoming&status=ACCEPTED') });
  const acceptedToday = (accepted.data ?? []).filter((t) => t.respondedAt && new Date(t.respondedAt).toDateString() === new Date().toDateString());

  const card = (
    label: string,
    st: JobStatus,
    icon: React.ComponentType<{ className?: string }>,
    tone?: 'default' | 'warning' | 'brand' | 'good' | 'critical',
  ) => (
    <StatCard
      label={label}
      value={all?.[st]}
      icon={icon}
      tone={tone}
      to={`/jobs?status=${st}`}
    />
  );

  return (
    <>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {card('To repair', 'IN_REPAIR', Wrench, 'good')}
        <StatCard
          label="Pending"
          value={all?.ASSIGNED}
          tone="warning"
          icon={Inbox}
          hint={by ? `Waiting for diagnosis · ${by.ASSIGNED} today` : 'Waiting for diagnosis'}
          to="/jobs?status=ASSIGNED"
        />
        {card('Awaiting CCO', 'AWAITING_APPROVAL', Clock)}
        <StatCard
          label="RR · Repeat repair"
          value={stats.data?.repeatRepairs}
          tone={stats.data?.repeatRepairs ? 'critical' : 'default'}
          icon={RotateCcw}
          hint="Came back after an earlier repair"
          to="/jobs?repeat=true&open=true"
        />
        {card('Repair done', 'REPAIRED', PackageCheck)}
        {card('Testing', 'TESTING', TestTube2)}
        {card('Spare not available', 'SPARE_PENDING', PackageSearch, 'warning')}
        {card('Return without repair (RWR)', 'RWR_PENDING', ShieldAlert, 'warning')}
        <StatCard label="Transfer job" value={stats.data?.transferJobs} icon={ArrowLeftRight} hint="Requests in / out, accepted today, or to L4" to="/#engineer-transfers" />
      </div>
      <div id="engineer-transfers" className="scroll-mt-4" />
      {!!incoming.data?.length && (
        <Card title={`Transfer requests for you (${incoming.data.length})`} icon={ArrowLeftRight} subtitle="Accept to take over the job">
          <ul className="divide-y divide-slate-100">
            {incoming.data.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="text-sm">
                  <Link to={`/jobs/${t.job.id}`} className="font-mono font-semibold text-brand-600 hover:underline">
                    {t.job.jobNumber}
                  </Link>{' '}
                  · {t.job.device} · from <span className="font-medium">{t.from.name}</span>
                  <div className="text-xs text-slate-500">
                    “{t.reason}” · {timeAgo(t.createdAt)} ago
                  </div>
                </div>
                <TransferResponseButtons transferId={t.id} />
              </li>
            ))}
          </ul>
        </Card>
      )}
      {!!acceptedToday.length && (
        <Card title={`Transferred to you today (${acceptedToday.length})`} icon={ArrowLeftRight} subtitle="Jobs you accepted — now in your queue">
          <ul className="divide-y divide-slate-100">
            {acceptedToday.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                <span>
                  <Link to={`/jobs/${t.job.id}`} className="font-mono font-semibold text-brand-600 hover:underline">{t.job.jobNumber}</Link>
                  {' '}· {t.job.device} · from <span className="font-medium">{t.from.name}</span>
                </span>
                <JobStatusBadge status={t.job.status} />
              </li>
            ))}
          </ul>
        </Card>
      )}
      {!!outgoing.data?.length && (
        <Card title="Your transfer requests" icon={ArrowLeftRight} subtitle="Waiting for the other engineer to accept">
          <ul className="divide-y divide-slate-100">
            {outgoing.data.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                <span>
                  <span className="font-mono font-semibold">{t.job.jobNumber}</span> → {t.to.name} · {timeAgo(t.createdAt)} ago
                </span>
                <CancelTransferButton transferId={t.id} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

// ─── Super Admin: franchise view ────────────────────────────────────────────

function AdminDashboard({ user }: { user: AuthUser }) {
  const [view, setView] = useState<FranchiseSelection>({ stateId: '', cityId: '', branchId: '' });
  return (
    <>
      <FranchisePicker value={view} onChange={setView} />
      <BranchDashboard key={view.branchId} user={user} branchId={view.branchId || undefined} />
    </>
  );
}

type SectionKey = 'trend' | 'stages' | 'summary' | 'overdue' | 'ready' | 'approval' | 'spares' | 'queue';

// ─── Branch manager / CCO / Super Admin ─────────────────────────────────────

function BranchDashboard({ user, branchId }: { user: AuthUser; branchId?: string }) {
  const navigate = useNavigate();
  // Super Admin looking at one branch behaves like that branch's dashboard.
  const isSuperAdmin = user.role === ROLES.SUPER_ADMIN && !branchId;
  const [dateModalOpen, setDateModalOpen] = useState(false);
  const [customFrom, setCustomFrom] = useState(todayIso());
  const [customTo, setCustomTo] = useState(todayIso());

  // Box numbers count the branch the phone is at, so the list a box opens uses the same rule.
  const boxLink = (query: string) => `/jobs?${query}&current=true${branchId ? `&branchId=${branchId}` : ''}`;

  const openDateFilteredJobs = (from?: string, to?: string) => {
    setDateModalOpen(false);
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (branchId) params.set('branchId', branchId);
    // The "Today's jobs" box counts phones at this branch; keep its Today list in step with that number.
    if (from === todayIso() && to === todayIso()) params.set('current', 'true');
    navigate(`/jobs${params.toString() ? `?${params.toString()}` : ''}`);
  };
  const stats = useQuery({
    queryKey: ['jobs', 'stats', branchId],
    queryFn: () => api.get<JobStatsDto>(`/jobs/stats${branchId ? `?branchId=${branchId}` : ''}`),
  });
  const by = stats.data?.byStatus;
  const queue = useList<JobListItemDto>('jobs', { status: 'RECEIVED', sort: 'oldest', pageSize: 10, here: true, branchId });
  const approvals = useList<JobListItemDto>('jobs', { status: 'AWAITING_APPROVAL', sort: 'oldest', pageSize: 20, owned: true, branchId });
  const spares = useList<JobListItemDto>('jobs', { status: 'SPARE_PENDING', sort: 'oldest', pageSize: 20, here: true, branchId });
  const ready = useList<JobListItemDto>('jobs', { status: 'READY_FOR_DELIVERY', sort: 'oldest', pageSize: 50, owned: true, branchId });
  const followUps = useQuery({
    queryKey: ['calling', 'summary', 'dash', branchId],
    queryFn: () => api.get<PendingCollectionSummaryDto>(`/calling/summary${branchId ? `?branchId=${branchId}` : ''}`),
  });
  const rwr = useList<JobListItemDto>('jobs', { status: 'RWR', sort: 'oldest', pageSize: 50, owned: true, branchId });
  const collection = [...(ready.data?.items ?? []), ...(rwr.data?.items ?? [])];
  const toCollect = collection.reduce((s, j) => s + Math.max(0, (j.status === 'RWR' ? 0 : (j.quotedAmount ?? 0)) - j.paid), 0);
  const engineerBranch = user.branch?.id ?? branchId;
  const engineers = useQuery({
    queryKey: ['engineers', engineerBranch],
    queryFn: () => api.get<EngineerWorkloadDto[]>(`/jobs/engineers?branchId=${engineerBranch}`),
    enabled: !!engineerBranch,
  });
  const [assigning, setAssigning] = useState<JobListItemDto | null>(null);
  const withEngineer = by ? (['ASSIGNED', 'IN_REPAIR', 'REPAIRED', 'TESTING'] as const).reduce((s, st) => s + by[st], 0) : undefined;

  // Sections below the boxes open one at a time; none is open to start with.
  const [section, setSection] = useState<SectionKey | null>(null);
  const sections: { key: SectionKey; label: string; count?: number }[] = [
    { key: 'trend', label: 'Jobs in & out' },
    { key: 'stages', label: 'Where jobs are now' },
    { key: 'summary', label: 'Job summary' },
    { key: 'overdue', label: 'Overdue' },
    { key: 'ready', label: 'Ready for collection', count: collection.length },
    { key: 'approval', label: 'Customer approval', count: approvals.data?.total },
    { key: 'spares', label: 'Spare parts', count: spares.data?.total },
    // Only phones arriving at a main office (L4) wait here.
    ...(queue.data?.items.length ? [{ key: 'queue' as const, label: 'Waiting for engineer', count: queue.data.total }] : []),
  ];

  const branchCol = isSuperAdmin ? [{ header: 'Branch', cell: (j: JobListItemDto) => j.branch.code }] : [];

  const approvalColumns: Column<JobListItemDto>[] = [
    { header: 'Job no.', cell: jobLink },
    {
      header: 'Customer',
      cell: (j) => (
        <div>
          <div className="font-medium">{j.customer.name}</div>
          <a href={`tel:${j.customer.phone}`} className="text-xs text-brand-600 hover:underline">
            📞 {j.customer.phone}
          </a>
        </div>
      ),
    },
    { header: 'Device', cell: (j) => j.device },
    { header: 'Estimate', cell: (j) => <span className="font-semibold">{j.quotedAmount !== null ? formatCurrency(j.quotedAmount) : '—'}</span> },
    { header: 'Engineer', cell: (j) => j.assignedEngineer?.name ?? '—' },
    ...branchCol,
    {
      header: '',
      className: 'text-right',
      cell: (j) => (
        <Link to={`/jobs/${j.id}`}>
          <Button size="sm">Record answer</Button>
        </Link>
      ),
    },
  ];

  const queueColumns: Column<JobListItemDto>[] = [
    { header: 'Job no.', cell: jobLink },
    { header: 'Waiting', cell: (j) => <span className="text-slate-600">{timeAgo(j.createdAt)}</span> },
    { header: 'Device', cell: (j) => j.device },
    { header: 'Faults', cell: (j) => <span className="text-slate-600">{j.faults.join(', ')}</span> },
    ...branchCol,
    {
      header: '',
      className: 'text-right',
      cell: (j) => (
        <Button size="sm" onClick={() => setAssigning(j)}>
          Assign
        </Button>
      ),
    },
  ];

  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="With engineers" value={withEngineer} to={boxLink('view=engineers')} tone="brand" icon={Wrench} hint="Diagnosis, repair & testing" />
        <StatCard label="Ready for collection" value={by ? by.READY_FOR_DELIVERY + by.RWR : undefined} to={boxLink('view=ready')} tone="good" icon={PackageCheck} hint={toCollect > 0 ? `${formatCurrency(toCollect)} to collect` : undefined} />
        <StatCard label="Approval needed" value={by?.AWAITING_APPROVAL} to={boxLink('status=AWAITING_APPROVAL')} tone={by?.AWAITING_APPROVAL ? 'warning' : 'default'} icon={PhoneCall} hint="Call these customers" />
        <StatCard
          label="RR · Repeat repair"
          value={stats.data?.repeatRepairs}
          to={`/jobs?repeat=true&open=true${branchId ? `&branchId=${branchId}` : ''}`}
          tone={stats.data?.repeatRepairs ? 'critical' : 'default'}
          icon={RotateCcw}
          hint="Open jobs that came back"
        />
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <MiniStat label="Spare not available" value={by?.SPARE_PENDING} icon={PackageSearch} to={boxLink('status=SPARE_PENDING')} />
        <MiniStat label="Follow-ups due" value={followUps.data?.followUpsDue} icon={CalendarClock} to="/calling?list=due" />
        <MiniStat label="At L4 / in transit" value={stats.data?.atL4} icon={Truck} to="/l4" />
        <MiniStat label="Customer rejected" value={by?.CUSTOMER_REJECTED} icon={ShieldAlert} to={boxLink('status=CUSTOMER_REJECTED')} />
        <MiniStat label="Delivered" value={by?.DELIVERED} icon={FilePlus2} to={boxLink('status=DELIVERED')} />
        <button
          type="button"
          onClick={() => setDateModalOpen(true)}
          className="text-left w-full focus-visible:outline-none"
        >
          <MiniStat
            label="Today's jobs"
            value={stats.data?.receivedToday}
            icon={Users}
          />
        </button>
      </div>

      <Modal open={dateModalOpen} onClose={() => setDateModalOpen(false)} title="Select Jobs Date Range" size="sm">
        <div className="space-y-4">
          <p className="text-xs text-slate-500">Filter jobs list by date received:</p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const t = todayIso();
                openDateFilteredJobs(t, t);
              }}
            >
              Today
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const y = todayIso(-1);
                openDateFilteredJobs(y, y);
              }}
            >
              Yesterday
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const now = new Date();
                const from = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
                const to = todayIso();
                openDateFilteredJobs(from, to);
              }}
            >
              This Month
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const now = new Date();
                const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
                const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);
                const from = `${lastMonth.getFullYear()}-${String(lastMonth.getMonth() + 1).padStart(2, '0')}-01`;
                const to = `${lastMonthEnd.getFullYear()}-${String(lastMonthEnd.getMonth() + 1).padStart(2, '0')}-${String(lastMonthEnd.getDate()).padStart(2, '0')}`;
                openDateFilteredJobs(from, to);
              }}
            >
              Last Month
            </Button>
          </div>

          <div className="border-t border-slate-200 pt-3">
            <span className="block mb-2 text-xs font-semibold text-slate-700">Custom Date Range</span>
            <div className="flex gap-2 mb-3">
              <input
                type="date"
                value={customFrom}
                max={customTo}
                onChange={(e) => setCustomFrom(e.target.value)}
                className={`${inputClass} text-xs`}
              />
              <input
                type="date"
                value={customTo}
                min={customFrom}
                onChange={(e) => setCustomTo(e.target.value)}
                className={`${inputClass} text-xs`}
              />
            </div>
            <Button
              className="w-full"
              size="sm"
              onClick={() => openDateFilteredJobs(customFrom, customTo)}
            >
              View Jobs
            </Button>
          </div>

          <div className="border-t border-slate-100 pt-2 text-center">
            <button
              type="button"
              onClick={() => openDateFilteredJobs()}
              className="text-xs text-brand-600 hover:underline font-medium"
            >
              View All Jobs (No Date Filter)
            </button>
          </div>
        </div>
      </Modal>

      {/* CCO: job summary first, then the payment summary. */}
      {user.role === ROLES.CCO && <DashboardSummary branchId={branchId} />}

      <PaymentSummary branchId={branchId} />

      {/* Temporarily keep the remaining dashboard sections hidden from CCO users. */}
      {user.role !== ROLES.CCO && (
        <>
          <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1" role="tablist" aria-label="Dashboard sections">
            {sections.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={section === t.key}
                onClick={() => setSection((current) => (current === t.key ? null : t.key))}
                className={`rounded-md px-3 py-1.5 text-sm font-medium ${section === t.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {t.label}{t.count === undefined ? '' : ` (${t.count})`}
              </button>
            ))}
          </div>

          {section === 'trend' && (
          <TrendCard branchId={branchId} />
          )}
          {section === 'stages' && (
          <Card title="Where jobs are now" subtitle="Phones at this branch, by stage" icon={ClipboardList}>
            <BarList
              items={by ? PIPELINE.map(([st, label]) => ({ key: st, label, value: by[st], to: boxLink(`status=${st}`) })) : []}
              emptyText="Loading…"
            />
          </Card>
          )}
          {section === 'summary' && (
          <DashboardSummary branchId={branchId} />
          )}
          {section === 'overdue' && (
          <OverdueCard branchId={branchId} />
          )}
          {section === 'ready' && (
          <Card
            title={`Ready for collection (${collection.length})`}
            subtitle="Call the customer, then deliver & bill"
            icon={PackageCheck}
            actions={toCollect > 0 && <span className="text-sm font-medium text-slate-700">To collect: {formatCurrency(toCollect)}</span>}
          >
            <DataTable
              columns={[
                { header: 'Job no.', cell: jobLink },
                {
                  header: 'Customer',
                  cell: (j) => (
                    <div>
                      <div className="font-medium">{j.customer.name}</div>
                      <a href={`tel:${j.customer.phone}`} className="text-xs text-brand-600 hover:underline">
                        📞 {j.customer.phone}
                      </a>
                    </div>
                  ),
                },
                { header: 'Device', cell: (j) => j.device },
                { header: 'Status', cell: (j) => <JobStatusBadge status={j.status} /> },
                {
                  header: 'Balance',
                  cell: (j) => {
                    const bal = (j.status === 'RWR' ? 0 : (j.quotedAmount ?? 0)) - j.paid;
                    return <span className={`font-semibold ${bal < 0 ? 'text-orange-700' : ''}`}>{bal < 0 ? `Refund ${formatCurrency(-bal)}` : formatCurrency(bal)}</span>;
                  },
                },
                { header: 'Waiting', cell: (j) => <span className="text-slate-600">{timeAgo(j.createdAt)}</span> },
                ...branchCol,
                {
                  header: '',
                  className: 'text-right',
                  cell: (j) => (
                    <Link to={`/jobs/${j.id}`}>
                      <Button size="sm">Deliver</Button>
                    </Link>
                  ),
                },
              ]}
              rows={collection}
              rowKey={(j) => j.id}
              isLoading={ready.isLoading || rwr.isLoading}
              emptyMessage="No phones waiting for collection"
            />
          </Card>
          )}
          {section === 'approval' && (
          <Card title="Customer approval needed" subtitle="Call and record the customer's answer" icon={PhoneCall}>
            <DataTable
              columns={approvalColumns}
              rows={approvals.data?.items}
              rowKey={(j) => j.id}
              isLoading={approvals.isLoading}
              emptyMessage="No estimates waiting for customer approval"
            />
          </Card>
          )}
          {section === 'spares' && (
            <Card title="Waiting for spare parts" icon={PackageSearch}>
              <DataTable
                columns={[
                  { header: 'Job no.', cell: jobLink },
                  { header: 'Part needed', cell: (j) => <span className="font-medium">{j.sparePart}</span> },
                  { header: 'Device', cell: (j) => j.device },
                  { header: 'Engineer', cell: (j) => j.assignedEngineer?.name ?? '—' },
                  ...branchCol,
                ]}
                rows={spares.data?.items}
                rowKey={(j) => j.id}
                isLoading={spares.isLoading}
                emptyMessage="No jobs waiting for spare parts"
              />
            </Card>
          )}
          {section === 'queue' && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <Card
              title="Waiting for an engineer"
              subtitle="Oldest first"
              icon={UserCheck}
              className={isSuperAdmin ? 'lg:col-span-3' : 'lg:col-span-2'}
              actions={
                (queue.data?.total ?? 0) > 10 && (
                  <Link to="/jobs" className="text-sm text-brand-600 hover:underline">
                    View all {queue.data?.total}
                  </Link>
                )
              }
            >
              <DataTable columns={queueColumns} rows={queue.data?.items} rowKey={(j) => j.id} isLoading={queue.isLoading} emptyMessage="All jobs are assigned 🎉" />
            </Card>

            {!isSuperAdmin && (
              <Card title="Engineer workload" subtitle="Open jobs per engineer" icon={Users} className="h-fit">
                <BarList
                  items={(engineers.data ?? []).map((e) => ({ key: e.id, label: e.name, value: e.openJobs }))}
                  emptyText={engineers.isLoading ? 'Loading…' : 'No active engineers'}
                />
              </Card>
            )}
          </div>
          )}
        </>
      )}

      <AssignEngineerDialog
        job={
          assigning
            ? { id: assigning.id, jobNumber: assigning.jobNumber, branchId: assigning.currentBranch.id, assignedEngineerId: null }
            : null
        }
        onClose={() => setAssigning(null)}
      />
    </>
  );
}

// ─── Shared dashboard pieces ────────────────────────────────────────────────

/** Workflow stages shown in the "where jobs are now" bars, in workflow order. */
const PIPELINE: [JobStatus, string][] = [
  ['ASSIGNED', 'Diagnosis'],
  ['AWAITING_APPROVAL', 'Customer approval'],
  ['IN_REPAIR', 'In repair'],
  ['SPARE_PENDING', 'Spare not available'],
  ['REPAIRED', 'Repaired'],
  ['TESTING', 'Testing'],
  ['READY_FOR_DELIVERY', 'Ready (OK)'],
  ['RWR', 'Ready (RWR)'],
];

// Validated categorical slots 1 & 2 (blue / orange) — see the dataviz palette.
const SERIES = [
  { key: 'received', label: 'Received', color: '#2a78d6' },
  { key: 'delivered', label: 'Delivered', color: '#eb6834' },
];

function TrendCard({ branchId }: { branchId?: string }) {
  const [days, setDays] = useState(14);
  const trend = useQuery({
    queryKey: ['jobs', 'trend', days, branchId],
    queryFn: () => api.get<JobTrendDto>(`/jobs/trend?days=${days}${branchId ? `&branchId=${branchId}` : ''}`),
  });
  const totals = (trend.data ?? []).reduce((t, d) => ({ in: t.in + d.received, out: t.out + d.delivered }), { in: 0, out: 0 });
  return (
    <Card
      title="Jobs in & out"
      subtitle={`Last ${days} days · ${totals.in} received · ${totals.out} delivered`}
      icon={CalendarClock}
      className="h-full"
      actions={
        <div className="inline-flex rounded-md border border-slate-200 p-0.5 text-xs">
          {[7, 14, 30].map((d) => (
            <button key={d} type="button" onClick={() => setDays(d)} className={`rounded px-2 py-1 ${days === d ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>
              {d}d
            </button>
          ))}
        </div>
      }
    >
      {trend.data ? (
        <TrendChart data={trend.data} series={SERIES} height={300} ariaLabel={`Jobs received and delivered per day, last ${days} days`} />
      ) : (
        <div className="h-[324px] animate-pulse rounded-lg bg-slate-50" />
      )}
    </Card>
  );
}

function MiniStat({ label, value, icon: Icon, to }: { label: string; value: number | undefined; icon: React.ComponentType<{ className?: string }>; to?: string }) {
  const body = (
    <div className="flex items-center gap-3 rounded-xl bg-white px-3.5 py-3 ring-1 ring-slate-200/80 transition hover:shadow-sm">
      <Icon className="size-4 shrink-0 text-slate-400" />
      <div className="min-w-0">
        <div className="truncate text-xs text-slate-500">{label}</div>
        <div className="text-lg leading-tight font-semibold text-slate-900 tabular-nums">{value ?? '–'}</div>
      </div>
    </div>
  );
  return to ? <Link to={to}>{body}</Link> : body;
}
