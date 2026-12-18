import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Ban, Download, IndianRupee, Printer, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { GST_STATES, roundMoney, SALES_CATEGORY_LABELS, SALES_PAY_MODE_LABELS, salesReturnShare, type SalesInvoiceDto, type SalesRefundSplit } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { Modal } from '@/components/ui/Modal';
import { singleMode, splitIsComplete, SplitPayment, splitToPayments } from '@/components/ui/SplitPayment';
import { AuthImage } from '@/features/jobs/AuthImage';
import { useShopSettings } from '@/features/settings/useShopSettings';
import { api } from '@/lib/api-client';
import { amountInWords, formatCurrency, formatDateTime } from '@/lib/format';
import { Badge, FieldError, ReasonForm, refundModes, Switch, useSales, useSalesSave } from './common';
import { ReceiptEditor, receiptProblem, receiptRow, receiptsToBody } from './ReceiptEditor';

const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
    const margin = 8;
    const ratio = Math.min((pdf.internal.pageSize.getWidth() - margin * 2) / canvas.width, (pdf.internal.pageSize.getHeight() - margin * 2) / canvas.height);
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', (pdf.internal.pageSize.getWidth() - canvas.width * ratio) / 2, margin, canvas.width * ratio, canvas.height * ratio);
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
          <div ref={sheet} style={{ width: 760, backgroundColor: '#fff', color: '#000' }}><InvoiceSheet inv={inv} /></div>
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

// ─── Printed sheet ──────────────────────────────────────────────────────────

const B = '1px solid #000';
const cell = { borderRight: B, padding: '4px 6px', verticalAlign: 'top' } as const;

function InvoiceSheet({ inv }: { inv: SalesInvoiceDto }) {
  const { data: logo } = useShopSettings();
  const { shop } = inv;
  const half = roundMoney(inv.gstAmount / 2);
  const rates = [...new Set(inv.lines.map((l) => l.gstRate))].sort((a, b) => a - b);
  const row = (label: string, value: string, bold = false) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: bold ? 700 : 400 }}><span>{label}</span><span>{value}</span></div>
  );
  const heads = ['#', 'Product', ...(inv.isGst ? ['HSN'] : []), 'Qty', 'Rate', 'Disc.', ...(inv.isGst ? ['Taxable', 'GST'] : []), 'Amount'];
  return (
    <div style={{ padding: 20, fontFamily: 'Arial, Helvetica, sans-serif', fontSize: 12, lineHeight: 1.4, position: 'relative' }}>
      {inv.status === 'CANCELLED' && (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 80, fontWeight: 700, color: 'rgba(200,0,0,0.18)', transform: 'rotate(-25deg)' }}>CANCELLED</div>
      )}
      <div style={{ border: B }}>
        <div style={{ borderBottom: B, textAlign: 'center', fontWeight: 700, fontSize: 15, padding: 4 }}>{inv.isGst ? 'TAX INVOICE' : 'INVOICE'}</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', borderBottom: B }}>
          <div style={{ padding: 8, borderRight: B, display: 'flex', gap: 8 }}>
            {logo?.hasLogo && <AuthImage src={`/settings/shop/logo?v=${logo.logoVersion}`} alt="" className="h-14 w-auto max-w-20 object-contain" />}
            <div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{shop.name}</div>
              {shop.address && <div>{shop.address}</div>}
              {shop.phone && <div>Phone: {shop.phone}</div>}
              {shop.email && <div>Email: {shop.email}</div>}
              {inv.isGst && shop.gstin && <div style={{ fontWeight: 700 }}>GSTIN: {shop.gstin}</div>}
              {inv.isGst && shop.stateCode && <div>State: {GST_STATES[shop.stateCode]} ({shop.stateCode})</div>}
            </div>
          </div>
          <div style={{ padding: 8 }}>
            {row('Invoice no.', inv.invoiceNumber, true)}
            {row('Date', formatDateTime(inv.createdAt))}
            <div style={{ marginTop: 6, fontWeight: 700 }}>Bill to</div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>{inv.customer.name}</div>
            <div>Mobile: {inv.customer.phone}</div>
            {inv.customer.address && <div>{inv.customer.address}</div>}
            {inv.customer.gstin && <div style={{ fontWeight: 700 }}>GSTIN: {inv.customer.gstin}</div>}
            {inv.isGst && inv.placeOfSupply && <div>Place of supply: {GST_STATES[inv.placeOfSupply]} ({inv.placeOfSupply})</div>}
          </div>
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ borderBottom: B, backgroundColor: '#eee' }}>
              {heads.map((h, i) => <th key={h} style={{ ...cell, textAlign: i < 2 ? 'left' : 'right', ...(i === heads.length - 1 && { borderRight: 0 }) }}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {inv.lines.map((l, i) => (
              <tr key={l.id} style={{ borderBottom: '1px solid #bbb' }}>
                <td style={cell}>{i + 1}</td>
                <td style={cell}>
                  <div style={{ fontWeight: 700 }}>{l.name}{l.condition === 'USED' && !/second-hand/i.test(l.name) && ' (second-hand)'}</div>
                  <div style={{ fontSize: 11 }}>{[l.code, l.brand, l.model].filter(Boolean).join(' · ')}</div>
                  {l.imei1 && <div style={{ fontSize: 11 }}>IMEI: {[l.imei1, l.imei2].filter(Boolean).join(' / ')}</div>}
                  {l.serialNumber && <div style={{ fontSize: 11 }}>S/N: {l.serialNumber}</div>}
                  {l.warranty && <div style={{ fontSize: 11 }}>Warranty: {l.warranty}</div>}
                </td>
                {inv.isGst && <td style={{ ...cell, textAlign: 'right' }}>{l.hsnCode ?? ''}</td>}
                <td style={{ ...cell, textAlign: 'right' }}>{l.quantity}</td>
                <td style={{ ...cell, textAlign: 'right' }}>{money(l.rate)}</td>
                <td style={{ ...cell, textAlign: 'right' }}>{money(l.discount)}</td>
                {inv.isGst && <td style={{ ...cell, textAlign: 'right' }}>{money(l.taxable)}</td>}
                {inv.isGst && <td style={{ ...cell, textAlign: 'right' }}>{money(l.gstAmount)}<div style={{ fontSize: 10 }}>{l.gstRate}%</div></td>}
                <td style={{ ...cell, textAlign: 'right', borderRight: 0, fontWeight: 700 }}>{money(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 260px', borderTop: B }}>
          <div style={{ padding: 8, borderRight: B }}>
            <div><b>Amount in words:</b> {amountInWords(inv.total)}</div>
            {inv.isGst && (
              <table style={{ marginTop: 8, borderCollapse: 'collapse', fontSize: 11 }}>
                <thead><tr>{['GST %', 'Taxable', ...(inv.isInterState ? ['IGST'] : ['CGST', 'SGST'])].map((h) => <th key={h} style={{ border: B, padding: '2px 8px', textAlign: 'right' }}>{h}</th>)}</tr></thead>
                <tbody>
                  {rates.map((r) => {
                    const of = inv.lines.filter((l) => l.gstRate === r);
                    const gst = roundMoney(of.reduce((s, l) => s + l.gstAmount, 0));
                    const values = [`${r}%`, money(of.reduce((s, l) => s + l.taxable, 0)), ...(inv.isInterState ? [money(gst)] : [money(gst / 2), money(gst / 2)])];
                    return <tr key={r}>{values.map((v, i) => <td key={i} style={{ border: B, padding: '2px 8px', textAlign: 'right' }}>{v}</td>)}</tr>;
                  })}
                </tbody>
              </table>
            )}
            {inv.warrantyTerms.map((w) => <div key={w.category} style={{ marginTop: 8, fontSize: 11, whiteSpace: 'pre-line' }}><b>{SALES_CATEGORY_LABELS[w.category]} warranty:</b> {w.terms}</div>)}
            {shop.terms && <div style={{ marginTop: 8, fontSize: 11, whiteSpace: 'pre-line' }}><b>Terms &amp; conditions:</b>{'\n'}{shop.terms}</div>}
          </div>
          <div style={{ padding: 8 }}>
            {row('Gross amount', money(inv.grossAmount))}
            {inv.discount > 0 && row('Discount', `− ${money(inv.discount)}`)}
            {inv.isGst && row('Taxable amount', money(inv.taxable))}
            {inv.isGst && (inv.isInterState ? row('IGST', money(inv.gstAmount)) : <>{row('CGST', money(half))}{row('SGST', money(half))}</>)}
            <div style={{ borderTop: B, borderBottom: B, margin: '6px 0', padding: '4px 0', fontSize: 15 }}>{row('Grand total', `₹ ${money(inv.total)}`, true)}</div>
            {Object.entries(inv.payments.filter((p) => p.kind === 'RECEIPT').reduce<Record<string, number>>((t, p) => ({ ...t, [p.mode]: (t[p.mode] ?? 0) + p.amount }), {})).map(([mode, amount]) => (
              <div key={mode}>{row(SALES_PAY_MODE_LABELS[mode as keyof typeof SALES_PAY_MODE_LABELS], money(amount))}</div>
            ))}
            {row('Amount received', money(inv.paid), true)}
            {inv.returnAdjusted > 0 && row('Less goods returned', money(inv.returnAdjusted))}
            {row('Balance due', money(inv.due), inv.due > 0)}
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: B, padding: '44px 10px 8px', fontWeight: 700 }}><span>Customer signature</span><span>For {shop.name}</span></div>
      </div>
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
  const [rows, setRows] = useState(() => singleMode<SalesRefundSplit[number]['mode']>('CASH'));
  const { save, saving, errors } = useSalesSave((reason: string) => api.post(`/sales/invoices/${inv.id}/cancel`, { reason, refunds: back > 0 ? splitToPayments(rows, back) : [] }), { success: 'Invoice cancelled', onDone: onClose, fields: ['reason', 'refunds'] });
  return (
    <ReasonForm
      text="The goods go back into stock and the invoice number stays on record as cancelled. This cannot be undone."
      confirmLabel="Cancel invoice"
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
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} className={inputClass} placeholder="e.g. Charger not working" />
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
