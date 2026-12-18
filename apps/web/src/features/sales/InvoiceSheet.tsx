import type { CSSProperties, ReactNode } from 'react';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/poppins/latin-700.css';
import { GST_STATES, roundMoney, SALES_PAY_MODE_LABELS, type SalesInvoiceDto } from '@msm/shared';
import { amountInWords } from '@/lib/format';

/** A4 at 96 dpi. */
export const SHEET_WIDTH = 794;
const SHEET_HEIGHT = 1123;
const MIN_ROWS = 8;

const RED = '#d7191f';
const BLUE = '#1d4c8f';
const DARK = '#1b1b1c';
const GREY = '#55585c';
const LINE = '#c9d2d6';
const BOX = `1px solid ${DARK}`;

/** Printed until a branch has its own terms, or the Super Admin writes other notes. */
export const DEFAULT_NOTES = [
  "Warranty is given by the brand's service centre, as per the brand's terms.",
  'Please check the IMEI on the phone (dial *#06#) with the IMEI on this bill.',
  'Keep this bill safe. The service centre may ask for it.',
];

const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const billDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }).replaceAll('/', '-');
/** "Seventeen thousand one hundred ninety-seven rupees only". */
const inWords = (n: number) => {
  const s = amountInWords(n).toLowerCase().replace(/(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety) (one|two|three|four|five|six|seven|eight|nine)\b/g, '$1-$2');
  return s[0]!.toUpperCase() + s.slice(1);
};
const lines = (text: string) => text.split('\n').map((t) => t.replace(/^\s*[•*-]\s*/, '').trim()).filter(Boolean);

/** "Label: value" on a dotted line; an empty value leaves the line free to write on. */
const Entry = ({ label, children }: { label: string; children?: ReactNode }) => (
  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 7, marginTop: 4 }}>
    <span style={{ color: GREY, whiteSpace: 'nowrap', paddingBottom: 2 }}>{label}:</span>
    <span style={{ flex: 1, minWidth: 0, minHeight: 19, paddingBottom: 3, borderBottom: '1px dotted #9aa0a5', color: BLUE, fontWeight: 600, overflowWrap: 'anywhere' }}>{children}</span>
  </div>
);

/** The printed Sales invoice: one A4 page with numbered rows, in the client's bill format. */
export function InvoiceSheet({ inv }: { inv: SalesInvoiceDto }) {
  const { shop, isGst } = inv;
  const half = roundMoney(inv.gstAmount / 2);
  const received = inv.payments.filter((p) => p.kind === 'RECEIPT');
  const byMode = received.reduce<Record<string, number>>((t, p) => ({ ...t, [p.mode]: roundMoney((t[p.mode] ?? 0) + p.amount) }), {});
  const modes = Object.entries(byMode).map(([m, amount]) => ({ label: SALES_PAY_MODE_LABELS[m as keyof typeof SALES_PAY_MODE_LABELS], amount }));
  const paidBy = modes.length === 1 ? modes[0]!.label : modes.map((m) => `${m.label} ${money(m.amount)}`).join(', ');
  const finance = [...new Set(received.filter((p) => p.mode === 'EMI').map((p) => p.reference).filter(Boolean))].join(', ');
  const notes = [...(shop.terms || inv.notes ? lines(shop.terms ?? inv.notes!) : DEFAULT_NOTES), ...inv.warrantyTerms.flatMap((w) => lines(w.terms))];

  const cols: { head: string; width?: number; align?: CSSProperties['textAlign'] }[] = [
    { head: 'S.No', width: 33, align: 'center' },
    { head: 'Brand, model, storage and colour' },
    { head: 'IMEI 1 / IMEI 2 or serial no.', width: 141 },
    ...(isGst ? [{ head: 'HSN', width: 47 }] : []),
    { head: 'Qty', width: 34, align: 'right' as const },
    { head: isGst ? 'Rate (incl. GST)' : 'Rate', width: 73, align: 'right' },
    ...(isGst ? [{ head: 'GST %', width: 40, align: 'right' as const }, { head: 'Taxable value', width: 81, align: 'right' as const }] : []),
    { head: 'Amount', width: 80, align: 'right' },
  ];
  const rows = inv.lines.map((l, i) => {
    // Rate and discount are shown with GST, also for products whose rate is kept without it.
    const extra = Math.abs(l.amount - roundMoney(l.rate * l.quantity - l.discount)) < 0.005 ? 1 : 1 + l.gstRate / 100;
    const name = [l.brand, l.model].filter((v) => v && !l.name.toLowerCase().includes(v.toLowerCase()));
    return [
      <span style={{ color: DARK }}>{i + 1}</span>,
      <>
        {[...name, l.name].join(' ')}{l.condition === 'USED' && !/second-hand/i.test(l.name) && ' (second-hand)'}
        {l.warranty && <div style={{ fontSize: 10 }}>Warranty: {l.warranty}</div>}
      </>,
      <>{[l.imei1, l.imei2, l.serialNumber].filter(Boolean).map((v) => <div key={v}>{v}</div>)}</>,
      ...(isGst ? [l.hsnCode] : []),
      l.quantity,
      <>{money(l.rate * extra)}{l.discount > 0 && <div style={{ fontSize: 10 }}>Less {money(l.discount * extra)}</div>}</>,
      ...(isGst ? [l.gstRate, money(l.taxable)] : []),
      money(l.amount),
    ];
  });
  while (rows.length < MIN_ROWS) rows.push(cols.map((_, i) => (i ? null : <span style={{ color: DARK }}>{rows.length + 1}</span>)));
  // Long bills use lower rows; whatever is still taller than A4 is scaled down to one page.
  const rowHeight = Math.max(30, Math.min(64, Math.floor(512 / rows.length)));

  const totals: [string, string, boolean?][] = [
    ...(isGst
      ? ([['Taxable value', money(inv.taxable)], ...(inv.isInterState ? [['IGST', money(inv.gstAmount)]] : [['CGST', money(half)], ['SGST', money(half)]])] as [string, string][])
      : ([['Total value', money(inv.taxable)]] as [string, string][])),
    ['Round off', money(roundMoney(inv.total - inv.taxable - inv.gstAmount) || 0)],
    ['Grand total', money(inv.total), true],
    ...(inv.due > 0 || inv.returnAdjusted > 0
      ? ([['Received', money(inv.paid)], ...(inv.returnAdjusted > 0 ? [['Goods returned', money(inv.returnAdjusted)]] : []), ['Balance due', money(inv.due), true]] as [string, string, boolean?][])
      : []),
  ];

  return (
    <div style={{ width: SHEET_WIDTH, minHeight: SHEET_HEIGHT, boxSizing: 'border-box', padding: '40px 42px 24px', display: 'flex', flexDirection: 'column', position: 'relative', backgroundColor: '#fff', color: DARK, fontFamily: "Inter, 'Segoe UI', Roboto, Arial, sans-serif", fontSize: 12.5, lineHeight: 1.3 }}>
      {inv.status === 'CANCELLED' && (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 90, fontWeight: 700, color: 'rgba(200,0,0,0.18)', transform: 'rotate(-25deg)' }}>CANCELLED</div>
      )}
      <div style={{ textAlign: 'center', color: RED, fontFamily: "Poppins, Inter, 'Segoe UI', Roboto, Arial, sans-serif", fontSize: 21, fontWeight: 700, letterSpacing: 0.3 }}>{isGst ? 'TAX INVOICE' : 'INVOICE'}</div>
      <div style={{ textAlign: 'center', color: '#7a7d80', fontSize: 11.5, marginTop: 1 }}>Mobile shop bill with IMEI</div>

      <div style={{ border: BOX, marginTop: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '395fr 315fr', borderBottom: BOX }}>
          <div style={{ padding: '7px 11px 8px', borderRight: BOX }}>
            <Entry label="Shop name">{shop.name}</Entry>
            <Entry label="Address">{shop.address}</Entry>
            <Entry label="Phone">{shop.phone}</Entry>
            {isGst && <Entry label="GSTIN">{shop.gstin}</Entry>}
          </div>
          <div style={{ padding: '7px 11px 8px' }}>
            <Entry label="Bill no.">{inv.invoiceNumber}</Entry>
            <Entry label="Date">{billDate(inv.createdAt)}</Entry>
            <Entry label="State and code">{shop.stateCode && `${GST_STATES[shop.stateCode] ?? ''}, ${shop.stateCode}`}</Entry>
            <Entry label="Paid by">{paidBy}</Entry>
          </div>
        </div>
        <div style={{ padding: '7px 11px 9px' }}>
          <div style={{ color: RED, fontWeight: 700 }}>Customer</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 22 }}>
            <Entry label="Name">{inv.customer.name}</Entry>
            <Entry label="Mobile">{inv.customer.phone}</Entry>
            <Entry label="Address">{inv.customer.address}</Entry>
            {isGst ? <Entry label="GSTIN (if any)">{inv.customer.gstin}</Entry> : <div />}
            {inv.isInterState && inv.placeOfSupply && <Entry label="Place of supply">{GST_STATES[inv.placeOfSupply]}, {inv.placeOfSupply}</Entry>}
          </div>
        </div>
      </div>

      <table style={{ width: '100%', marginTop: 14, borderCollapse: 'separate', borderSpacing: 0, tableLayout: 'fixed', borderLeft: BOX }}>
        <colgroup>{cols.map((c) => <col key={c.head} style={{ width: c.width }} />)}</colgroup>
        <thead>
          <tr style={{ height: 39, backgroundColor: DARK, color: '#fff' }}>
            {cols.map((c) => <th key={c.head} style={{ padding: '4px 5px', fontSize: 9.8, fontWeight: 700, lineHeight: 1.25, textAlign: c.align ?? 'left', verticalAlign: 'middle', borderRight: '1px solid #3a3a3c' }}>{c.head}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} style={{ height: rowHeight }}>
              {r.map((v, k) => <td key={k} style={{ borderRight: `1px solid ${LINE}`, borderBottom: `1px solid ${LINE}`, padding: '4px 5px', fontSize: 11.5, color: BLUE, textAlign: cols[k]!.align ?? 'left', verticalAlign: 'middle', overflowWrap: 'anywhere' }}>{v}</td>)}
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 280px', columnGap: 18, marginTop: 12, alignItems: 'start' }}>
        <div>
          <Entry label="Amount in words">{inWords(inv.total)}</Entry>
          <Entry label="Box contents handed over">{inv.boxContents}</Entry>
          <Entry label="Finance company and loan no. (if any)">{finance}</Entry>
          <div style={{ marginTop: 10, fontSize: 10.5, lineHeight: 1.35, color: GREY }}>
            {notes.map((n, i) => <div key={i} style={{ display: 'flex', gap: 8, paddingLeft: 4 }}><span>•</span><span>{n}</span></div>)}
          </div>
        </div>
        <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, borderTop: '1px solid #8b9094', borderLeft: '1px solid #8b9094' }}>
          <tbody>
            {totals.map(([label, value, strong], i) => {
              // Each line is drawn once; the PDF renderer doubles collapsed borders.
              const edge = { borderBottom: strong || totals[i + 1]?.[2] ? BOX : `1px solid ${LINE}`, borderRight: strong ? BOX : `1px solid #8b9094` };
              return (
              <tr key={label} style={{ height: 28, ...(strong && { backgroundColor: '#f1f3f5', fontWeight: 700 }) }}>
                <td style={{ width: '55%', padding: '3px 9px', ...edge, ...(!strong && { borderRight: `1px solid ${LINE}` }) }}>{label}</td>
                <td style={{ padding: '3px 9px', ...edge, textAlign: 'right', color: BLUE }}>{value}</td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div style={{ marginTop: 'auto', paddingTop: 50, display: 'flex', justifyContent: 'space-between', textAlign: 'center' }}>
        <div style={{ width: 196, borderTop: BOX, paddingTop: 5, fontSize: 11.5, whiteSpace: 'nowrap' }}>Customer's signature</div>
        <div style={{ width: 196, borderTop: BOX, paddingTop: 5, fontSize: 11.5, whiteSpace: 'nowrap' }}>For the shop, authorised signatory</div>
      </div>
    </div>
  );
}
