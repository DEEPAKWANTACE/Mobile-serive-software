import { useState } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { PackagePlus, SlidersHorizontal, Truck, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  ADJUSTMENT_REASONS,
  ADJUSTMENT_REASON_LABELS,
  ROLES,
  type AdjustmentReason,
  type BranchDto,
  type Paginated,
  type PartLookupDto,
  type StockAdjustmentRequestDto,
  type StockRowDto,
} from '@msm/shared';
import { BulkBar } from '@/components/ui/BulkBar';
import { Button } from '@/components/ui/Button';
import { IconAction } from '@/components/ui/IconAction';
import { Card } from '@/components/ui/Card';
import { useAuth } from '@/features/auth/auth-context';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, inputClass } from '@/components/ui/Field';
import { FilterBar, SearchInput } from '@/components/ui/Filters';
import { FormActions } from '@/components/ui/FormActions';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { api, ApiError } from '@/lib/api-client';
import { toQueryString, useOptions } from '@/lib/crud';
import { formatCurrency } from '@/lib/format';
import { PartCodeInput } from './PartCodeInput';
import { useStoreBranch } from './useStoreBranch';
import { SupplyDialog } from '@/features/purchase/SupplyDialog';

type Dialog = { kind: 'receive' | 'adjust' | 'transfer' | 'recall' | 'supply' | 'order'; part?: StockRowDto['part'] } | null;

export function StockPage() {
  const { user } = useAuth();
  const isBranchStorekeeper = user?.role === ROLES.STOREKEEPER;
  const canApproveAdjustments = user?.role === ROLES.SUPER_ADMIN || user?.role === ROLES.BRANCH_MANAGER || user?.role === ROLES.CENTRAL_STOREKEEPER;
  const { branchId, picker, needsBranch, isCentral, viewingOther, ownBranchId, branchName } = useStoreBranch();
  const [search, setSearch] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog>(null);
  // Ticked rows, kept with their data so an order can list parts ticked on other pages too.
  const [picked, setPicked] = useState<Map<string, StockRowDto>>(new Map());
  const selected = new Set(picked.keys());
  const setSelected = (ids: Set<string>) =>
    setPicked((cur) => {
      const next = new Map<string, StockRowDto>();
      for (const id of ids) {
        const row = cur.get(id) ?? data?.items.find((r) => r.part.id === id);
        if (row) next.set(id, row);
      }
      return next;
    });
  const canOrder = !viewingOther && !isCentral;

  const params = { branchId, search, lowOnly: lowOnly || undefined, page, pageSize: 50 };
  const { data, isLoading } = useQuery({
    queryKey: ['inventory', 'stock', params],
    queryFn: () => api.get<Paginated<StockRowDto>>(`/inventory/stock?${toQueryString(params)}`),
    enabled: !needsBranch,
  });

  const columns: Column<StockRowDto>[] = [
    { header: 'Code', cell: (r) => <span className="font-mono font-semibold">{r.part.code}</span> },
    { header: 'Part', cell: (r) => r.part.name },
    { header: 'Selling price', cell: (r) => formatCurrency(r.part.sellingPrice) },
    {
      header: 'In stock',
      cell: (r) => (
        <span className={`font-semibold ${r.low ? 'text-red-600' : ''}`}>
          {r.quantity}
          {r.low && <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-xs font-normal">Low (≤ {r.part.reorderLevel})</span>}
        </span>
      ),
    },
    {
      header: '',
      className: 'text-right',
      cell: (r) =>
        viewingOther ? (
          r.quantity > 0 && (
            <IconAction icon={Undo2} label="Recall to Central Store" onClick={() => setDialog({ kind: 'recall', part: r.part })} />
          )
        ) : (
          <div className="flex items-center justify-end gap-1">
            {!isBranchStorekeeper && (
              <IconAction icon={PackagePlus} label="Stock in" onClick={() => setDialog({ kind: 'receive', part: r.part })} />
            )}
            <IconAction icon={SlidersHorizontal} label={isBranchStorekeeper ? 'Request adjustment' : 'Adjust stock'} onClick={() => setDialog({ kind: 'adjust', part: r.part })} />
            {r.quantity > 0 && (
              <IconAction icon={Truck} label={isCentral ? 'Supply to a branch' : 'Send to another branch'} onClick={() => setDialog({ kind: isCentral ? 'supply' : 'transfer', part: r.part })} />
            )}
          </div>
        ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Stock"
        description={viewingOther ? `Viewing ${branchName} — the branch manages its own stock; you can recall parts` : isCentral ? 'Spare parts in the Central Store' : 'Spare parts in this branch'}
        actions={
          !needsBranch && !viewingOther && !isBranchStorekeeper && (
            <Button onClick={() => setDialog({ kind: 'receive' })}>Stock in</Button>
          )
        }
      />
      <FilterBar>
        {picker}
        <SearchInput onSearch={(v) => (setSearch(v), setPage(1))} placeholder="Search code or name" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={lowOnly} onChange={(e) => (setLowOnly(e.target.checked), setPage(1))} className="size-4 accent-brand-600" />
          Low stock only
        </label>
      </FilterBar>
      {needsBranch ? (
        <p className="text-sm text-slate-500">Select a branch.</p>
      ) : (
        <>
          {canOrder && (
            <BulkBar
              selected={selected}
              onSelectedChange={setSelected}
              noun="part"
              actions={[{ label: 'Order selected from Central Store', onClick: () => setDialog({ kind: 'order' }) }]}
            />
          )}
          <DataTable
            columns={columns}
            rows={data?.items}
            rowKey={(r) => r.part.id}
            isLoading={isLoading}
            emptyMessage="No parts in the master yet"
            {...(canOrder && { selected, onSelectedChange: setSelected })}
          />
          {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} />}
          <AdjustmentRequestsPanel branchId={branchId} canApprove={canApproveAdjustments} />
        </>
      )}
      <Modal open={dialog?.kind === 'receive' || dialog?.kind === 'adjust'} onClose={() => setDialog(null)} title={dialog?.kind === 'adjust' ? (isBranchStorekeeper ? 'Request stock adjustment' : 'Adjust stock') : 'Stock in'} size="sm">
        {(dialog?.kind === 'receive' || dialog?.kind === 'adjust') && <StockForm kind={dialog.kind} part={dialog.part} branchId={branchId} requestOnly={isBranchStorekeeper} onDone={() => setDialog(null)} />}
      </Modal>
      <Modal open={dialog?.kind === 'order'} onClose={() => setDialog(null)} title="Order from the Central Store" size="lg">
        {dialog?.kind === 'order' && (
          <OrderSelectedForm
            rows={[...picked.values()]}
            branchId={branchId}
            onDone={(sent) => {
              setDialog(null);
              if (sent) setPicked(new Map());
            }}
          />
        )}
      </Modal>
      <Modal open={dialog?.kind === 'recall'} onClose={() => setDialog(null)} title={`Recall from ${branchName}`} size="sm">
        {dialog?.kind === 'recall' && dialog.part && <TransferForm part={dialog.part} branchId={branchId} recallTo={ownBranchId} onDone={() => setDialog(null)} />}
      </Modal>
      <Modal open={dialog?.kind === 'supply'} onClose={() => setDialog(null)} title="Supply to a branch" size="lg">
        {dialog?.kind === 'supply' && dialog.part && <DirectSupply part={dialog.part} onDone={() => setDialog(null)} />}
      </Modal>
      <Modal open={dialog?.kind === 'transfer'} onClose={() => setDialog(null)} title="Send parts to another branch" size="sm">
        {dialog?.kind === 'transfer' && dialog.part && <TransferForm part={dialog.part} branchId={branchId} onDone={() => setDialog(null)} />}
      </Modal>
    </div>
  );
}

/** Purchase order for the ticked parts: quantity starts at what brings each part above its low-stock level. */
function OrderSelectedForm({ rows, branchId, onDone }: { rows: StockRowDto[]; branchId: string; onDone: (sent: boolean) => void }) {
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.part.id, String(Math.max(1, r.part.reorderLevel + 1 - r.quantity))])),
  );
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: (send: boolean) =>
      api.post('/purchase-orders', {
        branchId: branchId || undefined,
        note: note.trim() || undefined,
        send,
        lines: rows.map((r) => ({ partId: r.part.id, quantity: Number(qty[r.part.id]) })),
      }),
    onSuccess: (_d, send) => {
      toast.success(send ? 'Purchase order sent to the Central Store' : 'Purchase order saved as a draft');
      onDone(true);
    },
    onError: (e) => toast.error(e.message),
  });
  const bad = rows.some((r) => !(Number(qty[r.part.id]) >= 1));
  return (
    <div className="space-y-3">
      <div className="max-h-80 overflow-auto rounded-md border border-slate-200">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
            <tr><th className="px-3 py-1.5">Code</th><th className="px-3 py-1.5">Part</th><th className="px-3 py-1.5 text-right">In stock</th><th className="px-3 py-1.5 text-right">Order qty</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.part.id}>
                <td className="px-3 py-1.5 font-mono text-xs font-semibold">{r.part.code}</td>
                <td className="px-3 py-1.5">{r.part.name}</td>
                <td className="px-3 py-1.5 text-right">{r.quantity}</td>
                <td className="px-3 py-1.5 text-right">
                  <input
                    value={qty[r.part.id] ?? ''}
                    onChange={(e) => setQty((q) => ({ ...q, [r.part.id]: e.target.value }))}
                    inputMode="numeric"
                    aria-label={`Quantity of ${r.part.code}`}
                    className={`${inputClass} w-20! text-right`}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Field label="Note (optional)">
        <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} maxLength={300} />
      </Field>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={() => onDone(false)} disabled={save.isPending}>Cancel</Button>
        <Button variant="secondary" onClick={() => save.mutate(false)} disabled={bad} loading={save.isPending && save.variables === false}>Save as draft</Button>
        <Button onClick={() => save.mutate(true)} disabled={bad} loading={save.isPending && save.variables === true}>Send to Central Store</Button>
      </div>
    </div>
  );
}

function AdjustmentRequestsPanel({ branchId, canApprove }: { branchId: string; canApprove: boolean }) {
  const qc = useQueryClient();
  const reqs = useQuery({
    queryKey: ['inventory', 'adjustment-requests', branchId],
    queryFn: () => api.get<StockAdjustmentRequestDto[]>(`/inventory/adjustment-requests?${toQueryString({ branchId: branchId || undefined })}`),
  });
  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'APPROVED' | 'REJECTED' }) =>
      api.post(`/inventory/adjustment-requests/${id}/decide`, { decision }),
    onSuccess: (_r, v) => {
      toast.success(v.decision === 'APPROVED' ? 'Adjustment approved & stock updated' : 'Adjustment rejected');
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed'),
  });
  const rows = reqs.data ?? [];
  if (rows.length === 0) return null;
  return (
    <Card title="Stock Adjustment Requests" subtitle="Requires authorized approval before stock is updated" className="mt-4">
      <div className="divide-y divide-slate-100 text-xs">
        {rows.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <div>
              <span className="font-mono font-semibold">{r.part.code}</span> · {r.part.name}{' '}
              <span className={r.quantity > 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-rose-600'}>
                ({r.quantity > 0 ? `+${r.quantity}` : r.quantity})
              </span>
              <span className="ml-2 text-slate-500">
                [{ADJUSTMENT_REASON_LABELS[r.reason]}] {r.note} · by {r.requestedBy}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${r.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-700' : r.status === 'REJECTED' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>
                {r.status}
              </span>
              {canApprove && r.status === 'PENDING' && (
                <>
                  <Button size="sm" onClick={() => decide.mutate({ id: r.id, decision: 'APPROVED' })} disabled={decide.isPending}>
                    Approve
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => decide.mutate({ id: r.id, decision: 'REJECTED' })} disabled={decide.isPending}>
                    Reject
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function StockForm({ kind, part: initial, branchId, requestOnly, onDone }: { kind: 'receive' | 'adjust'; part?: StockRowDto['part']; branchId: string; requestOnly?: boolean; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [part, setPart] = useState<{ id: string; code: string; name: string } | null>(initial ?? null);
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState<AdjustmentReason>('MISMATCH');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});

  const save = useMutation({
    mutationFn: async (): Promise<{ balance?: number; status?: string }> =>
      kind === 'receive'
        ? api.post<{ balance?: number }>('/inventory/receipts', { branchId, partId: part!.id, quantity, unitCost, reference, note })
        : requestOnly
          ? api.post<{ status: string }>('/inventory/adjustment-requests', { branchId, partId: part!.id, quantity, reason, note })
          : api.post<{ balance?: number }>('/inventory/adjustments', { branchId, partId: part!.id, quantity, note }),
    onSuccess: (r) => {
      toast.success(requestOnly && kind === 'adjust' ? `${part!.code} — adjustment request submitted for approval` : `${part!.code} — stock now ${r.balance}`);
      void queryClient.invalidateQueries();
      onDone();
    },
    onError: (err) => {
      const d = err instanceof ApiError ? (err.details as Record<string, string[]> | undefined) : undefined;
      if (d) setErrors(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v?.[0]])));
      else toast.error(err.message);
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!part) return setErrors({ partId: 'Find the part by its code' });
        save.mutate();
      }}
      className="space-y-4"
    >
      {initial ? (
        <p className="text-sm">
          <span className="font-mono font-semibold">{initial.code}</span> · {initial.name}
        </p>
      ) : (
        <Field label="Part" required error={errors.partId}>
          <PartCodeInput branchId={branchId} onFound={(p: PartLookupDto) => setPart(p)} />
        </Field>
      )}
      <Field
        label={kind === 'adjust' ? 'Change (+ / −)' : 'Quantity received'}
        required
        error={errors.quantity}
        hint={kind === 'adjust' ? 'e.g. -1 for a damaged part, +2 after a recount' : undefined}
      >
        <input value={quantity} onChange={(e) => setQuantity(e.target.value)} inputMode="numeric" className={inputClass} />
      </Field>
      {kind === 'receive' && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Unit cost (₹)" error={errors.unitCost}>
            <input value={unitCost} onChange={(e) => setUnitCost(e.target.value)} inputMode="decimal" className={inputClass} />
          </Field>
          <Field label="Invoice / ref." error={errors.reference}>
            <input value={reference} onChange={(e) => setReference(e.target.value)} className={inputClass} />
          </Field>
        </div>
      )}
      {kind === 'adjust' && requestOnly && (
        <Field label="Adjustment Reason" required>
          <select className={inputClass} value={reason} onChange={(e) => setReason(e.target.value as AdjustmentReason)}>
            {ADJUSTMENT_REASONS.map((r) => (
              <option key={r} value={r}>
                {ADJUSTMENT_REASON_LABELS[r]}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label={kind === 'adjust' ? 'Details / Reason' : 'Note'} required={kind === 'adjust'} error={errors.note}>
        <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
      </Field>
      <FormActions onCancel={onDone} loading={save.isPending} submitLabel={kind === 'adjust' ? 'Save adjustment' : 'Add to stock'} />
    </form>
  );
}

/** Central sends one part to a branch without a purchase order; it still gets a supply challan. */
function DirectSupply({ part, onDone }: { part: StockRowDto['part']; onDone: () => void }) {
  const { items: branches } = useOptions<BranchDto>('branches');
  const [to, setTo] = useState('');
  const rate = useQuery({
    queryKey: ['parts', 'cost', part.code],
    queryFn: () => api.get<Paginated<{ id: string; costPrice: number | null }>>(`/parts?scope=effective&search=${encodeURIComponent(part.code)}&pageSize=50`),
  });
  const cost = rate.data?.items.find((p) => p.id === part.id)?.costPrice ?? 0;
  const target = branches.find((b) => b.id === to);
  return (
    <div className="space-y-4">
      <Field label="To branch" required>
        <select value={to} onChange={(e) => setTo(e.target.value)} className={inputClass}>
          <option value="">Select branch</option>
          {branches.filter((b) => b.type !== 'CENTRAL_STORE').map((b) => (
            <option key={b.id} value={b.id}>{b.name} ({b.code})</option>
          ))}
        </select>
      </Field>
      {target && !rate.isLoading && (
        <SupplyDialog key={target.id} branch={{ id: target.id, name: target.name }} lines={[{ partId: part.id, code: part.code, name: part.name, quantity: 1, rate: cost }]} onDone={onDone} />
      )}
    </div>
  );
}

function TransferForm({ part, branchId, recallTo, onDone }: { part: StockRowDto['part']; branchId: string; recallTo?: string; onDone: () => void }) {
  const queryClient = useQueryClient();
  const { items: branches } = useOptions<BranchDto>('branches');
  const [to, setTo] = useState(recallTo ?? '');
  const [quantity, setQuantity] = useState('1');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const send = useMutation({
    mutationFn: () => api.post('/inventory/transfers', { fromBranchId: branchId, toBranchId: to, partId: part.id, quantity, note: note || null }),
    onSuccess: () => {
      toast.success(recallTo ? `${part.code} recalled — receive it under Stock Transfers when it arrives` : `${part.code} sent — the other branch must receive it`);
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      onDone();
    },
    onError: (err) => {
      const d = err instanceof ApiError ? (err.details as Record<string, string[]> | undefined) : undefined;
      if (d) setErrors(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v?.[0]])));
      else toast.error(err.message);
    },
  });
  return (
    <form onSubmit={(e) => (e.preventDefault(), send.mutate())} className="space-y-4">
      <p className="text-sm">
        <span className="font-mono font-semibold">{part.code}</span> · {part.name}
      </p>
      {recallTo ? (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">The quantity leaves the branch stock now and reaches the Central Store when you receive it.</p>
      ) : (
        <Field label="To branch" required error={errors.toBranchId}>
          <select value={to} onChange={(e) => setTo(e.target.value)} className={inputClass}>
            <option value="">Select branch</option>
            {branches.filter((b) => b.id !== branchId).map((b) => (
              <option key={b.id} value={b.id}>{b.name} ({b.code})</option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Quantity" required error={errors.quantity}>
        <input value={quantity} onChange={(e) => setQuantity(e.target.value)} inputMode="numeric" className={inputClass} />
      </Field>
      <Field label="Note">
        <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} placeholder="e.g. Urgent for job WHF01-2610-0003" />
      </Field>
      <FormActions onCancel={onDone} loading={send.isPending} submitLabel={recallTo ? 'Recall' : 'Send'} />
    </form>
  );
}
