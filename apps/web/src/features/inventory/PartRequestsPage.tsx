import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, PackageCheck, PackageX, SearchCheck, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { JOB_STATUS_LABELS, PART_REQUEST_VIEWS, PO_STATUS_LABELS, ROLES, type JobOrderDto, type PartRequestDto, type PartRequestPageDto, type PartRequestView, type SpareHoldDto } from '@msm/shared';
import { useBulkRun } from '@/components/ui/BulkBar';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PdfExportButton } from '@/components/ui/ExportButtons';
import { Field, inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/features/auth/auth-context';
import { PageNumbers } from '@/features/catalog/parts/filters';
import { ListBar, ListBarRow } from '@/features/catalog/parts/PartsBulkBar';
import { ListMessage, num, PAGE_SIZE, plural, StatusTabs, usePartFilters } from '@/features/catalog/parts/usePartFilters';
import { ChoosePartForm } from '@/features/purchase/ChoosePartForm';
import { api } from '@/lib/api-client';
import { toQueryString } from '@/lib/crud';
import { formatDateTime, timeAgo } from '@/lib/format';
import { fetchAllPages } from '@/lib/print-table';
import { LogPart } from './StockLog';
import { useStoreBranch } from './useStoreBranch';

const LABELS: Record<PartRequestView, string> = { open: 'All pending', ready: 'Ready to issue', waiting: 'Not available', typed: 'Typed requests', issued: 'Issued', closed: 'Returned / cancelled', all: 'History' };
const EMPTY: Record<PartRequestView, string> = {
  open: 'No engineer is waiting for a part',
  ready: 'Nothing is ready to issue',
  waiting: 'No part is marked not available',
  typed: 'No job is waiting for a typed part',
  issued: 'No issued parts',
  closed: 'Nothing was returned or cancelled',
  all: 'No part requests yet',
};
const STATUS: Record<PartRequestDto['status'], [string, string]> = {
  REQUESTED: ['New', 'bg-sky-50 text-sky-700'],
  NOT_AVAILABLE: ['Not available', 'bg-rose-50 text-rose-700'],
  ISSUED: ['Issued', 'bg-emerald-50 text-emerald-700'],
  RETURNED: ['Returned to stock', 'bg-slate-100 text-slate-600'],
  CANCELLED: ['Cancelled', 'bg-slate-100 text-slate-600'],
};
type Kind = 'issue' | 'not-available' | 'return' | 'cancel';
const ACTIONS: Record<Kind, { title: string; button: string; done: string; placeholder: string; explain: (r: PartRequestDto) => string }> = {
  issue: { title: 'Issue part', button: 'Issue', done: 'Part issued', placeholder: 'Optional', explain: (r) => `${r.stock - r.quantity} will be left in stock.` },
  'not-available': { title: 'Mark not available', button: 'Not available', done: 'Marked not available', placeholder: 'e.g. Ordered, 2 days', explain: () => 'The job waits for the part, and an order goes to the Central Store.' },
  return: { title: 'Return to stock', button: 'Return to stock', done: 'Part returned to stock', placeholder: 'e.g. Not used, repair failed', explain: (r) => `All ${r.quantity} go back into stock.` },
  cancel: { title: 'Cancel this request?', button: 'Cancel request', done: 'Request cancelled', placeholder: '', explain: () => 'The engineer has to ask again if the part is still needed.' },
};

/**
 * The store's queue: parts engineers asked for, with tabs for what can be issued now, what is missing and what was
 * issued. Requests with enough stock can be ticked and issued together; typed ones get their catalogue part here.
 */
export function PartRequestsPage() {
  const { user } = useAuth();
  const canOpenJobs = user?.role !== ROLES.STOREKEEPER;
  const { branchId, picker, needsBranch, branchName } = useStoreBranch();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const filters = usePartFilters({ branchId, views: PART_REQUEST_VIEWS, dated: true, noun: 'request', onChange: () => setSelected(new Set()) });
  const { view, update } = filters;
  const listTop = useRef<HTMLDivElement>(null);
  const goTo = (p: number) => {
    update({ page: p > 1 ? String(p) : '' });
    listTop.current?.scrollIntoView({ block: 'start' });
  };
  const [acting, setActing] = useState<{ kind: Kind; row: PartRequestDto } | null>(null);
  const [choosing, setChoosing] = useState<SpareHoldDto | null>(null);
  const [confirmBulk, setConfirmBulk] = useState(false);

  const list = useQuery({
    queryKey: ['inventory', 'requests', filters.query],
    queryFn: () => api.get<PartRequestPageDto>(`/inventory/part-requests/page?${toQueryString(filters.query)}`),
    placeholderData: keepPreviousData,
    enabled: !needsBranch,
    refetchInterval: 60_000,
  });
  const data = list.data;
  // While another tab loads, the rows of the last one stay on screen: they are of one kind or the other.
  const rows = data?.items ?? [];
  const holds = data?.holds ?? [];
  const total = data?.total ?? 0;

  const issuable = (r: PartRequestDto) => (r.status === 'REQUESTED' || r.status === 'NOT_AVAILABLE') && r.stock >= r.quantity;
  const canTick = view === 'open' || view === 'ready';
  const tickable = rows.filter(issuable).map((r) => r.id);
  const tick = (ids: string[]) => {
    const all = ids.every((id) => selected.has(id));
    const next = new Set(selected);
    for (const id of ids) {
      if (all) next.delete(id);
      else next.add(id);
    }
    setSelected(next);
  };
  const bulk = useBulkRun({ selected, onSelectedChange: setSelected, noun: 'request' });

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Part Requests</h1>
          <p className="mt-0.5 text-sm text-slate-500">{data && !needsBranch ? `${plural(total, 'request')} · ${LABELS[view]}` : 'Parts the engineers asked for'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          {picker}
          {!needsBranch && (
            <PdfExportButton
              label="Download PDF"
              size="md"
              className="h-10 max-sm:flex-1"
              load={async () => {
                if (view === 'typed') {
                  const first = await api.get<PartRequestPageDto>(`/inventory/part-requests/page?${toQueryString({ ...filters.query, page: 1, pageSize: 200 })}`);
                  return {
                    title: 'Typed Part Requests',
                    subtitle: `${branchName || 'Branch'} · ${first.holds.length} job${first.holds.length === 1 ? '' : 's'}`,
                    headers: ['#', 'Job', 'Device', 'Typed part', 'Note', 'Since', 'Order'],
                    landscape: true,
                    rows: first.holds.map((h, i) => [
                      i + 1,
                      h.job.jobNumber,
                      h.job.device,
                      h.part,
                      h.note ?? '—',
                      h.since ? formatDateTime(h.since) : '—',
                      h.order ? `${h.order.poNumber} (${PO_STATUS_LABELS[h.order.status]})` : '—',
                    ]),
                  };
                }
                const all = await fetchAllPages((page) =>
                  api.get<PartRequestPageDto>(`/inventory/part-requests/page?${toQueryString({ ...filters.query, page, pageSize: 200 })}`),
                );
                return {
                  title: 'Part Requests',
                  subtitle: `${branchName || 'Branch'} · ${LABELS[view]} · ${all.length} request${all.length === 1 ? '' : 's'}`,
                  headers: ['#', 'Job', 'Device', 'Code', 'Part', 'Colour', 'Needed', 'In stock', 'Status', 'Requested by', 'Requested at', 'Note'],
                  landscape: true,
                  rows: all.map((r, i) => [
                    i + 1,
                    r.job.jobNumber,
                    r.job.device,
                    r.part.code,
                    r.part.name,
                    r.part.color ?? '—',
                    r.quantity,
                    r.stock,
                    STATUS[r.status][0],
                    r.requestedBy.name,
                    formatDateTime(r.requestedAt),
                    r.note ?? '—',
                  ]),
                };
              }}
            />
          )}
        </div>
      </div>

      {needsBranch ? (
        <div className="theme-panel rounded-xl bg-white px-6 py-16 text-center ring-1 ring-slate-200/80">
          <p className="text-lg font-medium">Select a branch</p>
          <p className="mt-1 text-sm text-slate-500">Pick one at the top to see its requests.</p>
        </div>
      ) : (
        <>
          <StatusTabs views={PART_REQUEST_VIEWS} labels={LABELS} counts={data?.counts ?? {}} view={view} onChange={(v) => update({ view: v })} />
          <div ref={listTop} className="theme-panel scroll-mt-3 rounded-xl bg-white ring-1 ring-slate-200/80">
            {filters.toolbar}
            <ListMessage
              error={list.error}
              loading={!data}
              empty={!rows.length && !holds.length}
              emptyText={filters.filtered ? 'No requests match' : EMPTY[view]}
              onRetry={() => void list.refetch()}
              onShowAll={filters.filtered || view !== 'all' ? filters.showAll : undefined}
              showAllLabel="Show the history"
            />
            {!list.error && (rows.length > 0 || holds.length > 0) && (
              <div style={{ '--chk': canTick ? '1.25rem' : '0px' } as React.CSSProperties} className={`pl transition-opacity duration-150 ${list.isPlaceholderData ? 'pointer-events-none opacity-60' : ''}`}>
                <div className={`pl-head pl-log pl-acts ${canTick ? '' : 'pl-view'}`}>
                  {canTick ? (
                    <input type="checkbox" checked={tickable.length > 0 && tickable.every((id) => selected.has(id))} disabled={!tickable.length} onChange={() => tick(tickable)} aria-label="Select all that can be issued" className="block size-5 cursor-pointer accent-brand-600 disabled:cursor-not-allowed" />
                  ) : (
                    <span />
                  )}
                  {canTick && <span className="pl-narrow">Select all that can be issued</span>}
                  <span className="pl-wide">Part</span>
                  <span className="pl-wide">Job</span>
                  <span className="pl-wide">Needed</span>
                  <span className="pl-wide">Status</span>
                  <span className="pl-wide" />
                </div>
                {rows.map((r) => (
                  <div key={r.id} className="pl-row pl-log pl-acts" data-checked={selected.has(r.id) || undefined}>
                    <div className="[grid-area:chk]">
                      {canTick && issuable(r) && <input type="checkbox" checked={selected.has(r.id)} onChange={() => tick([r.id])} aria-label={`Select ${r.part.code} for job ${r.job.jobNumber}`} className="block size-5 cursor-pointer accent-brand-600" />}
                    </div>
                    <LogPart part={r.part} />
                    <JobCell job={r.job} canOpen={canOpenJobs} note={r.note} />
                    <div className="max-sm:text-right [grid-area:stock]">
                      <p className="text-xl leading-none font-semibold tabular-nums">{num(r.quantity)}</p>
                      <p className={`mt-1 text-xs whitespace-nowrap ${r.status !== 'REQUESTED' && r.status !== 'NOT_AVAILABLE' ? 'text-slate-500' : r.stock >= r.quantity ? 'font-medium text-emerald-700' : 'font-medium text-rose-700'}`}>{num(r.stock)} in stock</p>
                    </div>
                    <RequestStatus row={r} />
                    <div className="pl-act">
                      {(r.status === 'REQUESTED' || r.status === 'NOT_AVAILABLE') && (
                        <>
                          {issuable(r) && <Button className="h-9 px-3!" onClick={() => setActing({ kind: 'issue', row: r })}><PackageCheck className="size-4" aria-hidden /> Issue</Button>}
                          {r.status === 'REQUESTED' && !issuable(r) && <Button variant="secondary" className="h-9 px-3! whitespace-nowrap" onClick={() => setActing({ kind: 'not-available', row: r })}><PackageX className="size-4" aria-hidden /> Not available</Button>}
                          <span className="flex items-center">
                            {r.status === 'REQUESTED' && issuable(r) && <IconAction icon={PackageX} label="Mark not available" onClick={() => setActing({ kind: 'not-available', row: r })} />}
                            <IconAction icon={Ban} tone="danger" label="Cancel request" onClick={() => setActing({ kind: 'cancel', row: r })} />
                          </span>
                        </>
                      )}
                      {r.status === 'ISSUED' && (r.noteStatus === 'NONE' || r.noteStatus === 'REJECTED') && (
                        <Button variant="secondary" className="h-9 px-3! whitespace-nowrap" onClick={() => setActing({ kind: 'return', row: r })}><Undo2 className="size-4" aria-hidden /> Return</Button>
                      )}
                    </div>
                  </div>
                ))}
                {holds.map((h) => (
                  <div key={h.job.id} className="pl-row pl-log pl-acts">
                    <div className="[grid-area:chk]" />
                    <div className="min-w-0 [grid-area:prod]">
                      <p className="line-clamp-2 font-medium break-words text-slate-900">“{h.part}”</p>
                      <p className="mt-1 text-xs text-amber-700">Typed, not a catalogue part</p>
                    </div>
                    <JobCell job={h.job} canOpen={canOpenJobs} note={h.note?.replace(/^Spare not available: /, '') === h.part ? null : h.note} />
                    <div className="[grid-area:stock]" />
                    <div className="min-w-0 text-xs text-slate-500 [grid-area:price]">
                      <span className="inline-flex rounded-full bg-rose-50 px-2 py-0.5 font-medium text-rose-700">Job waiting</span>
                      {h.since && <p className="mt-1" title={formatDateTime(h.since)}>for {timeAgo(h.since)}</p>}
                      <OrderLink order={h.order} />
                    </div>
                    <div className="pl-act">
                      {h.order?.typedLine && <Button className="h-9 px-3! whitespace-nowrap" onClick={() => setChoosing(h)}><SearchCheck className="size-4" aria-hidden /> Choose part</Button>}
                    </div>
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
                  <Button onClick={() => setConfirmBulk(true)} loading={!!bulk.busy} className="h-11 md:h-10"><PackageCheck className="size-4" aria-hidden /> Issue parts</Button>
                </div>
              ) : (
                <ListBarRow>
                  {filters.filtersButton('md:hidden')}
                  <p className="hidden text-sm text-slate-500 md:block">
                    {total ? `${num((filters.page - 1) * PAGE_SIZE + 1)}–${num(Math.min(total, filters.page * PAGE_SIZE))} of ${num(total)}` : 'No requests'}
                    {canTick && tickable.length > 0 && <span className="hidden xl:inline"> · Tick requests to issue them together</span>}
                  </p>
                  <PageNumbers page={filters.page} pages={Math.max(1, Math.ceil(total / PAGE_SIZE))} onChange={goTo} />
                </ListBarRow>
              )}
            </ListBar>
          </div>
          {filters.drawer(total, list.isPlaceholderData)}
        </>
      )}

      <Modal open={!!acting} onClose={() => setActing(null)} title={acting ? ACTIONS[acting.kind].title : ''} size="sm">
        {acting && <ActionForm key={acting.row.id + acting.kind} {...acting} onDone={() => setActing(null)} />}
      </Modal>
      <Modal open={!!choosing} onClose={() => setChoosing(null)} title={`Choose part for job ${choosing?.job.jobNumber ?? ''}`}>
        {choosing?.order?.typedLine && (
          <ChoosePartForm
            key={choosing.job.id}
            order={{ id: choosing.order.id, poNumber: choosing.order.poNumber, branchId: choosing.order.branchId, job: choosing.job }}
            line={choosing.order.typedLine}
            isBranch
            onDone={() => setChoosing(null)}
          />
        )}
      </Modal>
      <ConfirmDialog
        open={confirmBulk}
        title={`Issue ${plural(selected.size, 'request')}?`}
        message="The parts leave the stock and go to the engineers. A job that was only waiting for its part goes back to repair."
        confirmLabel="Issue parts"
        loading={!!bulk.busy}
        onConfirm={() => void bulk.run('Issued', (id) => api.post(`/inventory/part-requests/${id}/issue`, { note: null })).then(() => setConfirmBulk(false))}
        onClose={() => !bulk.busy && setConfirmBulk(false)}
      />
    </div>
  );
}

function JobCell({ job, canOpen, note }: { job: PartRequestDto['job']; canOpen: boolean; note: string | null }) {
  return (
    <div className="min-w-0 text-sm [grid-area:cat]">
      <p className="break-words">
        {canOpen ? <Link to={`/jobs/${job.id}`} className="font-mono font-semibold text-brand-600 hover:underline">{job.jobNumber}</Link> : <span className="font-mono font-semibold">{job.jobNumber}</span>}
        <span className="ml-1.5">{job.device}</span>
      </p>
      <p className="text-xs text-slate-500">{job.engineer ?? 'No engineer'} · {JOB_STATUS_LABELS[job.status]}</p>
      {note && <p className="text-xs break-words text-slate-500">“{note}”</p>}
    </div>
  );
}

function RequestStatus({ row: r }: { row: PartRequestDto }) {
  const [label, tone] = STATUS[r.status];
  const open = r.status === 'REQUESTED' || r.status === 'NOT_AVAILABLE';
  const [at, by]: [string, string | undefined] = open || !r.handledAt ? [r.requestedAt, r.requestedBy.name] : [r.handledAt, r.handledBy?.name];
  let returnNote: ReactNode = null;
  if (r.status === 'ISSUED' && r.noteStatus !== 'NONE') {
    const used = r.usedQuantity === null ? '' : `, ${r.usedQuantity} of ${r.quantity} used`;
    returnNote = <p>{r.noteStatus === 'SUBMITTED' ? `Return note waiting for the manager${used}` : r.noteStatus === 'APPROVED' ? `Return note approved${used}` : 'Return note rejected'}</p>;
  }
  return (
    <div className="min-w-0 text-xs text-slate-500 [grid-area:price]">
      <span className={`inline-flex rounded-full px-2 py-0.5 font-medium ${tone}`}>{label}</span>
      <p className="mt-1" title={formatDateTime(at)}>{open ? 'Asked ' : ''}{timeAgo(at)} ago{by && ` · by ${by}`}</p>
      {returnNote}
      {open && <OrderLink order={r.order} />}
    </div>
  );
}

/** The job's order to the Central Store, if one is open. */
function OrderLink({ order }: { order: JobOrderDto | null }) {
  if (!order) return null;
  return (
    <p>
      Order <Link to={`/store/purchase-orders?view=all&q=${encodeURIComponent(order.poNumber)}`} title={order.poNumber} className="font-medium text-brand-600 hover:underline">{PO_STATUS_LABELS[order.status].toLowerCase()}</Link>
    </p>
  );
}

function ActionForm({ kind, row: r, onDone }: { kind: Kind; row: PartRequestDto; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const action = ACTIONS[kind];
  const run = useMutation({
    mutationFn: () => api.post<{ jobResumedTo?: string | null } | undefined>(`/inventory/part-requests/${r.id}/${kind}`, kind === 'cancel' ? undefined : { note: note.trim() || null }),
    onSuccess: (res) => {
      toast.success(res?.jobResumedTo ? `${action.done}. Job ${r.job.jobNumber} is back in repair` : action.done);
      void queryClient.invalidateQueries();
      onDone();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run.mutate();
      }}
      className="space-y-4"
    >
      <div className="text-sm">
        <p>
          <span className="mr-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold">{r.part.code}</span>
          <b className="font-medium">{r.part.name}{r.part.color && ` (${r.part.color})`}</b> × {r.quantity}
        </p>
        <p className="mt-1 text-slate-500">Job {r.job.jobNumber} · {r.job.device} · {r.job.engineer ?? 'no engineer'}</p>
        <p className="mt-2 text-slate-600">{action.explain(r)}</p>
      </div>
      {kind !== 'cancel' && (
        <Field label="Note">
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={action.placeholder} data-autofocus className={inputClass} />
        </Field>
      )}
      {kind === 'cancel' ? (
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onDone}>Keep it</Button>
          <Button type="submit" variant="danger" loading={run.isPending}>{action.button}</Button>
        </div>
      ) : (
        <FormActions onCancel={onDone} loading={run.isPending} submitLabel={action.button} />
      )}
    </form>
  );
}
