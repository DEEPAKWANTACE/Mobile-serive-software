import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronRight, Download, FileDown, FileSpreadsheet, FileText, PackageCheck, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { ROLES, SUPPLY_VIEWS, supplyCounted, supplyState, type BranchDto, type SupplyDto, type SupplyPageDto, type SupplyState, type SupplyView } from '@msm/shared';
import { useBulkRun } from '@/components/ui/BulkBar';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FilterSelect } from '@/components/ui/Filters';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/features/auth/auth-context';
import { PageNumbers } from '@/features/catalog/parts/filters';
import { ListBar, ListBarRow } from '@/features/catalog/parts/PartsBulkBar';
import { ListMessage, num, PAGE_SIZE, plural, StatusTabs, useOpenGroups, usePartFilters } from '@/features/catalog/parts/usePartFilters';
import { api } from '@/lib/api-client';
import { toQueryString, useOptions } from '@/lib/crud';
import { formatCurrency, formatDateTime, timeAgo, todayIso } from '@/lib/format';
import { openPrintWindow, writeTable } from '@/lib/print-table';
import { downloadXlsx } from '@/lib/xlsx';
import { exportChallan, printChallan, productOf, SUPPLY_LINE_STATUS } from './challan';
import { ReceiveChallanForm } from './ReceiveChallanForm';

const STATE: Record<SupplyState, [string, string]> = {
  TRANSIT: ['On the way', 'bg-orange-50 text-orange-700'],
  PART: ['Partly received', 'bg-amber-50 text-amber-700'],
  SHORT: ['Received short', 'bg-rose-50 text-rose-700'],
  DONE: ['Received', 'bg-emerald-50 text-emerald-700'],
  CANCELLED: ['Cancelled', 'bg-slate-100 text-slate-600'],
};
const HEADERS = ['Date', 'Challan', 'PO', 'Branch', 'Part code', 'Product', 'Quantity', 'Rate', 'Amount', 'Status', 'Received qty'];

/**
 * Supply challans from the Central Store: a branch counts in what arrived, the Central Store follows what it sent to
 * each branch. Tabs with counts, search and filters, and every challan opens to its parts.
 */
export function SupplyReportPage() {
  const { user } = useAuth();
  const isCentral = user?.role === ROLES.CENTRAL_STOREKEEPER;
  const isSupplier = isCentral || user?.role === ROLES.SUPER_ADMIN;
  const canReceive = !isCentral;
  const [params] = useSearchParams();
  const branchId = isSupplier ? (params.get('branchId') ?? '') : '';
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const filters = usePartFilters({ branchId, views: SUPPLY_VIEWS, dated: true, noun: 'challan', onChange: () => setSelected(new Set()) });
  const { view, update } = filters;
  const { items: branches } = useOptions<BranchDto>('branches', {}, { enabled: isSupplier });
  const listTop = useRef<HTMLDivElement>(null);
  const goTo = (p: number) => {
    update({ page: p > 1 ? String(p) : '' });
    listTop.current?.scrollIntoView({ block: 'start' });
  };
  const [receiving, setReceiving] = useState<SupplyDto | null>(null);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const openRows = useOpenGroups();
  const labels: Record<SupplyView, string> = { all: 'All challans', transit: canReceive && !isSupplier ? 'To receive' : 'On the way', short: 'Received short', done: 'Received' };

  const list = useQuery({
    queryKey: ['central', 'supplies', filters.query],
    queryFn: () => api.get<SupplyPageDto>(`/central/supplies/page?${toQueryString(filters.query)}`),
    placeholderData: keepPreviousData,
  });
  const data = list.data;
  const rows = data?.items ?? [];
  const total = data?.total ?? 0;
  const shownPage = data?.page ?? filters.page;

  // ── Ticking: challans that arrived complete are received together ──
  const canTick = canReceive && view === 'transit';
  const bulk = useBulkRun({ selected, onSelectedChange: setSelected, noun: 'challan' });
  const receiveAll = async (id: string) => {
    for (const l of rows.find((c) => c.id === id)?.lines ?? []) if (l.status === 'SENT') await api.post(`/inventory/transfers/${l.transferId}/receive`, {});
  };
  const tick = (ids: string[]) => {
    const all = ids.every((id) => selected.has(id));
    const next = new Set(selected);
    for (const id of ids) {
      if (all) next.delete(id);
      else next.add(id);
    }
    setSelected(next);
  };

  // ── Excel / PDF of every listed challan, not just this page ──
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);
  const exportRows = async () => {
    const all: SupplyDto[] = [];
    for (let page = 1; ; page += 1) {
      const res = await api.get<SupplyPageDto>(`/central/supplies/page?${toQueryString({ ...filters.query, page, pageSize: 200 })}`);
      all.push(...res.items);
      if (all.length >= res.total || !res.items.length) break;
    }
    return all.flatMap((c) =>
      c.lines.map((l) => [formatDateTime(c.createdAt), c.challanNumber, c.poNumber ?? '', c.branch.code, l.partCode, productOf(l), l.quantity, l.rate, l.amount, SUPPLY_LINE_STATUS[l.status], supplyCounted(l) ?? '']),
    );
  };
  const exportAll = async (kind: 'xlsx' | 'pdf') => {
    // The window must open with the click itself, or the browser blocks it.
    const win = kind === 'pdf' ? openPrintWindow() : null;
    if (kind === 'pdf' && !win) return toast.error('Allow pop-ups to download the PDF');
    setExporting(kind);
    try {
      const lines = await exportRows();
      if (win) writeTable(win, { title: isSupplier ? 'Supply records' : 'Supplies received', subtitle: `${labels[view]} · ${plural(total, 'challan')} · ${todayIso()}`, headers: HEADERS, rows: lines, landscape: true });
      else await downloadXlsx(`supplies_${todayIso()}.xlsx`, HEADERS, lines, 'Supplies');
    } catch (e) {
      win?.close();
      toast.error((e as Error).message);
    } finally {
      setExporting(null);
    }
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">{isSupplier ? 'Supply Records' : 'Supplies Received'}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {data ? (
              <>
                {plural(total, 'challan')} · {num(data.totals.sent)} pcs sent, worth <b className="font-semibold">{formatCurrency(data.totals.sentValue)}</b> · {num(data.totals.received)} received
                {data.totals.inTransit > 0 && <> · <b className="font-semibold text-orange-700">{num(data.totals.inTransit)} on the way</b></>}
              </>
            ) : (
              'Supply challans from the Central Store'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          {isSupplier && <FilterSelect value={branchId} onChange={(v) => update({ branchId: v })} placeholder="All branches" options={branches.filter((b) => b.type !== 'CENTRAL_STORE').map((b) => ({ value: b.id, label: `${b.name} (${b.code})` }))} />}
          <Button variant="secondary" className="h-10 px-3! max-sm:flex-1" disabled={!total || !!exporting} loading={exporting === 'xlsx'} onClick={() => void exportAll('xlsx')}><Download className="size-4" aria-hidden /> Excel</Button>
          <Button variant="secondary" className="h-10 px-3! max-sm:flex-1" disabled={!total || !!exporting} loading={exporting === 'pdf'} onClick={() => void exportAll('pdf')}><FileText className="size-4" aria-hidden /> PDF</Button>
        </div>
      </div>

      <StatusTabs views={SUPPLY_VIEWS} labels={labels} counts={data?.counts ?? {}} view={view} onChange={(v) => update({ view: v })} />

      {isSupplier && !branchId && data && data.byBranch.length > 1 && (
        <section aria-label="By branch" className="-mx-3 mb-4 flex gap-3 overflow-x-auto px-3 pb-1 [scrollbar-width:thin] sm:-mx-5 sm:px-5 md:mx-0 md:px-0">
          {data.byBranch.map((b) => (
            <button key={b.branch.id} type="button" onClick={() => update({ branchId: b.branch.id })} title={`Show only ${b.branch.name}`} className="theme-panel w-56 shrink-0 rounded-xl bg-white p-3 text-left text-xs text-slate-500 ring-1 ring-slate-200/80 transition-all duration-150 hover:ring-slate-400 active:scale-[0.98]">
              <span className="block truncate text-sm font-semibold text-slate-900">{b.branch.name} ({b.branch.code})</span>
              <span className="mt-1 block">{plural(b.challans, 'challan')} · {num(b.sent)} pcs · {formatCurrency(b.sentValue)}</span>
              <span className="mt-0.5 block">{num(b.received)} received{b.inTransit > 0 && <span className="font-medium text-orange-700"> · {num(b.inTransit)} on the way</span>}</span>
            </button>
          ))}
        </section>
      )}

      <div ref={listTop} className="theme-panel scroll-mt-3 rounded-xl bg-white ring-1 ring-slate-200/80">
        {filters.toolbar}
        <ListMessage
          error={list.error}
          loading={!data}
          empty={!rows.length}
          emptyText={filters.filtered ? 'No challans match' : view === 'transit' ? 'Nothing is on the way' : view === 'short' ? 'Nothing was received short' : 'No supplies yet'}
          onRetry={() => void list.refetch()}
          onShowAll={filters.filtered || view !== 'all' ? filters.showAll : undefined}
          showAllLabel="Show all challans"
        />
        {!list.error && rows.length > 0 && (
          <div style={{ '--chk': canTick ? '1.25rem' : '0px' } as React.CSSProperties} className={`pl transition-opacity duration-150 ${list.isPlaceholderData ? 'pointer-events-none opacity-60' : ''}`}>
            <div className={`pl-head pl-log pl-acts ${canTick ? '' : 'pl-view'}`}>
              {canTick ? <input type="checkbox" checked={rows.every((c) => selected.has(c.id))} onChange={() => tick(rows.map((c) => c.id))} aria-label="Select all on this page" className="block size-5 cursor-pointer accent-brand-600" /> : <span />}
              {canTick && <span className="pl-narrow">Select all on this page</span>}
              <span className="pl-wide">Challan</span>
              <span className="pl-wide">Parts</span>
              <span className="pl-wide">Quantity</span>
              <span className="pl-wide">Progress</span>
              <span className="pl-wide" />
            </div>
            {rows.map((c) => (
              <ChallanRow
                key={c.id}
                supply={c}
                showBranch={isSupplier}
                open={openRows.isOpen(c.id)}
                onToggle={() => openRows.toggle(c.id)}
                tick={canTick ? { checked: selected.has(c.id), onChange: () => tick([c.id]) } : undefined}
                onReceive={canReceive ? () => setReceiving(c) : undefined}
              />
            ))}
          </div>
        )}
        <ListBar dark={selected.size > 0}>
          {selected.size > 0 ? (
            <div className="flex flex-col gap-2.5 p-3 md:min-h-14 md:flex-row md:items-center md:px-4 md:py-2">
              <p className="flex items-center justify-between gap-3 text-sm" aria-live="polite">
                <span className="font-semibold">{selected.size} selected</span>
                <button type="button" onClick={() => setSelected(new Set())} className="py-1 underline-offset-4 opacity-80 hover:underline hover:opacity-100">Clear</button>
              </p>
              <Button onClick={() => setConfirmBulk(true)} loading={!!bulk.busy} className="h-11 md:h-10"><PackageCheck className="size-4" aria-hidden /> Receive in full</Button>
            </div>
          ) : (
            <ListBarRow>
              {filters.filtersButton('md:hidden')}
              <p className="hidden text-sm text-slate-500 md:block">
                {total ? `${num((shownPage - 1) * PAGE_SIZE + 1)}–${num(Math.min(total, shownPage * PAGE_SIZE))} of ${num(total)}` : 'No challans'}
                {total > 0 && <span className="hidden xl:inline"> · Click a challan to see its parts</span>}
              </p>
              <PageNumbers page={shownPage} pages={Math.max(1, Math.ceil(total / PAGE_SIZE))} onChange={goTo} />
            </ListBarRow>
          )}
        </ListBar>
      </div>
      {filters.drawer(total, list.isPlaceholderData)}

      <Modal open={!!receiving} onClose={() => setReceiving(null)} title={`Receive ${receiving?.challanNumber ?? ''}`}>
        {receiving && <ReceiveChallanForm key={receiving.id} supply={receiving} onDone={() => setReceiving(null)} />}
      </Modal>
      <ConfirmDialog
        open={confirmBulk}
        title={`Receive ${plural(selected.size, 'challan')} in full?`}
        message="Only if you counted them and every piece is there: everything sent is added to your stock. If something is missing, receive that challan on its own."
        confirmLabel="Receive in full"
        loading={!!bulk.busy}
        onConfirm={() => void bulk.run('Received', receiveAll).then(() => setConfirmBulk(false))}
        onClose={() => !bulk.busy && setConfirmBulk(false)}
      />
    </div>
  );
}

function ChallanRow({ supply: c, showBranch, open, onToggle, tick, onReceive }: {
  supply: SupplyDto;
  showBranch: boolean;
  open: boolean;
  onToggle: () => void;
  tick?: { checked: boolean; onChange: () => void };
  onReceive?: () => void;
}) {
  const state = supplyState(c);
  const [label, tone] = STATE[state];
  const received = c.lines.reduce((s, l) => s + (supplyCounted(l) ?? 0), 0);
  return (
    <>
      <div className="pl-row pl-log pl-acts" data-checked={tick?.checked || undefined}>
        <div className="[grid-area:chk]">{tick && <input type="checkbox" checked={tick.checked} onChange={tick.onChange} aria-label={`Select ${c.challanNumber}`} className="block size-5 cursor-pointer accent-brand-600" />}</div>
        <button type="button" onClick={onToggle} aria-expanded={open} title={open ? 'Hide the parts' : 'Show every part'} className="min-w-0 text-left [grid-area:prod]">
          <span className="flex items-start gap-1.5">
            <ChevronRight className={`mt-0.5 size-5 shrink-0 text-brand-600 transition-transform duration-150 ${open ? 'rotate-90' : ''}`} aria-hidden />
            <span className="min-w-0">
              <span className="block font-mono text-sm font-semibold break-all text-slate-900">{c.challanNumber}</span>
              <span className={`mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{state === 'TRANSIT' && <Truck className="size-3.5" aria-hidden />}{label}</span>
              {showBranch && <span className="mt-1 block text-xs text-slate-500">{c.branch.name} ({c.branch.code})</span>}
            </span>
          </span>
        </button>
        <div className="min-w-0 text-sm [grid-area:cat]">
          {c.lines.slice(0, 2).map((l) => (
            <p key={l.transferId} className={`line-clamp-2 break-words ${l.status === 'CANCELLED' ? 'text-slate-400 line-through' : ''}`}>
              <span className="mr-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold">{l.partCode}</span>
              {productOf(l)} <span className="text-slate-500">× {l.quantity}</span>
            </p>
          ))}
          {c.lines.length > 2 && <p className="text-xs text-slate-500">+ {c.lines.length - 2} more part{c.lines.length === 3 ? '' : 's'}</p>}
          {c.note && <p className="text-xs break-words text-slate-500">“{c.note}”</p>}
        </div>
        <div className="max-sm:text-right [grid-area:stock]">
          <p className="text-xl leading-none font-semibold tabular-nums">{num(c.totalQuantity)}</p>
          <p className="mt-1 text-xs whitespace-nowrap text-slate-500">{formatCurrency(c.totalAmount)}</p>
        </div>
        <div className="min-w-0 text-xs text-slate-500 [grid-area:price]">
          {c.totalQuantity > 0 && received > 0 && (
            <div className="mb-1 max-w-56">
              <div className="h-1.5 overflow-hidden rounded-full bg-slate-200" role="img" aria-label={`${received} of ${c.totalQuantity} received`}><div className="h-full bg-emerald-600" style={{ width: `${(received / c.totalQuantity) * 100}%` }} /></div>
              <p className="mt-1">{received} of {c.totalQuantity} received</p>
            </div>
          )}
          <p title={formatDateTime(c.createdAt)}>Sent {timeAgo(c.createdAt)} ago · by {c.createdBy}</p>
          <p>{c.poNumber ? <Link to={`/store/purchase-orders?view=all&q=${encodeURIComponent(c.poNumber)}`} className="font-mono text-brand-600 hover:underline">{c.poNumber}</Link> : 'Direct supply'}</p>
        </div>
        <div className="pl-act">
          {onReceive && (state === 'TRANSIT' || state === 'PART') && <Button className="h-9 px-3!" onClick={onReceive}><PackageCheck className="size-4" aria-hidden /> Receive</Button>}
          <span className="flex items-center">
            <IconAction icon={FileSpreadsheet} label={`${c.challanNumber} as Excel`} onClick={() => exportChallan(c)} />
            <IconAction icon={FileDown} label={`Print ${c.challanNumber} (PDF)`} onClick={() => printChallan(c)} />
          </span>
        </div>
      </div>
      {open && (
        <div className="pl-detail text-sm">
          <ul className="divide-y divide-slate-200">
            {c.lines.map((l) => {
              const counted = supplyCounted(l);
              return (
                <li key={l.transferId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                  <span className="min-w-0 flex-1 basis-60 break-words">
                    <span className="mr-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold">{l.partCode}</span>
                    <span className="font-medium">{productOf(l)}</span>
                    {l.discrepancyNote && <span className="block text-xs font-medium text-rose-700">Short: {l.discrepancyNote}</span>}
                  </span>
                  <span className="flex flex-wrap gap-x-4 gap-y-1 text-xs whitespace-nowrap text-slate-500">
                    <span>Sent <b className="text-slate-900 tabular-nums">{l.quantity}</b></span>
                    <span>Received <b className={`tabular-nums ${counted === null ? 'text-slate-900' : counted < l.quantity ? 'text-rose-700' : 'text-emerald-700'}`}>{counted ?? '—'}</b></span>
                    <span>{formatCurrency(l.rate)} each</span>
                    <span><b className="text-slate-900">{formatCurrency(l.amount)}</b></span>
                    <span>{SUPPLY_LINE_STATUS[l.status]}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}
