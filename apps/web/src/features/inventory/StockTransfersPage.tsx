import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { BranchDto, Paginated, PartDto, StockTransferDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Field, inputClass } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { FilterBar } from '@/components/ui/Filters';
import { PageHeader } from '@/components/ui/PageHeader';
import { api } from '@/lib/api-client';
import { useOptions } from '@/lib/crud';
import { formatCurrency, formatDateTime, timeAgo } from '@/lib/format';
import { useStoreBranch } from './useStoreBranch';

type View = 'incoming' | 'outgoing' | 'all';
const STATUS: Record<StockTransferDto['status'], string> = {
  REQUESTED: 'Requested',
  APPROVED: 'Approved (Ready)',
  REJECTED: 'Rejected',
  SENT: 'In transit',
  PARTIALLY_RECEIVED: 'Partially Received',
  RECEIVED: 'Received',
  CANCELLED: 'Cancelled',
};

export function StockTransfersPage() {
  const queryClient = useQueryClient();
  const { branchId, picker, needsBranch, viewingOther, ownBranchId } = useStoreBranch();
  const [view, setView] = useState<View>('incoming');
  const [counting, setCounting] = useState<StockTransferDto | null>(null);
  const [counted, setCounted] = useState('');
  const [countNote, setCountNote] = useState('');
  const [reqOpen, setReqOpen] = useState(false);
  const [reqFromBranchId, setReqFromBranchId] = useState('');
  const [reqPartId, setReqPartId] = useState('');
  const [reqQty, setReqQty] = useState('1');
  const [reqNote, setReqNote] = useState('');

  const branches = useOptions<BranchDto>('branches', {}, { enabled: reqOpen });
  const parts = useQuery({
    queryKey: ['parts', 'transfer-req'],
    queryFn: () => api.get<Paginated<PartDto>>('/parts?pageSize=500&isActive=true'),
    enabled: reqOpen,
  });

  const requestStock = useMutation({
    mutationFn: () =>
      api.post('/inventory/transfers/request', {
        fromBranchId: reqFromBranchId,
        toBranchId: branchId || undefined,
        partId: reqPartId,
        quantity: Number(reqQty),
        note: reqNote.trim() || undefined,
      }),
    onSuccess: () => {
      setReqOpen(false);
      setReqNote('');
      toast.success('Stock transfer request sent');
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (e) => toast.error(e.message),
  });

  const { data, isLoading } = useQuery({
    queryKey: ['inventory', 'transfers', view, branchId],
    queryFn: () => api.get<StockTransferDto[]>(`/inventory/transfers?view=${view}${branchId ? `&branchId=${branchId}` : ''}`),
    enabled: !needsBranch,
  });
  const act = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: 'receive' | 'cancel' | 'approve' | 'reject' | 'dispatch' | 'resolve-shortage'; body?: { receivedQuantity?: number; note?: string } }) =>
      api.post(`/inventory/transfers/${id}/${action}`, body ?? {}),
    onSuccess: (_r, v) => {
      setCounting(null);
      const msgs: Record<string, string> = {
        receive: 'Received — added to stock',
        cancel: 'Transfer cancelled — stock returned',
        approve: 'Transfer request approved',
        reject: 'Transfer request rejected',
        dispatch: 'Approved transfer dispatched',
        'resolve-shortage': 'Shortage marked resolved',
      };
      toast.success(msgs[v.action] ?? 'Updated');
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (e) => toast.error(e.message),
  });

  const columns: Column<StockTransferDto>[] = [
    { header: 'Part', cell: (t) => <span><span className="font-mono font-semibold">{t.part.code}</span> · {t.part.name}</span> },
    { header: 'Colour / category', cell: (t) => [t.part.color, t.part.category].filter(Boolean).join(' · ') || '—' },
    {
      header: 'Qty',
      cell: (t) => (
        <span className="font-semibold">
          {t.quantity}
          {t.receivedQuantity != null && t.receivedQuantity !== t.quantity && <span className="ml-1 text-xs font-medium text-red-600">(counted {t.receivedQuantity})</span>}
        </span>
      ),
    },
    {
      header: 'Rates',
      cell: (t) => (
        <div className="text-xs text-slate-600">
          Buy {t.part.costPrice != null ? formatCurrency(t.part.costPrice) : '—'} · Sell {formatCurrency(t.part.sellingPrice)}
          {t.part.costPrice != null && <div>Value {formatCurrency(t.part.costPrice * t.quantity)}</div>}
        </div>
      ),
    },
    { header: 'Route', cell: (t) => `${t.from.code} → ${t.to.code}` },
    {
      header: 'Sent / Requested',
      cell: (t) => (
        <div className="text-sm">
          {t.sentAt ? `${formatDateTime(t.sentAt)} by ${t.sentBy ?? '-'}` : t.requestedAt ? `Req ${formatDateTime(t.requestedAt)} by ${t.requestedBy ?? '-'}` : '—'}
          {t.note && <div className="text-xs text-slate-500">“{t.note}”</div>}
          {t.discrepancyNote && <div className="text-xs font-medium text-red-600">Discrepancy: {t.discrepancyNote}</div>}
        </div>
      ),
    },
    {
      header: 'Status',
      cell: (t) =>
        t.status === 'SENT' && t.sentAt ? (
          <span className="font-medium text-orange-700">In transit {timeAgo(t.sentAt)}</span>
        ) : (
          `${STATUS[t.status]}${t.receivedAt ? ` ${formatDateTime(t.receivedAt)}` : ''}${t.receivedBy ? ` by ${t.receivedBy}` : ''}`
        ),
    },
    {
      header: '',
      className: 'text-right',
      cell: (t) => (
        <div className="flex justify-end gap-2">
          {t.status === 'REQUESTED' && view === 'outgoing' && (
            <>
              <Button size="sm" loading={act.isPending} onClick={() => act.mutate({ id: t.id, action: 'approve' })}>Approve</Button>
              <Button size="sm" variant="secondary" loading={act.isPending} onClick={() => act.mutate({ id: t.id, action: 'reject' })}>Reject</Button>
            </>
          )}
          {t.status === 'APPROVED' && view === 'outgoing' && (
            <Button size="sm" loading={act.isPending} onClick={() => act.mutate({ id: t.id, action: 'dispatch' })}>Dispatch</Button>
          )}
          {t.status === 'PARTIALLY_RECEIVED' && view === 'incoming' && (
            <Button size="sm" variant="secondary" loading={act.isPending} onClick={() => act.mutate({ id: t.id, action: 'resolve-shortage' })}>Resolve Shortage</Button>
          )}
          {t.status === 'SENT' &&
            (viewingOther ? (
              t.to.id === ownBranchId && <Button size="sm" variant="secondary" loading={act.isPending} onClick={() => act.mutate({ id: t.id, action: 'cancel' })}>Cancel recall</Button>
            ) : view === 'incoming' ? (
              <Button size="sm" onClick={() => { setCounting(t); setCounted(String(t.quantity)); setCountNote(''); }}>Check &amp; receive</Button>
            ) : view === 'outgoing' ? (
              <Button size="sm" variant="secondary" loading={act.isPending} onClick={() => act.mutate({ id: t.id, action: 'cancel' })}>Cancel</Button>
            ) : null)}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Stock Transfers"
        description="Request, approve, dispatch, and verify stock between branches."
        actions={!needsBranch && <Button onClick={() => setReqOpen(true)}>Request Stock from Branch</Button>}
      />
      <FilterBar>
        {picker}
        <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-sm">
          {([['incoming', 'To receive'], ['outgoing', 'Sent, in transit'], ['all', 'History']] as [View, string][]).map(([v, label]) => (
            <button key={v} type="button" onClick={() => setView(v)} className={`rounded px-3 py-1.5 ${view === v ? 'bg-brand-600 text-white' : 'text-slate-700 hover:bg-slate-50'}`}>
              {label}
            </button>
          ))}
        </div>
      </FilterBar>
      {needsBranch ? <p className="text-sm text-slate-500">Select a branch.</p> : <DataTable columns={columns} rows={data} rowKey={(t) => t.id} isLoading={isLoading} emptyMessage="Nothing here" />}
      <Modal open={!!counting} onClose={() => setCounting(null)} title="Check received stock" size="sm">
        {counting && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const qty = Number(counted);
              if (!Number.isInteger(qty) || qty < 0 || qty > counting.quantity) return toast.error(`Enter a quantity from 0 to ${counting.quantity}`);
              if (qty !== counting.quantity && countNote.trim().length < 3) return toast.error('Explain the difference');
              act.mutate({ id: counting.id, action: 'receive', body: { receivedQuantity: qty, note: countNote.trim() || undefined } });
            }}
          >
            <p className="text-sm"><span className="font-mono font-semibold">{counting.part.code}</span> · {counting.part.name} — sent <b>{counting.quantity}</b> from {counting.from.code}. Purchase and sale rates stay as set in the parts master.</p>
            <Field label="Quantity actually received">
              <input value={counted} onChange={(e) => setCounted(e.target.value)} inputMode="numeric" className={inputClass} autoFocus />
            </Field>
            {Number(counted) !== counting.quantity && (
              <Field label="Discrepancy note" required>
                <input value={countNote} onChange={(e) => setCountNote(e.target.value)} className={inputClass} placeholder="e.g. 1 piece broken in transit" />
              </Field>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setCounting(null)}>Cancel</Button>
              <Button type="submit" loading={act.isPending}>{Number(counted) === counting.quantity ? 'Accept stock' : 'Accept with discrepancy'}</Button>
            </div>
          </form>
        )}
      </Modal>
      <Modal open={reqOpen} onClose={() => setReqOpen(false)} title="Request Stock from Another Branch" size="sm">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            requestStock.mutate();
          }}
        >
          <Field label="From Branch (Excess Stock)" required>
            <select className={inputClass} value={reqFromBranchId} onChange={(e) => setReqFromBranchId(e.target.value)} required>
              <option value="">Select branch</option>
              {branches.items.filter((b) => b.id !== branchId && b.isActive).map((b) => (
                <option key={b.id} value={b.id}>{b.name} ({b.code})</option>
              ))}
            </select>
          </Field>
          <Field label="Spare Part" required>
            <select className={inputClass} value={reqPartId} onChange={(e) => setReqPartId(e.target.value)} required>
              <option value="">Select part</option>
              {(parts.data?.items ?? []).map((p) => (
                <option key={p.id} value={p.id}>{p.code} · {p.name}{p.color ? ` (${p.color})` : ''}</option>
              ))}
            </select>
          </Field>
          <Field label="Quantity" required>
            <input type="number" min={1} className={inputClass} value={reqQty} onChange={(e) => setReqQty(e.target.value)} required />
          </Field>
          <Field label="Note">
            <input className={inputClass} value={reqNote} onChange={(e) => setReqNote(e.target.value)} placeholder="Optional note" />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setReqOpen(false)}>Cancel</Button>
            <Button type="submit" loading={requestStock.isPending}>Submit Request</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
