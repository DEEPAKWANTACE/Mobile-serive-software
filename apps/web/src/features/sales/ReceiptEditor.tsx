import { Plus, X } from 'lucide-react';
import { isValidImei, roundMoney, SALES_PAY_MODE_LABELS, SALES_PAY_MODES, type SalesInvoiceInput, type SalesPayMode } from '@msm/shared';
import { Field, inputClass } from '@/components/ui/Field';
import { SuggestInput } from '@/components/ui/SuggestInput';
import { ImeiInput } from '@/features/jobs/ImeiInput';
import { formatCurrency } from '@/lib/format';
import { useSalesOptions } from './access';
import { useSalesSettings } from './common';

export type ReceiptRow = { mode: SalesPayMode; amount: string; reference: string; brand: string; model: string; imei1: string; imei2: string };
export type Credit = { returnNumber: string; left: number };

export const receiptRow = (mode: SalesPayMode = 'CASH', amount = ''): ReceiptRow => ({ mode, amount, reference: '', brand: '', model: '', imei1: '', imei2: '' });
export const receiptTotal = (rows: ReceiptRow[]) => roundMoney(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0));

export const receiptsToBody = (rows: ReceiptRow[]): NonNullable<SalesInvoiceInput['payments']> =>
  rows.filter((r) => Number(r.amount) > 0).map((r) => ({
    mode: r.mode,
    amount: roundMoney(Number(r.amount)),
    reference: r.reference.trim() || null,
    exchange: r.mode === 'EXCHANGE' ? { brand: r.brand, model: r.model, imei1: r.imei1, imei2: r.imei2 || null } : null,
  }));

/** What is still missing, in plain words; undefined when the payment can be saved. */
export function receiptProblem(rows: ReceiptRow[], due: number) {
  if (receiptTotal(rows) > due) return `Payment is more than ${formatCurrency(due)}`;
  for (const r of rows) {
    if (!(Number(r.amount) > 0)) continue;
    if (r.mode === 'EMI' && !r.reference.trim()) return 'Enter the finance company';
    if (r.mode === 'CREDIT_NOTE' && !r.reference.trim()) return 'Enter the credit note number';
    if (r.mode === 'EXCHANGE' && (!r.brand.trim() || !r.model.trim())) return 'Enter the brand and model of the old phone';
    if (r.mode === 'EXCHANGE' && !isValidImei(r.imei1)) return 'Enter a valid IMEI of the old phone';
    if (r.mode === 'EXCHANGE' && r.imei2 && !isValidImei(r.imei2)) return 'The second IMEI of the old phone is not valid';
  }
  return undefined;
}

const REFERENCE: Partial<Record<SalesPayMode, string>> = { UPI: 'UPI ref. (optional)', CARD: 'Card ref. (optional)', EMI: 'Finance company, loan no. *', CREDIT_NOTE: 'Credit note no. *' };

/** Money received on a bill, split over any modes: cash, UPI, card, finance, an old phone, or credit from a return. */
export function ReceiptEditor({ rows, onChange, due, credits = [] }: { rows: ReceiptRow[]; onChange: (rows: ReceiptRow[]) => void; due: number; credits?: Credit[] }) {
  const options = useSalesOptions();
  const off = useSalesSettings().data?.payModesOff ?? [];
  const set = (i: number, patch: Partial<ReceiptRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const left = roundMoney(due - receiptTotal(rows));
  const unused = credits.filter((c) => !rows.some((r) => r.mode === 'CREDIT_NOTE' && r.reference === c.returnNumber));
  const useCredit = (c: Credit) => {
    // Credit comes off what the first payment would have covered.
    const amount = Math.min(c.left, due);
    const others = rows.map((r, i) => (i === 0 && rows.length === 1 ? { ...r, amount: String(Math.max(0, roundMoney(due - amount))) } : r));
    onChange([...others, { ...receiptRow('CREDIT_NOTE', String(amount)), reference: c.returnNumber }]);
  };

  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={i} className={r.mode === 'EXCHANGE' ? 'space-y-2 rounded-md border border-slate-200 p-2' : ''}>
          <div className="flex flex-wrap items-center gap-2">
            <select value={r.mode} onChange={(e) => set(i, { mode: e.target.value as SalesPayMode, reference: '' })} aria-label="Payment mode" className={`${inputClass} w-36!`}>
              {SALES_PAY_MODES.filter((m) => m === r.mode || !off.some((x) => x === m)).map((m) => <option key={m} value={m}>{SALES_PAY_MODE_LABELS[m]}</option>)}
            </select>
            <input value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} inputMode="decimal" placeholder="₹ Amount" aria-label="Amount received" className={`${inputClass} w-28!`} />
            {r.mode === 'EMI' && <div className="w-56"><SuggestInput value={r.reference} onChange={(reference) => set(i, { reference: reference.slice(0, 60) })} options={options('FINANCE')} placeholder={REFERENCE.EMI} aria-label="Reference" /></div>}
            {r.mode !== 'EMI' && REFERENCE[r.mode] && <input value={r.reference} onChange={(e) => set(i, { reference: e.target.value })} maxLength={60} placeholder={REFERENCE[r.mode]} aria-label="Reference" className={`${inputClass} w-44!`} />}
            {rows.length > 1 && (
              <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label="Remove this payment" title="Remove" className="grid size-8 place-items-center rounded-full text-slate-400 transition hover:bg-red-50 hover:text-red-600 active:scale-90">
                <X className="size-4" />
              </button>
            )}
          </div>
          {r.mode === 'EXCHANGE' && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label="Old phone brand" required><SuggestInput value={r.brand} onChange={(brand) => set(i, { brand: brand.slice(0, 60) })} options={options('BRAND')} placeholder="e.g. Vivo" /></Field>
              <Field label="Model" required><SuggestInput value={r.model} onChange={(model) => set(i, { model: model.slice(0, 80) })} options={options('MODEL', r.brand)} placeholder="e.g. Y15" /></Field>
              <Field label="IMEI" required><ImeiInput value={r.imei1} onChange={(e) => set(i, { imei1: e.target.value })} invalid={!!r.imei1 && !isValidImei(r.imei1)} /></Field>
              <Field label="Second IMEI"><ImeiInput value={r.imei2} onChange={(e) => set(i, { imei2: e.target.value })} invalid={!!r.imei2 && !isValidImei(r.imei2)} /></Field>
              <p className="text-xs text-slate-500 sm:col-span-2">The old phone goes into second-hand stock of this branch at this value.</p>
            </div>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        {rows.length < 8 && (
          <button type="button" onClick={() => onChange([...rows, receiptRow(rows.some((r) => r.mode === 'UPI') || off.includes('UPI') ? 'CASH' : 'UPI', left > 0 ? String(left) : '')])} className="inline-flex items-center gap-1 font-medium text-brand-600 hover:underline">
            <Plus className="size-3.5" /> Split payment
          </button>
        )}
        {unused.map((c) => (
          <button key={c.returnNumber} type="button" onClick={() => useCredit(c)} className="font-medium text-emerald-700 hover:underline">
            Use credit {formatCurrency(c.left)} ({c.returnNumber})
          </button>
        ))}
      </div>
    </div>
  );
}
