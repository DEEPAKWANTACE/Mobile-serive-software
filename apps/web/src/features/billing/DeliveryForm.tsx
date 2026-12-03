import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { isValidImei, PAYMENT_MODE_LABELS, PAYMENT_MODES, roundMoney, type BillPreviewDto, type JobDto, type PaymentMode } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Field, inputClass } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { api, ApiError } from '@/lib/api-client';
import { formatCurrency } from '@/lib/format';
import { showDeliveredPrintToast } from './DeliveredPrintToast';
import { ImeiInput } from '@/features/jobs/ImeiInput';

// Mode starts unselected: the counter must pick Cash, UPI or Card for every delivery.
type PayRow = { mode: PaymentMode | ''; amount: string; reference: string };

/** Counter hands the phone back: bill (from approved estimate), discount, payments / refund, accessories, collector. */
export function DeliveryForm({ job, onDone }: { job: JobDto; onDone: () => void }) {
  const preview = useQuery({ queryKey: ['jobs', job.id, 'bill'], queryFn: () => api.get<BillPreviewDto>(`/jobs/${job.id}/bill-preview`) });
  if (preview.isLoading) return <p className="text-sm text-slate-500">Loading bill…</p>;
  if (!preview.data) return <p className="text-sm text-red-600">{preview.error?.message ?? 'Could not load the bill'}</p>;
  return <LoanerGate job={job} bill={preview.data} onDone={onDone} />;
}

/** Before anything else, a loaner phone still with the customer must be confirmed as received back. */
function LoanerGate({ job, bill, onDone }: { job: JobDto; bill: BillPreviewDto; onDone: () => void }) {
  const [answer, setAnswer] = useState<'ASK' | 'RECEIVED' | 'NOT_RECEIVED'>(bill.loanerPending ? 'ASK' : 'RECEIVED');
  if (answer === 'RECEIVED') return <DeliveryFormInner job={job} bill={bill} onDone={onDone} />;
  return (
    <>
      <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
        Loaner phone <b>{bill.loanerPending}</b> is with the customer.
      </p>
      <Modal open onClose={onDone} title="Loaner phone" size="sm">
        {answer === 'ASK' ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              Has the loaner phone <b>{bill.loanerPending}</b> been received back from the customer?
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setAnswer('NOT_RECEIVED')}>No, not returned</Button>
              <Button type="button" onClick={() => setAnswer('RECEIVED')}>Yes, received back</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
              Delivery is not allowed. Collect the loaner phone first — the job stays open until it is returned.
            </p>
            <div className="flex justify-end">
              <Button type="button" onClick={onDone}>Close</Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

function DeliveryFormInner({ job, bill, onDone }: { job: JobDto; bill: BillPreviewDto; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [discount, setDiscount] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [deliveredTo, setDeliveredTo] = useState(job.customer.name);
  const [accessoriesReturned, setAccessoriesReturned] = useState(false);
  const [note, setNote] = useState('');
  const [imeiChoice, setImeiChoice] = useState<'IMEI' | 'NA'>(job.imei === 'N/A' && bill.allowImeiNa ? 'NA' : 'IMEI');
  const [warrantyPeriod, setWarrantyPeriod] = useState(bill.warrantyPeriod ?? '');
  const [warrantyTerms, setWarrantyTerms] = useState(bill.warrantyTerms ?? '');
  const [imei, setImei] = useState(job.imei && job.imei !== 'N/A' ? job.imei : '');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});

  // RWR: no invoice and no charge — only an advance, if any, is refunded.
  const isRwr = bill.kind === 'RWR';
  const total = roundMoney(bill.subtotal - (isRwr ? 0 : Number(discount) || 0));
  const due = roundMoney(total - bill.paid);

  const [payments, setPayments] = useState<PayRow[]>(() => [{ mode: '', amount: due > 0 ? String(due) : '', reference: '' }]);
  const [refundMode, setRefundMode] = useState<PaymentMode | ''>('');
  // Nothing to collect or refund (e.g. fully paid in advance): the mode is still selected.
  const [settleMode, setSettleMode] = useState<PaymentMode | ''>('');
  const [touched, setTouched] = useState(false);
  // Until the user edits it, a single payment row follows the balance (e.g. after a discount is typed).
  useEffect(() => {
    if (!touched) setPayments((rows) => (rows.length === 1 ? [{ ...rows[0]!, amount: due > 0 ? String(due) : '' }] : rows));
  }, [due, touched]);
  const collected = roundMoney(payments.reduce((s, p) => s + (Number(p.amount) || 0), 0));
  // Required: a valid IMEI (or N/A when the branch allows it). Optional (e.g. RWR): blank is fine, but not a wrong number.
  const missingImei = bill.imeiAsked && imeiChoice === 'IMEI' && (bill.imeiRequired ? !isValidImei(imei.trim()) : imei.trim() !== '' && !isValidImei(imei.trim()));
  const missingSerialNumber = bill.serialNumberRequired && !job.serialNumber;
  const missingIdentification = missingImei || missingSerialNumber;
  const collecting = due > 0 && !isRwr;
  const paymentMode: PaymentMode | '' = collecting ? (payments.find((p) => Number(p.amount) > 0)?.mode ?? '') : due < 0 ? refundMode : settleMode;
  const missingPaymentMode = !paymentMode || (collecting && payments.some((p) => Number(p.amount) > 0 && !p.mode));

  const deliver = useMutation({
    mutationFn: () =>
      api.post<{ invoiceNumber: string | null }>(`/jobs/${job.id}/deliver`, {
        discount: isRwr ? 0 : Number(discount) || 0,
        discountReason: isRwr ? null : discountReason || null,
        payments: due > 0 ? payments.filter((p) => Number(p.amount) > 0).map((p) => ({ ...p, reference: p.reference || null })) : [],
        refund: due < 0 ? { mode: refundMode, amount: -due } : null,
        paymentMode,
        deliveredTo,
        accessoriesReturned,
        // The form is only reachable after confirming a pending loaner phone was received back.
        loanerReturned: !!bill.loanerPending,
        note: note || null,
        ...(bill.imeiAsked && (imeiChoice === 'NA' ? { imei: 'N/A' } : imei.trim() ? { imei: imei.trim() } : {})),
        ...(bill.kind === 'REPAIR' && { warrantyPeriod: warrantyPeriod.trim() || null, warrantyTerms: warrantyTerms.trim() || null }),
      }),
    onSuccess: (r) => {
      if (r.invoiceNumber) showDeliveredPrintToast(job.id, job.jobNumber, r.invoiceNumber);
      else toast.success('Phone delivered to the customer (no invoice for RWR)');
      // The bill preview no longer applies to a delivered job; drop it instead of refetching it.
      queryClient.removeQueries({ queryKey: ['jobs', job.id, 'bill'] });
      void queryClient.invalidateQueries({ predicate: (q) => !(q.queryKey[0] === 'jobs' && q.queryKey[2] === 'bill') });
      onDone();
    },
    onError: (err) => {
      const d = err instanceof ApiError ? (err.details as Record<string, string[]> | undefined) : undefined;
      if (d) setErrors(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v?.[0]])));
      else toast.error(err.message);
    },
  });

  const setPay = (i: number, patch: Partial<PayRow>) => {
    if ('amount' in patch) setTouched(true);
    setPayments((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setErrors({});
        deliver.mutate();
      }}
      className="space-y-5"
    >
      {bill.loanerPending && (
        <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Loaner phone {bill.loanerPending} received back — it is recorded when you deliver.</p>
      )}

      {missingSerialNumber && (
        <div className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          Serial number is missing. Add it on the job before delivering a repaired accessory.
        </div>
      )}

      {bill.imeiAsked && (
        <fieldset className="rounded-md border border-slate-200 p-3">
          <legend className="px-1 text-sm font-medium text-slate-700">
            IMEI {bill.imeiRequired ? <span className="text-red-600">*</span> : <span className="font-normal text-slate-400">(optional)</span>}
          </legend>
          {bill.allowImeiNa && (
            <div className="mb-3 flex flex-wrap gap-5 text-sm">
              <label className="flex items-center gap-2">
                <input type="radio" name="imeiChoice" checked={imeiChoice === 'IMEI'} onChange={() => setImeiChoice('IMEI')} className="accent-brand-600" />
                Enter IMEI
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="imeiChoice" checked={imeiChoice === 'NA'} onChange={() => setImeiChoice('NA')} className="accent-brand-600" />
                N/A (not available)
              </label>
            </div>
          )}
          {imeiChoice === 'IMEI' && <ImeiInput value={imei} onChange={(e) => setImei(e.target.value)} invalid={missingImei} />}
          {missingImei && (
            <p className="mt-1 text-xs text-red-600">
              {bill.allowImeiNa && bill.imeiRequired ? 'Enter a valid 15-digit IMEI or select N/A.' : 'Enter a valid 15-digit IMEI.'}
            </p>
          )}
          {errors.imei && <p className="mt-1 text-xs text-red-600">{errors.imei}</p>}
        </fieldset>
      )}

      {/* Bill (never for RWR — no invoice) */}
      {isRwr ? (
        <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          Returned without repair — no invoice and no charge.
          {due < 0 && <span className="mt-1 block font-semibold text-orange-700">Refund advance to customer: {formatCurrency(-due)}</span>}
        </div>
      ) : (
      <div className="rounded-md border border-slate-200">
        <ul className="divide-y divide-slate-100 text-sm">
          {bill.lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-3 px-3 py-1.5">
                <span>
                  {l.partCode && <span className="mr-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold">{l.partCode}</span>}
                  {l.description}
                  {l.warranty && <span className="ml-1.5 rounded bg-emerald-50 px-1.5 text-xs text-emerald-700">Warranty: {l.warranty}</span>}
                </span>
                <span className="shrink-0">{formatCurrency(l.amount)}</span>
              </li>
            ))}
          <li className="flex items-center justify-between gap-3 px-3 py-2">
            <span>Discount</span>
            <span className="flex items-center gap-2">
              <input value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} placeholder="Reason" className={`${inputClass} w-44! py-1!`} />
              <input value={discount} onChange={(e) => setDiscount(e.target.value)} inputMode="decimal" placeholder="₹ 0" className={`${inputClass} w-28! py-1!`} />
            </span>
          </li>
          <li className="flex justify-between bg-slate-50 px-3 py-2 font-semibold">
            <span>Total</span>
            <span>{formatCurrency(total)}</span>
          </li>
          <li className="flex justify-between px-3 py-1.5 text-slate-600">
            <span>Already paid (advance)</span>
            <span>− {formatCurrency(bill.paid)}</span>
          </li>
          <li className={`flex justify-between px-3 py-2 text-base font-semibold ${due < 0 ? 'text-orange-700' : ''}`}>
            <span>{due < 0 ? 'Refund to customer' : 'Balance to collect'}</span>
            <span>{formatCurrency(Math.abs(due))}</span>
          </li>
        </ul>
        {(errors.discount || errors.discountReason) && <p className="px-3 pb-2 text-xs text-red-600">{errors.discount ?? errors.discountReason}</p>}
      </div>
      )}

      {/* Payment / refund */}
      {due > 0 && !isRwr && (
        <div>
          <div className="mb-2 flex items-center justify-between text-sm font-medium text-slate-700">
            <span>Payment received</span>
            <span className={collected === due ? 'text-emerald-700' : 'text-orange-700'}>
              {formatCurrency(collected)} of {formatCurrency(due)}
            </span>
          </div>
          <div className="space-y-2">
            {payments.map((p, i) => (
              <div key={i} className="flex flex-wrap gap-2">
                <select value={p.mode} onChange={(e) => setPay(i, { mode: e.target.value as PaymentMode })} aria-label="Payment mode" className={`${inputClass} w-32!`}>
                  <option value="" disabled>Select mode</option>
                  {PAYMENT_MODES.map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_MODE_LABELS[m]}
                    </option>
                  ))}
                </select>
                <input value={p.amount} onChange={(e) => setPay(i, { amount: e.target.value })} inputMode="decimal" placeholder="₹ Amount" aria-label="Amount" className={`${inputClass} w-32!`} />
                {p.mode && p.mode !== 'CASH' && (
                  <input value={p.reference} onChange={(e) => setPay(i, { reference: e.target.value })} placeholder="Txn ref." aria-label="Reference" className={`${inputClass} w-40!`} />
                )}
                {payments.length > 1 && (
                  <button type="button" onClick={() => setPayments((rows) => rows.filter((_, j) => j !== i))} aria-label="Remove payment" className="px-2 text-slate-400 hover:text-red-600">
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
          {payments.length < 3 && (
            <Button
              variant="link"
              className="mt-2"
              onClick={() => {
                setTouched(true);
                setPayments((rows) => [...rows, { mode: '', amount: collected < due ? String(roundMoney(due - collected)) : '', reference: '' }]);
              }}
            >
              + Split payment
            </Button>
          )}
          {errors.payments && <p className="mt-1 text-xs text-red-600">{errors.payments}</p>}
        </div>
      )}
      {due < 0 && (
        <Field label={`Refund ${formatCurrency(-due)} by`} error={errors.refund}>
          <select value={refundMode} onChange={(e) => setRefundMode(e.target.value as PaymentMode)} className={`${inputClass} w-40!`}>
            <option value="" disabled>Select mode</option>
            {PAYMENT_MODES.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_MODE_LABELS[m]}
              </option>
            ))}
          </select>
        </Field>
      )}

      {!collecting && due >= 0 && (
        <Field label="Payment mode" required error={errors.paymentMode}>
          <select value={settleMode} onChange={(e) => setSettleMode(e.target.value as PaymentMode)} className={`${inputClass} w-40!`}>
            <option value="" disabled>Select mode</option>
            {PAYMENT_MODES.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_MODE_LABELS[m]}
              </option>
            ))}
          </select>
        </Field>
      )}
      {collecting && errors.paymentMode && <p className="text-xs text-red-600">{errors.paymentMode}</p>}

      {bill.kind === 'REPAIR' && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="Repair warranty" hint="Printed on the invoice">
            <input value={warrantyPeriod} onChange={(e) => setWarrantyPeriod(e.target.value)} maxLength={60} className={inputClass} placeholder="e.g. 30 days" />
          </Field>
          <Field label="Warranty terms" className="sm:col-span-2">
            <input value={warrantyTerms} onChange={(e) => setWarrantyTerms(e.target.value)} maxLength={1000} className={inputClass} placeholder="e.g. On repaired part only, not on physical / water damage" />
          </Field>
        </div>
      )}

      {/* Hand-over */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Collected by" required error={errors.deliveredTo} hint="Customer, or the person collecting for them">
          <input value={deliveredTo} onChange={(e) => setDeliveredTo(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Note">
          <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} placeholder="e.g. Checked working in front of customer" />
        </Field>
      </div>
      {bill.accessories.length > 0 && (
        <label className="flex items-start gap-2 rounded-md bg-slate-50 p-3 text-sm">
          <input type="checkbox" checked={accessoriesReturned} onChange={(e) => setAccessoriesReturned(e.target.checked)} className="mt-0.5 size-4 accent-brand-600" />
          <span>
            Accessories returned: <span className="font-medium">{bill.accessories.join(', ')}</span>
            {errors.accessoriesReturned && <span className="block text-xs text-red-600">{errors.accessoriesReturned}</span>}
          </span>
        </label>
      )}
      {missingPaymentMode && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">Select the payment mode (Cash, UPI or Card) to deliver.</p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={deliver.isPending} disabled={missingIdentification || missingPaymentMode}>
          {isRwr ? 'Deliver to customer' : 'Deliver & create invoice'}
        </Button>
      </div>
    </form>
  );
}
