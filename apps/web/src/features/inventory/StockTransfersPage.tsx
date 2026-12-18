import { useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, PackageCheck, Plus, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { STOCK_TRANSFER_VIEWS, type BranchDto, type PartCatalogueDto, type StockTransferDto, type StockTransferListDto, type StockTransferView } from '@msm/shared';
import { useBulkRun } from '@/components/ui/BulkBar';
import { Button } from '@/components/ui/Button';
import { Combobox } from '@/components/ui/Combobox';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PdfExportButton } from '@/components/ui/ExportButtons';
import { Field, inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { Modal } from '@/components/ui/Modal';
import { PageNumbers } from '@/features/catalog/parts/filters';
import { ListBar, ListBarRow } from '@/features/catalog/parts/PartsBulkBar';
import { ListMessage, num, PAGE_SIZE, plural, StatusTabs, usePartFilters } from '@/features/catalog/parts/usePartFilters';
import { api } from '@/lib/api-client';
import { toQueryString, useOptions } from '@/lib/crud';
import { formatCurrency, formatDateTime, timeAgo } from '@/lib/format';
import { fetchAllPages } from '@/lib/print-table';
import { LogPart } from './StockLog';
import { useStoreBranch } from './useStoreBranch';

const LABELS: Record<StockTransferView, string> = { receive: 'To receive', answer: 'Asked from us', sent: 'Sent, on the way', asked: 'Our requests', short: 'Shortages', all: 'History' };
const EMPTY: Record<StockTransferView, string> = {
  receive: 'Nothing on the way to you',
  answer: 'No branch is waiting for your answer',
  sent: 'Nothing you sent is still on the way',
  asked: 'You have no open requests',
  short: 'No shortages',
  all: 'No transfers yet',
};
const STATUS: Record<StockTransferDto['status'], [string, string]> = {
  REQUESTED: ['Requested', 'bg-amber-50 text-amber-700'],
  APPROVED: ['Approved, not sent yet', 'bg-sky-50 text-sky-700'],
  REJECTED: ['Rejected', 'bg-rose-50 text-rose-700'],
  SENT: ['On the way', 'bg-orange-50 text-orange-700'],
  PARTIALLY_RECEIVED: ['Received short', 'bg-rose-50 text-rose-700'],
  RECEIVED: ['Received', 'bg-emerald-50 text-emerald-700'],
  CANCELLED: ['Cancelled', 'bg-slate-100 text-slate-600'],
};
type Action = 'receive' | 'cancel' | 'approve' | 'reject' | 'dispatch' | 'resolve-shortage';
const DONE: Record<Action, string> = {
  receive: 'Received and added to stock',
  cancel: 'Transfer cancelled, stock returned',
  approve: 'Request approved. Send it when the parts are packed',
  reject: 'Request rejected',
  dispatch: 'Sent. The other branch must receive it',
  'resolve-shortage': 'Shortage marked as settled',
};
/** Asked before the ones that cannot be taken back. */
const CONFIRM: Partial<Record<Action, { title: string; message: (t: StockTransferDto) => string; button: string; danger?: boolean }>> = {
  reject: { title: 'Reject this request?', message: (t) => `${t.to.name} will not get ${t.quantity} × ${t.part.name}.`, button: 'Reject', danger: true },
  cancel: { title: 'Cancel this transfer?', message: (t) => `${t.quantity} × ${t.part.name} goes back into the stock of ${t.from.name}.`, button: 'Cancel transfer', danger: true },
  dispatch: { title: 'Send it now?', message: (t) => `${t.quantity} × ${t.part.name} leaves the stock of ${t.from.name} and is on the way to ${t.to.name}.`, button: 'Send' },
  'resolve-shortage': { title: 'Is the shortage settled?', message: (t) => `${t.quantity - (t.receivedQuantity ?? 0)} of ${t.quantity} × ${t.part.name} did not arrive. Stock is not changed; the transfer is only marked as finished.`, button: 'Mark as settled' },
};

/**
 * Parts moving between branches, seen from one branch: tabs for what is waiting (to receive, to answer, on the way,
 * short) with counts, and the history. Boxes that arrived complete can be ticked and accepted together.
 */
export function StockTransfersPage() {
  const queryClient = useQueryClient();
  const { branchId, picker, needsBranch, viewingOther, ownBranchId, branchName } = useStoreBranch();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const filters = usePartFilters({ branchId, views: STOCK_TRANSFER_VIEWS, dated: true, noun: 'transfer', onChange: () => setSelected(new Set()) });
  const { view, update } = filters;
  const listTop = useRef<HTMLDivElement>(null);
  const goTo = (p: number) => {
    update({ page: p > 1 ? String(p) : '' });
    listTop.current?.scrollIntoView({ block: 'start' });
  };
  const [counting, setCounting] = useState<StockTransferDto | null>(null);
  const [asking, setAsking] = useState<{ action: Action; transfer: StockTransferDto } | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [requesting, setRequesting] = useState(false);

  const list = useQuery({
    queryKey: ['inventory', 'transfers', filters.query],
    queryFn: () => api.get<StockTransferListDto>(`/inventory/transfer-list?${toQueryString(filters.query)}`),
    placeholderData: keepPreviousData,
    enabled: !needsBranch,
  });
  const rows = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const act = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: Action; body?: { receivedQuantity?: number; note?: string } }) => api.post(`/inventory/transfers/${id}/${action}`, body ?? {}),
    onSuccess: (_r, v) => {
      setCounting(null);
      setAsking(null);
      toast.success(DONE[v.action]);
      void queryClient.invalidateQueries();
    },
    onError: (e) => toast.error(e.message),
  });
  const bulk = useBulkRun({ selected, onSelectedChange: setSelected, noun: 'transfer' });
  const tick = (ids: string[]) => {
    const all = ids.every((id) => selected.has(id));
    const next = new Set(selected);
    for (const id of ids) {
      if (all) next.delete(id);
      else next.add(id);
    }
    setSelected(next);
  };

  // Central looking at another store can only take back a recall it started.
  const canTick = view === 'receive' && !viewingOther;
  const button = (t: StockTransferDto, action: Action, label: string, variant: 'primary' | 'secondary' = 'secondary') => (
    <Button key={action} variant={variant} className="h-9 px-3!" disabled={act.isPending} loading={act.isPending && act.variables.id === t.id && act.variables.action === action} onClick={() => (CONFIRM[action] ? setAsking({ action, transfer: t }) : act.mutate({ id: t.id, action }))}>
      {label}
    </Button>
  );
  const actions = (t: StockTransferDto) => {
    const incoming = t.to.id === branchId;
    if (t.status === 'SENT') {
      if (viewingOther) return t.to.id === ownBranchId ? button(t, 'cancel', 'Cancel recall') : null;
      return incoming ? <Button className="h-9 px-3!" disabled={act.isPending} onClick={() => setCounting(t)}><PackageCheck className="size-4" aria-hidden /> Receive</Button> : button(t, 'cancel', 'Cancel');
    }
    if (t.status === 'REQUESTED' && !incoming) return <>{button(t, 'reject', 'Reject')}{button(t, 'approve', 'Approve', 'primary')}</>;
    if (t.status === 'APPROVED' && !incoming) return button(t, 'dispatch', 'Send now', 'primary');
    if (t.status === 'PARTIALLY_RECEIVED' && incoming) return button(t, 'resolve-shortage', 'Settled');
    return null;
  };
  const pageNumbers = <PageNumbers page={filters.page} pages={Math.max(1, Math.ceil(total / PAGE_SIZE))} onChange={goTo} />;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Stock Transfers</h1>
          <p className="mt-0.5 text-sm text-slate-500">{list.data && !needsBranch ? `${plural(total, 'transfer')} · ${LABELS[view]}` : 'Parts moving between branches'}</p>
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
                  api.get<StockTransferListDto>(`/inventory/transfer-list?${toQueryString({ ...filters.query, page, pageSize: 200 })}`),
                );
                return {
                  title: 'Stock Transfers',
                  subtitle: `${branchName || 'Branch'} · ${LABELS[view]} · ${all.length} transfer${all.length === 1 ? '' : 's'}`,
                  headers: ['#', 'Code', 'Part', 'Colour', 'From', 'To', 'Qty', 'Received', 'Status', 'Sent / Requested', 'Note'],
                  landscape: true,
                  rows: all.map((t, i) => {
                    const ts = t.sentAt ?? t.requestedAt ?? t.approvedAt;
                    return [
                      i + 1,
                      t.part.code,
                      t.part.name,
                      t.part.color ?? '—',
                      `${t.from.name} (${t.from.code})`,
                      `${t.to.name} (${t.to.code})`,
                      t.quantity,
                      t.receivedQuantity ?? '—',
                      STATUS[t.status][0],
                      ts ? formatDateTime(ts) : '—',
                      [t.note, t.discrepancyNote, t.shortageNote].filter(Boolean).join(' · ') || '—',
                    ];
                  }),
                };
              }}
            />
          )}
          {!needsBranch && !viewingOther && <Button onClick={() => setRequesting(true)} className="h-10 whitespace-nowrap max-sm:flex-1"><Plus className="size-4" aria-hidden /> Request stock</Button>}
        </div>
      </div>

      {needsBranch ? (
        <div className="theme-panel rounded-xl bg-white px-6 py-16 text-center ring-1 ring-slate-200/80">
          <p className="text-lg font-medium">Select a branch</p>
          <p className="mt-1 text-sm text-slate-500">Pick one at the top to see its transfers.</p>
        </div>
      ) : (
        <>
          <StatusTabs views={STOCK_TRANSFER_VIEWS} labels={LABELS} counts={list.data?.counts ?? {}} view={view} onChange={(v) => update({ view: v })} />
          <div ref={listTop} className="theme-panel scroll-mt-3 rounded-xl bg-white ring-1 ring-slate-200/80">
            {filters.toolbar}
            <ListMessage
              error={list.error}
              loading={!list.data}
              empty={!rows.length}
              emptyText={filters.filtered ? 'No transfers match' : EMPTY[view]}
              onRetry={() => void list.refetch()}
              onShowAll={filters.filtered || view !== 'all' ? filters.showAll : undefined}
              showAllLabel="Show the history"
            />
            {!list.error && rows.length > 0 && (
              <div style={{ '--chk': canTick ? '1.25rem' : '0px' } as React.CSSProperties} className={`pl transition-opacity duration-150 ${list.isPlaceholderData ? 'pointer-events-none opacity-60' : ''}`}>
                <div className={`pl-head pl-log pl-acts ${canTick ? '' : 'pl-view'}`}>
                  {canTick ? <input type="checkbox" checked={rows.every((t) => selected.has(t.id))} onChange={() => tick(rows.map((t) => t.id))} aria-label="Select all on this page" className="block size-5 cursor-pointer accent-brand-600" /> : <span />}
                  {canTick && <span className="pl-narrow">Select all on this page</span>}
                  <span className="pl-wide">Part</span>
                  <span className="pl-wide">From → to</span>
                  <span className="pl-wide">Quantity</span>
                  <span className="pl-wide">Status</span>
                  <span className="pl-wide" />
                </div>
                {rows.map((t) => (
                  <div key={t.id} className="pl-row pl-log pl-acts" data-checked={selected.has(t.id) || undefined}>
                    <div className="[grid-area:chk]">
                      {canTick && <input type="checkbox" checked={selected.has(t.id)} onChange={() => tick([t.id])} aria-label={`Select ${t.part.code} ${t.part.name}`} className="block size-5 cursor-pointer accent-brand-600" />}
                    </div>
                    <LogPart part={t.part} />
                    <Route transfer={t} branchId={branchId} />
                    <div className="max-sm:text-right [grid-area:stock]">
                      <p className="text-xl leading-none font-semibold tabular-nums">{num(t.quantity)}</p>
                      {t.receivedQuantity !== null && t.receivedQuantity !== t.quantity && <p className="mt-1 text-xs font-medium whitespace-nowrap text-rose-700">{num(t.receivedQuantity)} arrived</p>}
                      {t.part.costPrice !== null && <p className="mt-1 text-xs whitespace-nowrap text-slate-500" title="At purchase rate">{formatCurrency(t.part.costPrice * t.quantity)}</p>}
                    </div>
                    <Status transfer={t} />
                    <div className="pl-act">{actions(t)}</div>
                  </div>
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
                  <Button onClick={() => setAccepting(true)} loading={!!bulk.busy} className="h-11 md:h-10"><Check className="size-4" aria-hidden /> Receive in full</Button>
                </div>
              ) : (
                <ListBarRow>
                  {filters.filtersButton('md:hidden')}
                  <p className="hidden text-sm text-slate-500 md:block">
                    {total ? `${num((filters.page - 1) * PAGE_SIZE + 1)}–${num(Math.min(total, filters.page * PAGE_SIZE))} of ${num(total)}` : 'No transfers'}
                    {canTick && total > 0 && <span className="hidden xl:inline"> · Tick the ones that arrived complete to receive them together</span>}
                  </p>
                  {pageNumbers}
                </ListBarRow>
              )}
            </ListBar>
          </div>
          {filters.drawer(total, list.isPlaceholderData)}
        </>
      )}

      <Modal open={!!counting} onClose={() => setCounting(null)} title="Check and receive" size="sm">
        {counting && <ReceiveForm key={counting.id} transfer={counting} loading={act.isPending} onCancel={() => setCounting(null)} onReceive={(body) => act.mutate({ id: counting.id, action: 'receive', body })} />}
      </Modal>
      <ConfirmDialog
        open={!!asking}
        title={asking ? CONFIRM[asking.action]!.title : ''}
        message={asking ? CONFIRM[asking.action]!.message(asking.transfer) : ''}
        confirmLabel={asking ? CONFIRM[asking.action]!.button : ''}
        danger={asking ? CONFIRM[asking.action]!.danger : false}
        loading={act.isPending}
        onConfirm={() => asking && act.mutate({ id: asking.transfer.id, action: asking.action })}
        onClose={() => !act.isPending && setAsking(null)}
      />
      <ConfirmDialog
        open={accepting}
        title={`Receive ${plural(selected.size, 'transfer')} in full?`}
        message="Only if you counted them and every piece is there: the full quantity sent is added to your stock. If something is missing, receive that one on its own."
        confirmLabel="Receive in full"
        loading={!!bulk.busy}
        onConfirm={() => void bulk.run('Received', (id) => api.post(`/inventory/transfers/${id}/receive`, {})).then(() => setAccepting(false))}
        onClose={() => !bulk.busy && setAccepting(false)}
      />
      <Modal open={requesting} onClose={() => setRequesting(false)} title="Request stock from a branch" size="sm">
        {requesting && (
          <RequestForm
            branchId={branchId}
            onDone={(sent) => {
              setRequesting(false);
              if (sent) update({ view: 'asked' });
            }}
          />
        )}
      </Modal>
    </div>
  );
}

/** "T1 → B1", the viewed branch in bold, then the note. */
function Route({ transfer: t, branchId }: { transfer: StockTransferDto; branchId: string }) {
  const side = (b: StockTransferDto['from']) => <span title={b.name} className={b.id === branchId ? 'font-semibold' : ''}>{b.id === branchId ? `${b.code} (here)` : `${b.name} (${b.code})`}</span>;
  return (
    <div className="min-w-0 text-sm [grid-area:cat]">
      <p className="flex flex-wrap items-center gap-x-1.5">{side(t.from)}<ArrowRight className="size-3.5 shrink-0 text-slate-400" aria-label="to" />{side(t.to)}</p>
      {t.note && <p className="break-words text-slate-500">“{t.note}”</p>}
      {t.discrepancyNote && <p className="font-medium break-words text-rose-700">Short: {t.discrepancyNote}</p>}
    </div>
  );
}

/** Status badge and who did the last step, when. */
function Status({ transfer: t }: { transfer: StockTransferDto }) {
  const [label, tone] = STATUS[t.status];
  const step =
    t.receivedAt ? [t.receivedAt, t.receivedBy] : t.status === 'APPROVED' || t.status === 'REJECTED' ? [t.approvedAt, t.approvedBy] : t.sentAt ? [t.sentAt, t.sentBy] : [t.requestedAt, t.requestedBy];
  return (
    <div className="min-w-0 [grid-area:price]">
      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>
        {t.status === 'SENT' && <Truck className="size-3.5" aria-hidden />}{label}
      </span>
      {step[0] && <p className="mt-1 text-xs text-slate-500" title={formatDateTime(step[0])}>{t.status === 'SENT' ? `${timeAgo(step[0])} ago` : formatDateTime(step[0])}{step[1] && ` · by ${step[1]}`}</p>}
    </div>
  );
}

/** Counting what arrived: as sent, or fewer with the reason. */
function ReceiveForm({ transfer: t, loading, onCancel, onReceive }: { transfer: StockTransferDto; loading: boolean; onCancel: () => void; onReceive: (body: { receivedQuantity: number; note?: string }) => void }) {
  const [counted, setCounted] = useState(String(t.quantity));
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const qty = Number(counted);
  const badQty = counted.trim() === '' || !Number.isInteger(qty) || qty < 0 || qty > t.quantity;
  const short = !badQty && qty !== t.quantity;
  const badNote = short && note.trim().length < 3;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!badQty && !badNote) onReceive({ receivedQuantity: qty, note: note.trim() || undefined });
      }}
    >
      <p className="text-sm">
        <span className="font-mono font-semibold">{t.part.code}</span> · {t.part.name}{t.part.color && ` (${t.part.color})`}
        <span className="mt-1 block text-slate-500">{t.from.name} sent <b className="text-slate-900">{t.quantity}</b></span>
      </p>
      <Field label="Pieces that arrived" required error={tried && badQty ? `Enter a number from 0 to ${t.quantity}` : undefined}>
        <input value={counted} onChange={(e) => setCounted(e.target.value)} inputMode="numeric" className={inputClass} data-autofocus />
      </Field>
      {short && (
        <Field label={`Why ${t.quantity - qty} ${t.quantity - qty === 1 ? 'is' : 'are'} missing`} required error={tried && badNote ? 'Explain the difference' : undefined}>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} placeholder="e.g. 1 piece broken on the way" />
        </Field>
      )}
      <FormActions onCancel={onCancel} loading={loading} submitLabel={short ? 'Receive short' : 'Add to stock'} />
    </form>
  );
}

function RequestForm({ branchId, onDone }: { branchId: string; onDone: (sent: boolean) => void }) {
  const queryClient = useQueryClient();
  const branches = useOptions<BranchDto>('branches');
  const [from, setFrom] = useState('');
  const [partId, setPartId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [tried, setTried] = useState(false);
  const parts = useQuery({
    queryKey: ['parts', 'catalogue', 'request', branchId, search],
    queryFn: () => api.get<PartCatalogueDto>(`/parts/catalogue?${toQueryString({ branchId, search: search.trim(), pageSize: 200 })}`),
    placeholderData: keepPreviousData,
  });
  const qty = Number(quantity);
  const badQty = !Number.isInteger(qty) || qty < 1;
  const send = useMutation({
    mutationFn: () => api.post('/inventory/transfers/request', { fromBranchId: from, toBranchId: branchId || undefined, partId, quantity: qty, note: note.trim() || undefined }),
    onSuccess: () => {
      toast.success('Request sent');
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      onDone(true);
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (from && partId && !badQty) send.mutate();
      }}
    >
      <Field label="From branch" required error={tried && !from ? 'Select the branch' : undefined}>
        <select className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} data-autofocus>
          <option value="">Select branch</option>
          {branches.items.filter((b) => b.id !== branchId).map((b) => <option key={b.id} value={b.id}>{b.name} ({b.code})</option>)}
        </select>
      </Field>
      <Field label="Part" required error={tried && !partId ? 'Select the part' : undefined}>
        <Combobox
          value={partId}
          onChange={setPartId}
          onSearchChange={setSearch}
          placeholder="Type a name or code"
          emptyText={parts.isFetching ? 'Loading…' : 'No part found'}
          options={(parts.data?.items ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}${p.color ? ` (${p.color})` : ''}`, hint: p.stock === null ? undefined : `You have ${p.stock}` }))}
        />
      </Field>
      <Field label="Quantity" required error={tried && badQty ? 'At least 1' : undefined}>
        <input value={quantity} onChange={(e) => setQuantity(e.target.value)} inputMode="numeric" className={inputClass} />
      </Field>
      <Field label="Note">
        <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} maxLength={300} placeholder="e.g. Urgent for a customer" />
      </Field>
      <FormActions onCancel={() => onDone(false)} loading={send.isPending} submitLabel="Send request" />
    </form>
  );
}
