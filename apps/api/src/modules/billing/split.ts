import { roundMoney, type PaymentMode, type PaymentSplit } from '@msm/shared';
import { HttpError } from '../../lib/http-error.ts';

export type PaymentRow = { mode: PaymentMode; amount: number; reference: string | null };

/** The payments that make up one amount: the split when there is one (it must add up), else all by the single mode. */
export function splitRows(data: { mode: PaymentMode; reference?: string | null; split?: PaymentSplit }, amount: number, field: string): PaymentRow[] {
  if (!data.split?.length) return [{ mode: data.mode, amount, reference: data.reference ?? null }];
  const total = roundMoney(data.split.reduce((s, p) => s + p.amount, 0));
  if (total !== roundMoney(amount)) {
    throw HttpError.badRequest('Invalid request', { [field]: [`The split adds up to ₹${total.toFixed(2)}, not ₹${amount.toFixed(2)}`] });
  }
  return data.split.map((p) => ({ mode: p.mode, amount: p.amount, reference: p.reference ?? null }));
}
