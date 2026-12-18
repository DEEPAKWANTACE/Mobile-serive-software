import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Ban, Download, IndianRupee, Printer, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { roundMoney, SALES_PAY_MODE_LABELS, salesReturnShare, type SalesInvoiceDto, type SalesRefundSplit } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { Modal } from '@/components/ui/Modal';
import { SuggestInput } from '@/components/ui/SuggestInput';
import { singleMode, splitIsComplete, SplitPayment, splitToPayments } from '@/components/ui/SplitPayment';
import { api } from '@/lib/api-client';
import { formatCurrency, formatDateTime } from '@/lib/format';
import { useSalesOptions } from './access';
import { Badge, FieldError, ReasonForm, refundModes, Switch, useSales, useSalesSave } from './common';
import { InvoiceSheet, SHEET_WIDTH } from './InvoiceSheet';
import { ReceiptEditor, receiptProblem, receiptRow, receiptsToBody } from './ReceiptEditor';

type Dialog = 'collect' | 'return' | 'cancel' | null;

export function SalesInvoicePage() {
  const { id = '' } = useParams();
  const { data: inv, isLoading, error } = useSales<SalesInvoiceDto>(`invoices/${id}`);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState<'print' | 'pdf' | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  if (isLoading) return <p className="p-10 text-center text-slate-500">Loading…</p>;
  if (error || !inv) return <p className="p-10 text-center text-slate-600">{error?.message ?? 'Invoice not found'}</p>;
  const close = () => setDialog(null);

  /** The sheet on one A4 page. */
  const buildPdf = async () => {
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas-pro'), import('jspdf')]);
    await document.fonts.ready;
    const canvas = await html2canvas(sheet.current!, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
    const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
    // The sheet has its own margins.
    const ratio = Math.min(pdf.internal.pageSize.getWidth() / canvas.width, pdf.internal.pageSize.getHeight() / canvas.height);
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', (pdf.internal.pageSize.getWidth() - canvas.width * ratio) / 2, 0, canvas.width * ratio, canvas.height * ratio);
    return pdf;
  };
  const output = async (kind: 'print' | 'pdf') => {
    setBusy(kind);
    try {
      const pdf = await buildPdf();
      const name = `${inv.invoiceNumber.replaceAll('/', '-')}.pdf`;
      // Phones cannot print a PDF from a page: they open the downloaded file and print from there.
      if (kind === 'pdf' || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
        pdf.save(name);
        toast.success('Invoice PDF downloaded');
        return;
      }
      pdf.autoPrint();
      frame.current?.remove();
      const f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
      f.src = URL.createObjectURL(pdf.output('blob'));
      f.onload = () => {
        try { (f.contentWindow?.focus(), f.contentWindow?.print()); } catch { pdf.save(name); }
      };
      document.body.appendChild(f);
      frame.current = f;
    } catch {
      toast.error('Could not create the invoice PDF');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/sales/invoices" className="text-sm text-slate-500 hover:underline">← Sales invoices</Link>
          <h1 className="text-lg font-semibold">{inv.invoiceNumber}</h1>
          {inv.status === 'CANCELLED' ? <Badge tone="red">Cancelled</Badge> : inv.due > 0 ? <Badge tone="amber">Due {formatCurrency(inv.due)}</Badge> : <Badge tone="green">Paid</Badge>}
          {inv.returns.length > 0 && <Badge tone="blue">Goods returned</Badge>}
        </div>
        <div className="flex flex-wrap gap-2">
          {inv.can.collect && <Button onClick={() => setDialog('collect')}><IndianRupee className="size-4" /> Receive balance</Button>}
          <Button variant={inv.can.collect ? 'secondary' : 'primary'} loading={busy === 'print'} disabled={!!busy} onClick={() => void output('print')}><Printer className="size-4" /> Print</Button>
          <Button variant="secondary" loading={busy === 'pdf'} disabled={!!busy} onClick={() => void output('pdf')}><Download className="size-4" /> Download PDF</Button>
          {inv.can.return && <Button variant="secondary" onClick={() => setDialog('return')}><RotateCcw className="size-4" /> Return / exchange</Button>}
          {inv.can.cancel && <Button variant="danger" onClick={() => setDialog('cancel')}><Ban className="size-4" /> Cancel invoice</Button>}
        </div>
      </div>
      {inv.cancelled && <p className="mb-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">Cancelled by {inv.cancelled.by} on {formatDateTime(inv.cancelled.at)}: {inv.cancelled.reason}</p>}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="overflow-x-auto rounded-lg ring-1 ring-slate-200">
          <div ref={sheet} style={{ width: SHEET_WIDTH }}><InvoiceSheet inv={inv} /></div>
        </div>
        <div className="space-y-4">
          <Card title="Payments">
            {!inv.payments.length ? <p className="text-sm text-slate-500">No payment yet.</p> : (
              <ul className="-my-2 divide-y divide-slate-100 text-sm">
                {inv.payments.map((p) => (
                  <li key={p.id} className="py-2">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium">{p.kind === 'REFUND' && 'Refund · '}{SALES_PAY_MODE_LABELS[p.mode]}</span>
                      <span className={p.kind === 'REFUND' ? 'text-orange-700' : ''}>{p.kind === 'REFUND' ? '− ' : ''}{formatCurrency(p.amount)}</span>
                    </div>
                    <div className="text-xs text-slate-500">{formatDateTime(p.at)} · {p.by}{p.reference && ` · ${p.reference}`}{p.exchange && ` · ${p.exchange.name}, IMEI ${p.exchange.imei1}`}</div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {inv.returns.length > 0 && (
            <Card title="Returns">
              <ul className="-my-2 divide-y divide-slate-100 text-sm">
                {inv.returns.map((r) => (
                  <li key={r.id} className="py-2">
                    <div className="flex justify-between gap-2"><span className="font-medium">{r.returnNumber}</span><span>{formatCurrency(r.total)}</span></div>
                    <div className="text-xs text-slate-500">
                      {r.items} · {r.reason}
                      <br />
                      {[r.adjustedToDue > 0 && `${formatCurrency(r.adjustedToDue)} off the balance`, r.refunded > 0 && `${formatCurrency(r.refunded)} refunded`, r.credit > 0 && `${formatCurrency(r.credit)} credit (${formatCurrency(roundMoney(r.credit - r.creditUsed))} left)`].filter(Boolean).join(', ')}
                      <br />
                      {formatDateTime(r.at)} · {r.by}
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <p className="px-1 text-xs text-slate-500">Billed by {inv.createdBy} · {inv.branch.name}</p>
        </div>
      </div>

      <Modal open={dialog === 'collect'} onClose={close} title="Receive balance">{dialog === 'collect' && <CollectForm inv={inv} onClose={close} />}</Modal>
      <Modal open={dialog === 'return'} onClose={close} title={`Return / exchange: ${inv.invoiceNumber}`} size="lg">{dialog === 'return' && <ReturnForm inv={inv} onClose={close} />}</Modal>
      <Modal open={dialog === 'cancel'} onClose={close} title={`Cancel invoice ${inv.invoiceNumber}?`}>{dialog === 'cancel' && <CancelForm inv={inv} onClose={close} />}</Modal>
    </div>
  );
}

// ─── Dialogs ────────────────────────────────────────────────────────────────

function CollectForm({ inv, onClose }: { inv: SalesInvoiceDto; onClose: () => void }) {
  const [rows, setRows] = useState([receiptRow('CASH', String(inv.due))]);
  const { save, saving, errors } = useSalesSave(() => api.post(`/sales/invoices/${inv.id}/payments`, { payments: receiptsToBody(rows) }), { success: 'Payment received', onDone: onClose, fields: ['payments'] });
  const problem = receiptProblem(rows, inv.due) ?? (receiptsToBody(rows).length ? undefined : 'Enter the amount');
  return (
    <form onSubmit={(e) => (e.preventDefault(), problem ? toast.error(problem) : save())} className="space-y-4">
      <p className="text-sm text-slate-600">Balance due: <b>{formatCurrency(inv.due)}</b>. A part of it can be taken now.</p>
      <ReceiptEditor rows={rows} onChange={setRows} due={inv.due} />
      <FieldError>{errors.payments}</FieldError>
      <FormActions onCancel={onClose} loading={saving} submitLabel="Receive" />
    </form>
  );
}

function CancelForm({ inv, onClose }: { inv: SalesInvoiceDto; onClose: () => void }) {
  const { money: back, phones } = inv.cancelRefund;
  const options = useSalesOptions();
  const [rows, setRows] = useState(() => singleMode<SalesRefundSplit[number]['mode']>('CASH'));
  const { save, saving, errors } = useSalesSave((reason: string) => api.post(`/sales/invoices/${inv.id}/cancel`, { reason, refunds: back > 0 ? splitToPayments(rows, back) : [] }), { success: 'Invoice cancelled', onDone: onClose, fields: ['reason', 'refunds'] });
  return (
    <ReasonForm
      text="The goods go back into stock and the invoice number stays on record as cancelled. This cannot be undone."
      confirmLabel="Cancel invoice"
      reasons={options('CANCEL_REASON')}
      saving={saving}
      error={errors.reason}
      onConfirm={save}
      onClose={onClose}
      disabled={back > 0 && !splitIsComplete(rows, back)}
    >
      {phones.length > 0 && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">Give the old phone back to the customer: {phones.join(', ')}</p>}
      {back > 0 && <SplitPayment rows={rows} onChange={setRows} total={back} modes={refundModes} label={`Refund ${formatCurrency(back)} by`} error={errors.refunds} />}
    </ReasonForm>
  );
}

function ReturnForm({ inv, onClose }: { inv: SalesInvoiceDto; onClose: () => void }) {
  const open = inv.lines.filter((l) => l.returnedQty < l.quantity);
  const [picked, setPicked] = useState<Record<string, { quantity: string; restock: boolean }>>({});
  const [reason, setReason] = useState('');
  const [asCredit, setAsCredit] = useState(false);
  const options = useSalesOptions();
  const [rows, setRows] = useState(() => singleMode<SalesRefundSplit[number]['mode']>('CASH'));
  const chosen = open.filter((l) => picked[l.id]).map((l) => ({ line: l, quantity: Math.min(Number(picked[l.id]!.quantity) || 0, l.quantity - l.returnedQty), restock: picked[l.id]!.restock }));
  const total = roundMoney(chosen.reduce((s, c) => s + salesReturnShare({ quantity: c.line.quantity, gst: c.line.gstAmount, amount: c.line.amount }, c.line.returnedQty, c.quantity).amount, 0));
  const offDue = Math.min(inv.due, total);
  const back = roundMoney(total - offDue);
  const { save, saving, errors } = useSalesSave(
    () =>
      api.post<{ returnNumber: string; credit: number }>(`/sales/invoices/${inv.id}/returns`, {
        reason, asCredit: asCredit && back > 0, refunds: asCredit || back === 0 ? [] : splitToPayments(rows, back),
        lines: chosen.map((c) => ({ lineId: c.line.id, quantity: c.quantity, restock: c.restock })),
      }),
    { success: (r) => (r.credit ? `${r.returnNumber}: ${formatCurrency(r.credit)} credit saved for the next bill` : `Return ${r.returnNumber} saved`), onDone: onClose, fields: ['reason', 'refunds'] },
  );
  const ready = chosen.length > 0 && chosen.every((c) => c.quantity > 0) && reason.trim().length >= 3 && (asCredit || back === 0 || splitIsComplete(rows, back));
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
        {open.map((l) => {
          const p = picked[l.id];
          const left = l.quantity - l.returnedQty;
          return (
            <li key={l.id} className="p-3">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={!!p}
                  onChange={() => setPicked(({ [l.id]: was, ...rest }) => (was ? rest : { ...rest, [l.id]: { quantity: String(left), restock: true } }))}
                  className="mt-0.5 size-4 accent-brand-600"
                />
                <span className="min-w-0 flex-1"><span className="font-medium">{l.name}</span><span className="block text-xs text-slate-500">{l.imei1 ? `IMEI ${l.imei1}` : `${left} can be returned`}</span></span>
                <span>{formatCurrency(l.amount)}</span>
              </label>
              {p && (
                <div className="mt-2 flex flex-wrap items-center gap-4 pl-7">
                  {left > 1 && <label className="flex items-center gap-2">Quantity <input type="number" min={1} max={left} value={p.quantity} onChange={(e) => setPicked({ ...picked, [l.id]: { ...p, quantity: e.target.value } })} className={`${inputClass} w-20! py-1!`} /></label>}
                  <label className="flex items-center gap-2"><input type="checkbox" checked={!p.restock} onChange={(e) => setPicked({ ...picked, [l.id]: { ...p, restock: !e.target.checked } })} className="size-4 accent-brand-600" /> Damaged, do not put back in stock</label>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-slate-700">Reason <span className="text-red-500">*</span></span>
        <SuggestInput value={reason} onChange={setReason} options={options('RETURN_REASON')} placeholder="Choose or type" />
        <FieldError>{errors.reason}</FieldError>
      </label>
      {total > 0 && (
        <div className="space-y-3 rounded-md bg-slate-50 p-3 text-sm">
          <div className="flex justify-between"><span>Value of returned goods</span><b>{formatCurrency(total)}</b></div>
          {offDue > 0 && <div className="flex justify-between"><span>Taken off the balance due</span><span>{formatCurrency(offDue)}</span></div>}
          {back > 0 && (
            <>
              <Switch checked={asCredit} onChange={setAsCredit} label="Exchange: keep as credit for the next bill" hint={`${formatCurrency(back)} shows up when you bill mobile ${inv.customer.phone} again`} />
              {!asCredit && <SplitPayment rows={rows} onChange={setRows} total={back} modes={refundModes} label={`Refund ${formatCurrency(back)} by`} error={errors.refunds} />}
            </>
          )}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Back</Button>
        <Button type="submit" loading={saving} disabled={!ready}>Save return</Button>
      </div>
    </form>
  );
}
