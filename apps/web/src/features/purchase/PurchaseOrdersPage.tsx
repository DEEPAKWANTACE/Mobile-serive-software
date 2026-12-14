import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Plus, Send } from 'lucide-react';
import { toast } from 'sonner';
import { PO_TYPED_CODE, PO_VIEWS, ROLES, type BranchDto, type PoPageDto, type PoView, type PurchaseOrderDto } from '@msm/shared';
import { useBulkRun } from '@/components/ui/BulkBar';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Field, inputClass } from '@/components/ui/Field';
import { FilterSelect } from '@/components/ui/Filters';
import { FormActions } from '@/components/ui/FormActions';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/features/auth/auth-context';
import { PageNumbers } from '@/features/catalog/parts/filters';
import { ListBar, ListBarRow } from '@/features/catalog/parts/PartsBulkBar';
import { ListMessage, num, PAGE_SIZE, plural, StatusTabs, useOpenGroups, usePartFilters } from '@/features/catalog/parts/usePartFilters';
import { api, ApiError } from '@/lib/api-client';
import { toQueryString, useOptions } from '@/lib/crud';
import { ChoosePartForm } from './ChoosePartForm';
import { NewOrderForm } from './NewOrderForm';
import { OrderRow, type Line, type OrderAction } from './OrderRow';
import { SupplyDialog } from './SupplyDialog';

const CENTRAL_VIEWS: [PoView, ...PoView[]] = ['new', 'supply', 'transit', 'unavailable', 'open', 'done', 'all'];
const BRANCH_VIEWS: [PoView, ...PoView[]] = ['open', 'transit', 'unavailable', 'draft', 'done', 'all'];
const ALL_VIEWS: [PoView, ...PoView[]] = [...PO_VIEWS];
const LABELS: Record<PoView, string> = { open: 'All open', new: 'New', supply: 'To supply', transit: 'On the way', unavailable: 'Unavailable', draft: 'Drafts', done: 'Finished', all: 'All orders' };
const EMPTY: Record<PoView, string> = {
  open: 'No open orders',
  new: 'No new orders',
  supply: 'Nothing is waiting to be supplied',
  transit: 'Nothing is on the way',
  unavailable: 'No order is marked unavailable',
  draft: 'No drafts',
  done: 'No finished orders yet',
  all: 'No purchase orders yet',
};
/** The first field message of a refused save, else its general message. */
const reasonOf = (e: Error) => (e instanceof ApiError ? (Object.values((e.details as Record<string, string[]>) ?? {})[0]?.[0] ?? e.message) : e.message);

type Asking = { order: PurchaseOrderDto; kind: 'reject' | 'close' | 'remark' } | null;

/**
 * Purchase orders: branches raise and track them; the Central Store accepts and supplies them. Tabs with counts show
 * what is waiting, each order opens to its parts, challans and history, and several can be accepted or sent together.
 */
export function PurchaseOrdersPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isCentral = user?.role === ROLES.CENTRAL_STOREKEEPER;
  const isSupplier = isCentral || user?.role === ROLES.SUPER_ADMIN;
  const isBranch = !isCentral;
  const [params, setParams] = useSearchParams();
  const branchId = isSupplier ? (params.get('branchId') ?? '') : '';
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const filters = usePartFilters({ branchId, views: isCentral ? CENTRAL_VIEWS : isSupplier ? ALL_VIEWS : BRANCH_VIEWS, dated: true, noun: 'order', onChange: () => setSelected(new Set()) });
  const { view, update } = filters;
  const { items: branches } = useOptions<BranchDto>('branches', {}, { enabled: isSupplier });
  const listTop = useRef<HTMLDivElement>(null);
  const goTo = (p: number) => {
    update({ page: p > 1 ? String(p) : '' });
    listTop.current?.scrollIntoView({ block: 'start' });
  };

  // The dashboard's "Order now" opens the form with the low-stock parts filled in.
  const [creating, setCreating] = useState(params.get('new') === 'low');
  const [autoLow] = useState(params.get('new') === 'low');
  const closeCreating = () => {
    setCreating(false);
    if (params.has('new')) setParams((p) => (p.delete('new'), p), { replace: true });
  };
  const [supplying, setSupplying] = useState<PurchaseOrderDto | null>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [choosing, setChoosing] = useState<{ order: PurchaseOrderDto; line: Line } | null>(null);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const openRows = useOpenGroups();

  const orders = useQuery({
    queryKey: ['purchase-orders', 'page', filters.query],
    queryFn: () => api.get<PoPageDto>(`/purchase-orders/page?${toQueryString(filters.query)}`),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const rows = orders.data?.items ?? [];
  const total = orders.data?.total ?? 0;
  const shownPage = orders.data?.page ?? filters.page;

  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'send' | 'accept' }) => api.post(`/purchase-orders/${id}/${action}`, {}),
    onSuccess: (_r, v) => {
      toast.success(v.action === 'send' ? 'Sent to the Central Store' : 'Order accepted');
      void queryClient.invalidateQueries();
    },
    onError: (e) => toast.error(reasonOf(e)),
  });
  const onAction = (order: PurchaseOrderDto, action: OrderAction) => {
    if (action === 'supply') setSupplying(order);
    else if (action === 'send' || action === 'accept') act.mutate({ id: order.id, action });
    else setAsking({ order, kind: action });
  };

  // ── Ticking: new orders are accepted together, drafts are sent together ──
  const bulk = useBulkRun({ selected, onSelectedChange: setSelected, noun: 'order' });
  const bulkAction = view === 'new' && isSupplier ? 'accept' : view === 'draft' && isBranch ? 'send' : null;
  const bulkLabel = bulkAction === 'accept' ? 'Accept' : 'Send to Central Store';
  const tick = (ids: string[]) => {
    const all = ids.every((id) => selected.has(id));
    const next = new Set(selected);
    for (const id of ids) {
      if (all) next.delete(id);
      else next.add(id);
    }
    setSelected(next);
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{isCentral ? 'Branch Purchase Orders' : 'Purchase Orders'}</h1>
          <p className="mt-0.5 text-sm text-slate-500">{orders.data ? `${plural(total, 'order')} · ${LABELS[view]}` : isCentral ? 'Orders from the branches' : 'Parts ordered from the Central Store'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          {isSupplier && <FilterSelect value={branchId} onChange={(v) => update({ branchId: v })} placeholder="All branches" options={branches.filter((b) => b.type !== 'CENTRAL_STORE').map((b) => ({ value: b.id, label: `${b.name} (${b.code})` }))} />}
          {isBranch && <Button onClick={() => setCreating(true)} className="h-10 whitespace-nowrap max-sm:flex-1"><Plus className="size-4" aria-hidden /> New order</Button>}
        </div>
      </div>

      <StatusTabs views={isCentral ? CENTRAL_VIEWS : isSupplier ? ALL_VIEWS : BRANCH_VIEWS} labels={LABELS} counts={orders.data?.counts ?? {}} view={view} onChange={(v) => update({ view: v })} />

      <div ref={listTop} className="theme-panel scroll-mt-3 rounded-xl bg-white ring-1 ring-slate-200/80">
        {filters.toolbar}
        <ListMessage
          error={orders.error}
          loading={!orders.data}
          empty={!rows.length}
          emptyText={filters.filtered ? 'No orders match' : EMPTY[view]}
          onRetry={() => void orders.refetch()}
          onShowAll={filters.filtered || view !== 'all' ? filters.showAll : undefined}
          showAllLabel="Show all orders"
        />
        {!orders.error && rows.length > 0 && (
          <div style={{ '--chk': bulkAction ? '1.25rem' : '0px' } as React.CSSProperties} className={`pl transition-opacity duration-150 ${orders.isPlaceholderData ? 'pointer-events-none opacity-60' : ''}`}>
            <div className={`pl-head pl-log pl-acts ${bulkAction ? '' : 'pl-view'}`}>
              {bulkAction ? <input type="checkbox" checked={rows.every((o) => selected.has(o.id))} onChange={() => tick(rows.map((o) => o.id))} aria-label="Select all on this page" className="block size-5 cursor-pointer accent-brand-600" /> : <span />}
              {bulkAction && <span className="pl-narrow">Select all on this page</span>}
              <span className="pl-wide">Order</span>
              <span className="pl-wide">Parts</span>
              <span className="pl-wide">Quantity</span>
              <span className="pl-wide">Progress</span>
              <span className="pl-wide" />
            </div>
            {rows.map((o) => (
              <OrderRow
                key={o.id}
                order={o}
                isSupplier={isSupplier}
                isBranch={isBranch}
                open={openRows.isOpen(o.id)}
                onToggle={() => openRows.toggle(o.id)}
                tick={bulkAction ? { checked: selected.has(o.id), onChange: () => tick([o.id]) } : undefined}
                busy={act.isPending ? (act.variables.id === o.id ? act.variables.action : 'other') : undefined}
                onAction={(action) => onAction(o, action)}
                onChoosePart={(line) => setChoosing({ order: o, line })}
              />
            ))}
          </div>
        )}
        <ListBar dark={selected.size > 0}>
          {selected.size > 0 && bulkAction ? (
            <div className="flex flex-col gap-2.5 p-3 md:min-h-14 md:flex-row md:items-center md:px-4 md:py-2">
              <p className="flex items-center justify-between gap-3 text-sm" aria-live="polite">
                <span className="font-semibold">{selected.size} selected</span>
                <button type="button" onClick={() => setSelected(new Set())} className="py-1 underline-offset-4 opacity-80 hover:underline hover:opacity-100">Clear</button>
              </p>
              <Button onClick={() => setConfirmBulk(true)} loading={!!bulk.busy} className="h-11 md:h-10">{bulkAction === 'accept' ? <Check className="size-4" aria-hidden /> : <Send className="size-4" aria-hidden />} {bulkLabel}</Button>
            </div>
          ) : (
            <ListBarRow>
              {filters.filtersButton('md:hidden')}
              <p className="hidden text-sm text-slate-500 md:block">
                {total ? `${num((shownPage - 1) * PAGE_SIZE + 1)}–${num(Math.min(total, shownPage * PAGE_SIZE))} of ${num(total)}` : 'No orders'}
                {total > 0 && <span className="hidden xl:inline"> · Click an order to see its parts and history</span>}
              </p>
              <PageNumbers page={shownPage} pages={Math.max(1, Math.ceil(total / PAGE_SIZE))} onChange={goTo} />
            </ListBarRow>
          )}
        </ListBar>
      </div>
      {filters.drawer(total, orders.isPlaceholderData)}

      <Modal open={creating} onClose={closeCreating} title="New order to the Central Store" size="lg">
        {creating && <NewOrderForm autoLow={autoLow} onDone={closeCreating} />}
      </Modal>
      <Modal open={!!supplying} onClose={() => setSupplying(null)} title={`Supply ${supplying?.poNumber ?? ''}`} size="lg">
        {supplying && (
          <SupplyDialog
            po={supplying}
            lines={supplying.lines.flatMap((l) => {
              const pending = supplying.progress.find((p) => p.partId === l.partId)?.pending ?? 0;
              return pending > 0 && l.partCode !== PO_TYPED_CODE ? [{ partId: l.partId, code: l.partCode, name: `${l.product}${l.color ? ` (${l.color})` : ''}`, quantity: pending, pending, rate: l.unitCost }] : [];
            })}
            onDone={() => setSupplying(null)}
          />
        )}
      </Modal>
      <Modal
        open={!!asking}
        onClose={() => setAsking(null)}
        title={!asking ? '' : asking.kind === 'reject' ? `Reject ${asking.order.poNumber}?` : asking.kind === 'close' ? `Close ${asking.order.poNumber} short?` : `Reply on ${asking.order.poNumber}`}
        size="sm"
      >
        {asking && <ReasonForm key={asking.order.id + asking.kind} asking={asking} onDone={() => setAsking(null)} />}
      </Modal>
      <Modal open={!!choosing} onClose={() => setChoosing(null)} title={`Choose part for ${choosing?.order.poNumber ?? ''}`}>
        {choosing && <ChoosePartForm key={choosing.order.id + choosing.line.partId} order={choosing.order} line={choosing.line} isBranch={isBranch} onDone={() => setChoosing(null)} />}
      </Modal>
      <ConfirmDialog
        open={confirmBulk}
        title={`${bulkLabel}: ${plural(selected.size, 'order')}?`}
        message={bulkAction === 'accept' ? 'The branches see that their orders are being prepared. You can then supply them in full or in parts.' : 'The Central Store gets these orders now. They can no longer be changed.'}
        confirmLabel={bulkLabel}
        loading={!!bulk.busy}
        onConfirm={() => void bulk.run(bulkAction === 'accept' ? 'Accepted' : 'Sent', (id) => api.post(`/purchase-orders/${id}/${bulkAction}`, {})).then(() => setConfirmBulk(false))}
        onClose={() => !bulk.busy && setConfirmBulk(false)}
      />
    </div>
  );
}

const ASK = {
  reject: { label: 'Reason', hint: 'The branch sees this', placeholder: 'e.g. Not a part we keep', submit: 'Reject order', done: 'Order rejected', text: 'Nothing will be supplied and the order is finished.' },
  close: { label: 'Reason', hint: 'The branch sees this', placeholder: 'e.g. The rest is discontinued', submit: 'Close short', done: 'Order closed short', text: 'What was sent stays as it is. The pending quantity will not be supplied.' },
  remark: { label: 'Message to the branch', hint: undefined, placeholder: 'e.g. Expected in 2 to 4 days', submit: 'Save', done: 'Message saved', text: '' },
} as const;

/** The Central Store's reason for rejecting or closing an order, or a message with "not available now". */
function ReasonForm({ asking: { order, kind }, onDone }: { asking: NonNullable<Asking>; onDone: () => void }) {
  const queryClient = useQueryClient();
  const ask = ASK[kind];
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const canMark = kind === 'remark' && ['SENT', 'ACCEPTED', 'UNAVAILABLE'].includes(order.stage);
  const [unavailable, setUnavailable] = useState(canMark);
  const save = useMutation({
    mutationFn: () => (kind === 'remark' ? api.post(`/purchase-orders/${order.id}/remarks`, { remark: text.trim(), markUnavailable: unavailable }) : api.post(`/purchase-orders/${order.id}/${kind}`, { reason: text.trim() })),
    onSuccess: () => {
      toast.success(kind === 'remark' && unavailable ? 'Marked as unavailable' : ask.done);
      void queryClient.invalidateQueries();
      onDone();
    },
    onError: (e) => setError(reasonOf(e)),
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim().length < 3) return setError(kind === 'remark' ? 'Enter a message' : 'Enter the reason');
        save.mutate();
      }}
    >
      {ask.text && <p className="text-sm text-slate-600">{ask.text}</p>}
      <Field label={ask.label} required error={error} hint={ask.hint}>
        <textarea value={text} onChange={(e) => (setText(e.target.value), setError(undefined))} rows={3} maxLength={300} placeholder={ask.placeholder} data-autofocus className={inputClass} />
      </Field>
      {canMark && (
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={unavailable} onChange={(e) => setUnavailable(e.target.checked)} className="size-4 accent-brand-600" /> Mark the order as unavailable for now
        </label>
      )}
      <FormActions onCancel={onDone} loading={save.isPending} submitLabel={ask.submit} />
    </form>
  );
}
