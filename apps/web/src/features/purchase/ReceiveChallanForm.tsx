import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { SupplyDto } from '@msm/shared';
import { inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { api } from '@/lib/api-client';
import { productOf } from './challan';

type Count = { quantity: string; note: string };

/** Counting in a challan: every part still on the way, filled in as sent; fewer pieces need a reason. */
export function ReceiveChallanForm({ supply, onDone }: { supply: SupplyDto; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [lines] = useState(() => supply.lines.filter((l) => l.status === 'SENT'));
  const [counts, setCounts] = useState<Record<string, Count>>(() => Object.fromEntries(lines.map((l) => [l.transferId, { quantity: String(l.quantity), note: '' }])));
  /** Lines already saved, when a later one was refused: trying again goes on with the rest. */
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const check = lines.map((l) => {
    const c = counts[l.transferId]!;
    const quantity = Number(c.quantity);
    const badQuantity = c.quantity.trim() === '' || !Number.isInteger(quantity) || quantity < 0 || quantity > l.quantity;
    return { line: l, quantity, note: c.note.trim(), badQuantity, short: !badQuantity && quantity < l.quantity };
  });
  const edit = (id: string, patch: Partial<Count>) => {
    setCounts((all) => ({ ...all, [id]: { ...all[id]!, ...patch } }));
    setErrors(({ [id]: _gone, ...rest }) => rest);
  };
  const short = check.some((c) => c.short);

  const save = async () => {
    const bad = Object.fromEntries(
      check.flatMap((c) => (c.badQuantity ? [[c.line.transferId, `Enter a number from 0 to ${c.line.quantity}`]] : c.short && c.note.length < 3 ? [[c.line.transferId, 'Say why pieces are missing']] : [])),
    );
    setErrors(bad);
    if (Object.keys(bad).length) return;
    setBusy(true);
    const done = new Set(saved);
    let failed = false;
    // One after the other: each line is its own stock entry.
    for (const c of check) {
      const id = c.line.transferId;
      if (done.has(id)) continue;
      try {
        await api.post(`/inventory/transfers/${id}/receive`, { receivedQuantity: c.quantity, note: c.short ? c.note : undefined });
        done.add(id);
      } catch (e) {
        failed = true;
        setErrors((all) => ({ ...all, [id]: (e as Error).message }));
      }
    }
    setSaved(done);
    setBusy(false);
    void queryClient.invalidateQueries();
    if (failed) return;
    const pieces = check.reduce((s, c) => s + c.quantity, 0);
    toast.success(`${supply.challanNumber}: ${pieces} piece${pieces === 1 ? '' : 's'} added to stock`);
    onDone();
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="space-y-4"
    >
      <p className="text-sm text-slate-600">Count what arrived. The numbers are filled in as sent; change one if pieces are missing.</p>
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
        {check.map(({ line: l, short: isShort }) => {
          const id = l.transferId;
          const isSaved = saved.has(id);
          return (
            <li key={id} className="px-3 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0 break-words">
                  <span className="mr-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold">{l.partCode}</span>
                  <span className="font-medium">{productOf(l)}</span>
                  <span className="block text-xs text-slate-500">{isSaved ? 'Already added to stock' : `Sent ${l.quantity}`}</span>
                </span>
                <input
                  value={counts[id]!.quantity}
                  onChange={(e) => edit(id, { quantity: e.target.value })}
                  disabled={isSaved || busy}
                  inputMode="numeric"
                  aria-label={`Pieces of ${l.partCode} that arrived`}
                  aria-invalid={!!errors[id] || undefined}
                  className={`${inputClass} w-20! shrink-0 text-center tabular-nums max-md:text-base!`}
                />
              </div>
              {isShort && !isSaved && (
                <input
                  value={counts[id]!.note}
                  onChange={(e) => edit(id, { note: e.target.value })}
                  disabled={busy}
                  maxLength={300}
                  placeholder={`Why ${l.quantity - Number(counts[id]!.quantity)} missing, e.g. broken on the way`}
                  aria-label={`Why pieces of ${l.partCode} are missing`}
                  className={`${inputClass} mt-2 max-md:text-base!`}
                />
              )}
              {errors[id] && <p data-field-error className="mt-1 text-xs text-red-600">{errors[id]}</p>}
            </li>
          );
        })}
      </ul>
      <FormActions onCancel={onDone} loading={busy} submitLabel={short ? 'Receive short' : 'Add to stock'} />
    </form>
  );
}
