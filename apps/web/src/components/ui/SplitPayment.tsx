import { Plus, X } from 'lucide-react';
import { PAYMENT_MODE_LABELS, PAYMENT_MODES, roundMoney } from '@msm/shared';
import { formatCurrency } from '@/lib/format';
import { inputClass } from './Field';

export type SplitRow<M extends string = string> = { mode: M; amount: string; reference: string };

const DEFAULT_MODES = PAYMENT_MODES.map((m) => ({ value: m as string, label: PAYMENT_MODE_LABELS[m] }));

export const singleMode = <M extends string>(mode: M): SplitRow<M>[] => [{ mode, amount: '', reference: '' }];

/** The rows as payments. A single row always carries the whole amount. */
export const splitToPayments = <M extends string>(rows: SplitRow<M>[], total: number) =>
  rows.length === 1
    ? [{ mode: rows[0]!.mode, amount: roundMoney(total), reference: rows[0]!.reference.trim() || null }]
    : rows.filter((r) => Number(r.amount) > 0).map((r) => ({ mode: r.mode, amount: roundMoney(Number(r.amount)), reference: r.reference.trim() || null }));

/** Body fields for API calls that take one `mode` and an optional `split`. */
export function splitToBody<M extends string>(rows: SplitRow<M>[], total: number) {
  const payments = splitToPayments(rows, total);
  return { mode: payments[0]?.mode ?? rows[0]!.mode, reference: payments[0]?.reference ?? null, split: rows.length > 1 ? payments : null };
}

export const splitIsComplete = (rows: SplitRow[], total: number) => rows.length === 1 || roundMoney(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0)) === roundMoney(total);

/**
 * Mode of payment for one amount, with "Split" to divide it over several modes (₹700 cash + ₹300 UPI). With two
 * rows, typing one amount fills in the other.
 */
export function SplitPayment<M extends string>({ rows, onChange, total, modes = DEFAULT_MODES as { value: M; label: string }[], error, label = 'Payment mode' }: {
  rows: SplitRow<M>[];
  onChange: (rows: SplitRow<M>[]) => void;
  total: number;
  modes?: { value: M; label: string }[];
  error?: string;
  label?: string;
}) {
  const split = rows.length > 1;
  const entered = roundMoney(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0));
  const set = (i: number, patch: Partial<SplitRow<M>>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setAmount = (i: number, amount: string) => {
    const rest = roundMoney(total - (Number(amount) || 0));
    onChange(rows.map((r, j) => (j === i ? { ...r, amount } : rows.length === 2 && rest >= 0 ? { ...r, amount: String(rest) } : r)));
  };
  const addRow = () => {
    const free = modes.find((m) => !rows.some((r) => r.mode === m.value)) ?? modes[0]!;
    const left = roundMoney(total - entered);
    onChange([...(split ? rows : [{ ...rows[0]!, amount: String(total) }]), { mode: free.value, amount: split && left > 0 ? String(left) : '', reference: '' }]);
  };
  const removeRow = (i: number) => {
    const next = rows.filter((_, j) => j !== i);
    onChange(next.length === 1 ? [{ ...next[0]!, amount: '' }] : next);
  };

  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 block text-sm font-medium text-slate-700">{label}</legend>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <select value={r.mode} onChange={(e) => set(i, { mode: e.target.value as M })} aria-label="Payment mode" className={`${inputClass} w-36!`}>
              {modes.map((m) => (
                <option key={m.value} value={m.value}>{m.label}</option>
              ))}
            </select>
            {split && <input value={r.amount} onChange={(e) => setAmount(i, e.target.value)} inputMode="decimal" placeholder="₹ Amount" aria-label="Amount" className={`${inputClass} w-28!`} />}
            {r.mode !== 'CASH' && <input value={r.reference} onChange={(e) => set(i, { reference: e.target.value })} maxLength={60} placeholder="Reference (optional)" aria-label="Reference" className={`${inputClass} w-44!`} />}
            {split && (
              <button type="button" onClick={() => removeRow(i)} aria-label="Remove this payment" title="Remove" className="grid size-8 place-items-center rounded-full text-slate-400 transition hover:bg-red-50 hover:text-red-600 active:scale-90">
                <X className="size-4" />
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs">
        {rows.length < 5 && total > 0 && (
          <button type="button" onClick={addRow} className="inline-flex items-center gap-1 font-medium text-brand-600 hover:underline">
            <Plus className="size-3.5" /> Split payment
          </button>
        )}
        {split && <span className={entered === roundMoney(total) ? 'text-emerald-700' : 'text-orange-700'}>{formatCurrency(entered)} of {formatCurrency(total)}</span>}
      </div>
      {error && <p data-field-error className="mt-1 text-xs text-red-600">{error}</p>}
    </fieldset>
  );
}
