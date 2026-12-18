import { useRef } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDownToLine, ArrowUpFromLine, Boxes, PackagePlus, SlidersHorizontal, Undo2, Wrench, type LucideIcon } from 'lucide-react';
import { ROLES, STOCK_MOVEMENT_LABELS, STOCK_MOVEMENT_TYPES, type StockLedgerDto, type StockMovementDto, type StockMovementType } from '@msm/shared';
import { PdfExportButton } from '@/components/ui/ExportButtons';
import { useAuth } from '@/features/auth/auth-context';
import { PageNumbers } from '@/features/catalog/parts/filters';
import { ListBar, ListBarRow } from '@/features/catalog/parts/PartsBulkBar';
import { ListMessage, num, PAGE_SIZE, plural, StatusTabs, usePartFilters } from '@/features/catalog/parts/usePartFilters';
import { api } from '@/lib/api-client';
import { toQueryString } from '@/lib/crud';
import { formatCurrency, formatDateTime } from '@/lib/format';
import { fetchAllPages } from '@/lib/print-table';
import { dayLabel, dayOf, LogPart, timeOf } from './StockLog';
import { useStoreBranch } from './useStoreBranch';

type View = 'all' | StockMovementType;
const VIEWS: [View, ...View[]] = ['all', ...STOCK_MOVEMENT_TYPES];
const LABELS: Record<View, string> = { all: 'Everything', ...STOCK_MOVEMENT_LABELS };
const ICONS: Record<StockMovementType, [LucideIcon, string]> = {
  RECEIPT: [PackagePlus, 'bg-emerald-50 text-emerald-700'],
  ISSUE: [Wrench, 'bg-rose-50 text-rose-700'],
  RETURN: [Undo2, 'bg-emerald-50 text-emerald-700'],
  ADJUSTMENT: [SlidersHorizontal, 'bg-amber-50 text-amber-700'],
  TRANSFER_OUT: [ArrowUpFromLine, 'bg-rose-50 text-rose-700'],
  TRANSFER_IN: [ArrowDownToLine, 'bg-emerald-50 text-emerald-700'],
};

/** Every stock change of a branch, newest first and grouped by day: what moved, why, and what was left after it. */
export function StockLedgerPage() {
  const { branchId, picker, needsBranch, branchName } = useStoreBranch();
  const canOpenJobs = useAuth().user?.role !== ROLES.STOREKEEPER;
  const filters = usePartFilters({ branchId, views: VIEWS, dated: true, noun: 'entry' });
  const { view, update } = filters;
  const listTop = useRef<HTMLDivElement>(null);
  const goTo = (p: number) => {
    update({ page: p > 1 ? String(p) : '' });
    listTop.current?.scrollIntoView({ block: 'start' });
  };

  const ledger = useQuery({
    queryKey: ['inventory', 'movements', filters.query],
    queryFn: () => api.get<StockLedgerDto>(`/inventory/movements?${toQueryString({ ...filters.query, type: view === 'all' ? '' : view })}`),
    placeholderData: keepPreviousData,
    enabled: !needsBranch,
  });
  const data = ledger.data;
  const rows = data?.items ?? [];
  const total = data?.total ?? 0;
  const days: { day: string; rows: StockMovementDto[] }[] = [];
  for (const m of rows) {
    const day = dayOf(m.createdAt);
    if (days.at(-1)?.day === day) days.at(-1)!.rows.push(m);
    else days.push({ day, rows: [m] });
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Stock Ledger</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {data && !needsBranch ? (
              <>{plural(total, 'entry')} · <b className="font-semibold text-emerald-700">+{num(data.piecesIn)} in</b> · <b className="font-semibold text-rose-700">−{num(data.piecesOut)} out</b></>
            ) : (
              'Every stock in, issue, return, transfer and adjustment'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          {picker}
          {!needsBranch && (
            <PdfExportButton
              label="Download PDF"
              size="md"
              className="h-10 max-sm:flex-1"
              load={async () => {
                const all = await fetchAllPages((page) =>
                  api.get<StockLedgerDto>(`/inventory/movements?${toQueryString({ ...filters.query, type: view === 'all' ? '' : view, page, pageSize: 200 })}`),
                );
                return {
                  title: 'Stock Ledger',
                  subtitle: `${branchName || 'Branch'} · ${LABELS[view]} · ${all.length} entr${all.length === 1 ? 'y' : 'ies'}`,
                  headers: ['#', 'Date & time', 'Code', 'Part', 'Colour', 'Phone', 'Type', 'Qty', 'Balance', 'Unit cost', 'Reference / Note', 'Job', 'By'],
                  landscape: true,
                  rows: all.map((m, i) => [
                    i + 1,
                    formatDateTime(m.createdAt),
                    m.part.code,
                    m.part.name,
                    m.part.color ?? '—',
                    [m.part.brand, m.part.model].filter(Boolean).join(' ') || '—',
                    STOCK_MOVEMENT_LABELS[m.type],
                    m.quantity > 0 ? `+${m.quantity}` : m.quantity,
                    m.balanceAfter,
                    m.unitCost === null ? '—' : formatCurrency(m.unitCost),
                    [m.reference, m.note].filter(Boolean).join(' · ') || '—',
                    m.job?.jobNumber ?? '—',
                    m.createdBy.name,
                  ]),
                };
              }}
            />
          )}
          <Link to={`/store/stock?${toQueryString({ branchId })}`} className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium whitespace-nowrap text-slate-700 transition-all duration-150 hover:bg-slate-50 active:scale-[0.97] max-sm:flex-1">
            <Boxes className="size-4" aria-hidden /> Stock
          </Link>
        </div>
      </div>

      {needsBranch ? (
        <div className="theme-panel rounded-xl bg-white px-6 py-16 text-center ring-1 ring-slate-200/80">
          <p className="text-lg font-medium">Select a branch</p>
          <p className="mt-1 text-sm text-slate-500">Pick one at the top to see its ledger.</p>
        </div>
      ) : (
        <>
          <StatusTabs views={VIEWS} labels={LABELS} counts={data?.counts ?? {}} view={view} onChange={(v) => update({ view: v })} />
          <div ref={listTop} className="theme-panel scroll-mt-3 rounded-xl bg-white ring-1 ring-slate-200/80">
            {filters.toolbar}
            <ListMessage
              error={ledger.error}
              loading={!data}
              empty={!rows.length}
              emptyText={filters.filtered ? 'No entries match' : view === 'all' ? 'No stock movements yet' : `Nothing under “${LABELS[view]}” yet`}
              onRetry={() => void ledger.refetch()}
              onShowAll={filters.filtered || view !== 'all' ? filters.showAll : undefined}
              showAllLabel="Show the whole ledger"
            />
            {!ledger.error && rows.length > 0 && (
              <div style={{ '--chk': '2.25rem' } as React.CSSProperties} className={`pl transition-opacity duration-150 ${ledger.isPlaceholderData ? 'pointer-events-none opacity-60' : ''}`}>
                {days.map((d) => (
                  <section key={d.day} aria-label={dayLabel(d.day)}>
                    <h2 className="pl-day">{dayLabel(d.day)}</h2>
                    {d.rows.map((m) => (
                      <Entry key={m.id} entry={m} canOpenJobs={canOpenJobs} onOnlyPart={() => update({ partId: m.part.id, part: `${m.part.code} ${m.part.name}${m.part.color ? ` (${m.part.color})` : ''}` })} />
                    ))}
                  </section>
                ))}
              </div>
            )}
            <ListBar dark={false}>
              <ListBarRow>
                {filters.filtersButton('md:hidden')}
                <p className="hidden text-sm text-slate-500 md:block">
                  {total ? `${num((filters.page - 1) * PAGE_SIZE + 1)}–${num(Math.min(total, filters.page * PAGE_SIZE))} of ${num(total)}` : 'No entries'}
                  <span className="hidden xl:inline"> · Click a part to see only its history</span>
                </p>
                <PageNumbers page={filters.page} pages={Math.max(1, Math.ceil(total / PAGE_SIZE))} onChange={goTo} />
              </ListBarRow>
            </ListBar>
          </div>
          {filters.drawer(total, ledger.isPlaceholderData)}
        </>
      )}
    </div>
  );
}

function Entry({ entry: m, canOpenJobs, onOnlyPart }: { entry: StockMovementDto; canOpenJobs: boolean; onOnlyPart: () => void }) {
  const [Icon, tone] = ICONS[m.type];
  const details = [m.reference, m.unitCost !== null && `at ${formatCurrency(m.unitCost)} each`].filter(Boolean).join(' · ');
  return (
    <div className="pl-row pl-log">
      <span className={`grid size-9 place-items-center rounded-full [grid-area:chk] ${tone}`} title={STOCK_MOVEMENT_LABELS[m.type]}><Icon className="size-4" aria-hidden /></span>
      <LogPart part={m.part} onClick={onOnlyPart} label="Show only this part" />
      <div className="min-w-0 text-sm [grid-area:cat]">
        <p className="font-medium">
          {STOCK_MOVEMENT_LABELS[m.type]}
          {m.job && (canOpenJobs ? <Link to={`/jobs/${m.job.id}`} className="ml-1.5 font-mono text-brand-600 hover:underline">{m.job.jobNumber}</Link> : <span className="ml-1.5 font-mono">{m.job.jobNumber}</span>)}
        </p>
        {details && <p className="break-words text-slate-600">{details}</p>}
        {m.note && <p className="break-words text-slate-500">“{m.note}”</p>}
      </div>
      <div className="text-right [grid-area:stock]">
        <p className={`text-xl leading-none font-semibold tabular-nums ${m.quantity > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{m.quantity > 0 ? `+${num(m.quantity)}` : `−${num(-m.quantity)}`}</p>
        <p className="mt-1 text-xs whitespace-nowrap text-slate-500">{num(m.balanceAfter)} left</p>
      </div>
      <p className="text-xs text-slate-500 [grid-area:price]"><span className="tabular-nums">{timeOf(m.createdAt)}</span> · by {m.createdBy.name}</p>
    </div>
  );
}
