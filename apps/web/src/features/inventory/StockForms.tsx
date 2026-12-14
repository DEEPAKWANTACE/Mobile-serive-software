import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ADJUSTMENT_REASONS, ADJUSTMENT_REASON_LABELS, type AdjustmentReason, type BranchDto, type Paginated, type PartLookupDto, type StockRowDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Field, inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { SupplyDialog } from '@/features/purchase/SupplyDialog';
import { api, ApiError } from '@/lib/api-client';
import { useOptions } from '@/lib/crud';
import { PartCodeInput } from './PartCodeInput';

/** Purchase order for the ticked parts: quantity starts at what brings each part above its low-stock level. */
export function OrderSelectedForm({ rows, branchId, onDone }: { rows: StockRowDto[]; branchId: string; onDone: (sent: boolean) => void }) {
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
                <td className="px-3 py-1.5">{r.part.name}{r.part.color && ` (${r.part.color})`}</td>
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
          <span className="font-mono font-semibold">{initial.code}</span> · {initial.name}{initial.color && ` (${initial.color})`}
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
export function DirectSupply({ part, onDone }: { part: StockRowDto['part']; onDone: () => void }) {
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

export function TransferForm({ part, branchId, recallTo, onDone }: { part: StockRowDto['part']; branchId: string; recallTo?: string; onDone: () => void }) {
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
        <span className="font-mono font-semibold">{part.code}</span> · {part.name}{part.color && ` (${part.color})`}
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
