import { useState } from 'react';
import { Ban, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { roundMoney, SALES_MONEY_MODES, SALES_STOCK_ROLES, type Paginated, type SalesProductDto, type SalesProductPage, type SalesPurchaseDto, type SalesSupplierDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Combobox } from '@/components/ui/Combobox';
import { Field, inputClass } from '@/components/ui/Field';
import { FilterBar, FilterSelect, SearchInput } from '@/components/ui/Filters';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { singleMode, splitIsComplete, SplitPayment, splitToPayments } from '@/components/ui/SplitPayment';
import { useAuth } from '@/features/auth/auth-context';
import { api } from '@/lib/api-client';
import { formatCurrency, formatDate, todayIso } from '@/lib/format';
import { Badge, DateRange, FieldError, isPhone, moneyModes, ReasonForm, Tabs, useSales, useSalesSave } from './common';
import { PhonesInput, readPhones } from './PhonesInput';
import { ProductForm } from './ProductForm';
import { SupplierForm } from './SalesSuppliersPage';

/** Purchases of the Sales department, entered at the Main Store. Stock goes up as soon as a bill is saved. */
export function SalesPurchasesPage() {
  const { user } = useAuth();
  const manages = !!user && SALES_STOCK_ROLES.includes(user.role);
  const [tab, setTab] = useState<'new' | 'list'>(manages ? 'new' : 'list');
  return (
    <div>
      <PageHeader title="Sales Purchase Entry" description="Mobiles and accessories bought for the Main Store" />
      {manages && <div className="mb-4"><Tabs label="View" value={tab} onChange={setTab} options={[{ value: 'new', label: 'New purchase' }, { value: 'list', label: 'Purchase history' }]} /></div>}
      {tab === 'new' && manages ? <NewPurchase onSaved={() => setTab('list')} /> : <PurchaseList manages={manages} />}
    </div>
  );
}

type Line = { key: string; product: SalesProductDto; quantity: string; rate: string; gstRate: string; sellingPrice: string; phonesText: string };
const num = (v: string) => Number(v) || 0;

function NewPurchase({ onSaved }: { onSaved: () => void }) {
  const { data: suppliers } = useSales<SalesSupplierDto[]>('suppliers');
  const { data: products } = useSales<SalesProductPage>('products', { isActive: true, pageSize: 5000 });
  const [head, setHead] = useState({ supplierId: '', billNumber: '', purchaseDate: todayIso(), discount: '', note: '' });
  const [lines, setLines] = useState<Line[]>([]);
  const [paying, setPaying] = useState<'none' | 'full' | 'part'>('none');
  const [partAmount, setPartAmount] = useState('');
  const [pay, setPay] = useState(() => singleMode<(typeof SALES_MONEY_MODES)[number]>('CASH'));
  const [adding, setAdding] = useState<'product' | 'supplier' | null>(null);

  const addLine = (p: SalesProductDto) => setLines((l) => (l.some((x) => x.product.id === p.id) ? (toast.info('This product is already on the bill'), l) : [...l, { key: p.id, product: p, quantity: '1', rate: p.cost ? String(p.cost) : '', gstRate: String(p.gstRate), sellingPrice: p.sellingPrice ? String(p.sellingPrice) : '', phonesText: '' }]));
  const update = (key: string, patch: Partial<Line>) => setLines((l) => l.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const countOf = (l: Line) => (isPhone(l.product) ? readPhones(l.phonesText).phones.length : num(l.quantity));

  const subtotal = roundMoney(lines.reduce((s, l) => s + countOf(l) * num(l.rate), 0));
  const keep = subtotal > 0 ? 1 - num(head.discount) / subtotal : 1;
  const gst = roundMoney(lines.reduce((s, l) => s + roundMoney((countOf(l) * num(l.rate) * keep * num(l.gstRate)) / 100), 0));
  const total = roundMoney(subtotal - num(head.discount) + gst);
  const paidNow = paying === 'full' ? total : paying === 'part' ? num(partAmount) : 0;

  const { save, saving, errors } = useSalesSave(
    () =>
      api.post('/sales/purchases', {
        ...head, discount: head.discount || 0,
        items: lines.map((l) => ({ productId: l.product.id, quantity: countOf(l), rate: num(l.rate), gstRate: num(l.gstRate), sellingPrice: num(l.sellingPrice) || null, phones: isPhone(l.product) ? readPhones(l.phonesText).phones : [] })),
        payments: paidNow > 0 ? splitToPayments(pay, paidNow) : [],
      }),
    { success: 'Purchase saved. Stock is updated', onDone: onSaved, fields: ['supplierId', 'billNumber', 'purchaseDate', 'discount', 'items', 'payments'] },
  );
  const problem =
    !head.supplierId ? 'Select the supplier'
    : !head.billNumber.trim() ? 'Enter the bill number'
    : !lines.length ? 'Add a product'
    : lines.map((l) => (isPhone(l.product) && readPhones(l.phonesText).problem ? `Correct the IMEI list of ${l.product.name}` : !countOf(l) ? `Enter ${isPhone(l.product) ? 'the IMEIs' : 'the quantity'} of ${l.product.name}` : !num(l.rate) ? `Enter the purchase rate of ${l.product.name}` : undefined)).find(Boolean)
    ?? (paidNow > total ? 'Payment is more than the bill' : paying === 'part' && !paidNow ? 'Enter the amount paid' : paidNow > 0 && !splitIsComplete(pay, paidNow) ? 'The split payment does not add up' : undefined);

  return (
    <>
    <form onSubmit={(e) => (e.preventDefault(), !problem && save())} className="space-y-4">
      <Card title="Supplier bill">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Field label="Supplier" required error={errors.supplierId}>
              <Combobox value={head.supplierId} onChange={(supplierId) => setHead({ ...head, supplierId })} placeholder="Type to search" options={(suppliers ?? []).filter((s) => s.isActive).map((s) => ({ value: s.id, label: s.name }))} />
            </Field>
            <button type="button" onClick={() => setAdding('supplier')} className="mt-1 text-xs font-medium text-brand-600 hover:underline">+ New supplier</button>
          </div>
          <Field label="Bill number" required error={errors.billNumber}><input value={head.billNumber} onChange={(e) => setHead({ ...head, billNumber: e.target.value })} maxLength={40} className={inputClass} /></Field>
          <Field label="Purchase date" error={errors.purchaseDate}><input type="date" value={head.purchaseDate} max={todayIso()} onChange={(e) => setHead({ ...head, purchaseDate: e.target.value })} className={inputClass} /></Field>
          <Field label="Note"><input value={head.note} onChange={(e) => setHead({ ...head, note: e.target.value })} maxLength={300} className={inputClass} /></Field>
        </div>
      </Card>

      <Card title="Products" actions={<Button size="sm" variant="secondary" onClick={() => setAdding('product')}><Plus className="size-3.5" /> New product</Button>}>
        <Combobox
          value=""
          advanceOnEnter={false}
          onChange={(id) => { const p = products?.items.find((x) => x.id === id); if (p) addLine(p); }}
          placeholder="Add a product: type its part code or name"
          emptyText="Not in the list. Use “New product”"
          options={(products?.items ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}`, hint: `${p.stock} in stock` }))}
        />
        <ul className="mt-3 divide-y divide-slate-100">
          {lines.map((l) => (
            <li key={l.key} className="space-y-3 py-4">
              <div className="flex items-start justify-between gap-3">
                <div><span className="font-medium">{l.product.name}</span> <span className="font-mono text-xs text-slate-500">{l.product.code}</span></div>
                <div className="flex items-center gap-2"><span className="font-semibold">{formatCurrency(roundMoney(countOf(l) * num(l.rate)))}</span><IconAction icon={Trash2} tone="danger" label="Remove" onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))} /></div>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Field label="Quantity">{isPhone(l.product) ? <input value={countOf(l)} disabled className={inputClass} /> : <input value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value.replace(/\D/g, '') })} inputMode="numeric" className={inputClass} />}</Field>
                <Field label="Purchase rate (₹)" hint="Without GST"><input value={l.rate} onChange={(e) => update(l.key, { rate: e.target.value })} inputMode="decimal" className={inputClass} /></Field>
                <Field label="GST %" hint="0 if the bill has no GST"><input value={l.gstRate} onChange={(e) => update(l.key, { gstRate: e.target.value })} inputMode="decimal" className={inputClass} /></Field>
                <Field label="Selling rate (₹)" hint="Updates the product"><input value={l.sellingPrice} onChange={(e) => update(l.key, { sellingPrice: e.target.value })} inputMode="decimal" className={inputClass} /></Field>
              </div>
              {isPhone(l.product) && <PhonesInput value={l.phonesText} onChange={(phonesText) => update(l.key, { phonesText })} />}
            </li>
          ))}
        </ul>
        <FieldError>{errors.items}</FieldError>
      </Card>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card title="Payment to supplier">
          <div className="space-y-4">
            <Tabs label="Payment" value={paying} onChange={setPaying} options={[{ value: 'none', label: 'Pay later' }, { value: 'full', label: 'Paid in full' }, { value: 'part', label: 'Part paid' }]} />
            {paying === 'part' && <Field label="Amount paid (₹)"><input value={partAmount} onChange={(e) => setPartAmount(e.target.value)} inputMode="decimal" className={`${inputClass} w-40!`} /></Field>}
            {paying !== 'none' && paidNow > 0 && <SplitPayment rows={pay} onChange={setPay} total={paidNow} modes={moneyModes} label="Paid by" />}
            <FieldError>{errors.payments}</FieldError>
          </div>
        </Card>
        <Card title="Bill total">
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt>Products</dt><dd>{formatCurrency(subtotal)}</dd></div>
            <div className="flex items-center justify-between"><dt>Discount (₹)</dt><dd><input value={head.discount} onChange={(e) => setHead({ ...head, discount: e.target.value })} inputMode="decimal" placeholder="0" aria-label="Discount" className={`${inputClass} w-28! py-1! text-right`} /></dd></div>
            <FieldError>{errors.discount}</FieldError>
            <div className="flex justify-between"><dt>GST</dt><dd>{formatCurrency(gst)}</dd></div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-lg font-semibold"><dt>Total</dt><dd>{formatCurrency(total)}</dd></div>
          </dl>
          <Button type="submit" loading={saving} disabled={!!problem} className="mt-4 w-full">Save purchase</Button>
          {problem && <p className="mt-2 text-center text-xs text-slate-500">{problem}</p>}
        </Card>
      </div>

    </form>
      {/* Their own forms, so outside the purchase form. */}
      <Modal open={adding === 'product'} onClose={() => setAdding(null)} title="Add product" size="lg">{adding === 'product' && <ProductForm onDone={(p) => { if (p) addLine(p); setAdding(null); }} onCancel={() => setAdding(null)} />}</Modal>
      <Modal open={adding === 'supplier'} onClose={() => setAdding(null)} title="Add supplier">{adding === 'supplier' && <SupplierForm onDone={(id) => { if (id) setHead((h) => ({ ...h, supplierId: id })); setAdding(null); }} />}</Modal>
    </>
  );
}

function PurchaseList({ manages }: { manages: boolean }) {
  const { data: suppliers } = useSales<SalesSupplierDto[]>('suppliers');
  const [f, setF] = useState({ search: '', supplierId: '', from: '', to: '', page: 1 });
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, page: 1, ...patch }));
  const { data, isLoading } = useSales<Paginated<SalesPurchaseDto>>('purchases', f);
  const [cancelling, setCancelling] = useState<SalesPurchaseDto | null>(null);
  const cancel = useSalesSave((reason: string) => api.post(`/sales/purchases/${cancelling!.id}/cancel`, { reason }), { success: 'Purchase cancelled', onDone: () => setCancelling(null), fields: ['reason'] });
  return (
    <>
      <FilterBar>
        <SearchInput onSearch={(search) => search !== f.search && set({ search })} placeholder="Bill, supplier, product or IMEI" className="w-72!" />
        <FilterSelect value={f.supplierId} onChange={(supplierId) => set({ supplierId })} placeholder="All suppliers" options={(suppliers ?? []).map((s) => ({ value: s.id, label: s.name }))} />
        <DateRange from={f.from} to={f.to} onChange={(from, to) => set({ from, to })} />
      </FilterBar>
      {isLoading && <p className="p-6 text-center text-sm text-slate-500">Loading…</p>}
      {data?.items.length === 0 && <p className="rounded-lg bg-white p-10 text-center text-sm text-slate-500 ring-1 ring-slate-200">No purchases found</p>}
      <div className="space-y-2">
        {data?.items.map((p) => (
          <details key={p.id} className="theme-panel group rounded-lg bg-white ring-1 ring-slate-200">
            <summary className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
              <span className="font-semibold">{p.supplier.name}</span>
              <span>Bill {p.billNumber}</span>
              <span className="text-slate-500">{formatDate(p.purchaseDate)}</span>
              <span className="text-slate-500">{p.items.reduce((s, i) => s + i.quantity, 0)} pieces</span>
              <span className="ml-auto flex items-center gap-2">
                {p.cancelled ? <Badge tone="red">Cancelled</Badge> : p.paid >= p.total ? <Badge tone="green">Paid</Badge> : <Badge tone="amber">{p.paid ? `Paid ${formatCurrency(p.paid)}` : 'Not paid'}</Badge>}
                <b>{formatCurrency(p.total)}</b>
              </span>
            </summary>
            <div className="space-y-3 overflow-x-auto border-t border-slate-100 px-4 py-3 text-sm">
              <table className="w-full min-w-xl">
                <thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Product</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Cost after discount</th><th className="text-right">GST</th><th className="text-right">Amount</th></tr></thead>
                <tbody>
                  {p.items.map((i) => (
                    <tr key={i.id} className="border-t border-slate-100 align-top">
                      <td className="py-1.5">{i.name} <span className="font-mono text-xs text-slate-500">{i.code}</span>{isPhone(i) && <div className="font-mono text-xs text-slate-500">{p.phones.filter((u) => u.productCode === i.code).map((u) => [u.imei1, u.imei2].filter(Boolean).join(' / ')).join(', ')}</div>}</td>
                      <td className="text-right">{i.quantity}</td><td className="text-right">{formatCurrency(i.rate)}</td><td className="text-right">{formatCurrency(i.unitCost)}</td><td className="text-right">{i.gstRate}%</td><td className="text-right">{formatCurrency(i.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-slate-600">{formatCurrency(p.subtotal)} − discount {formatCurrency(p.discount)} + GST {formatCurrency(p.gstAmount)} = <b>{formatCurrency(p.total)}</b></p>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>Entered by {p.createdBy}{p.note && ` · ${p.note}`}{p.cancelled && ` · Cancelled: ${p.cancelled.reason}`}</span>
                {manages && !p.cancelled && <Button size="sm" variant="danger" onClick={() => setCancelling(p)}><Ban className="size-3.5" /> Cancel purchase</Button>}
              </div>
            </div>
          </details>
        ))}
      </div>
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={(page) => set({ page })} />}
      <Modal open={!!cancelling} onClose={() => setCancelling(null)} title={`Cancel bill ${cancelling?.billNumber ?? ''}?`} size="sm">
        {cancelling && <ReasonForm text={`All pieces of this bill leave the Main Store stock.${cancelling.paid ? ` The ${formatCurrency(cancelling.paid)} already paid stays as an advance with ${cancelling.supplier.name}.` : ''}`} confirmLabel="Cancel purchase" saving={cancel.saving} error={cancel.errors.reason} onConfirm={cancel.save} onClose={() => setCancelling(null)} />}
      </Modal>
    </>
  );
}
