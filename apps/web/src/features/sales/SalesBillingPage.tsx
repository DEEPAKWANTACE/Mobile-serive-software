import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Headphones, Package, Plus, Search, ShoppingCart, Smartphone, Trash2, UserRound, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import {
  GST_STATES, roundMoney, SALES_CATEGORIES, SALES_CATEGORY_LABELS, salesLineAmounts,
  type SalesBillingProduct, type SalesCategory,
} from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Field, inputClass } from '@/components/ui/Field';
import { SearchInput } from '@/components/ui/Filters';
import { IconAction } from '@/components/ui/IconAction';
import { SuggestInput } from '@/components/ui/SuggestInput';
import { PageHeader } from '@/components/ui/PageHeader';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { ImeiInput } from '@/features/jobs/ImeiInput';
import { api } from '@/lib/api-client';
import { toQueryString } from '@/lib/crud';
import { formatCurrency } from '@/lib/format';
import { useSalesAccess, useSalesOptions } from './access';
import { Badge, FieldError, isPhone, NeedBranch, productInfo, StockCount, Switch, Tabs, useSales, useSalesSave, useSalesSettings } from './common';
import { ReceiptEditor, receiptProblem, receiptRow, receiptsToBody, receiptTotal, type Credit, type ReceiptRow } from './ReceiptEditor';

type Phone = SalesBillingProduct['phones'][number];
type Item = { key: string; product: SalesBillingProduct; phone: Phone | null; serial: string; quantity: string; rate: string; discount: string; warranty: string };
type CustomerInfo = { customer: { name: string; address: string | null; gstin: string | null } | null; due: number; credits: Credit[] };

const ICONS: Record<SalesCategory, typeof Smartphone> = { MOBILE: Smartphone, ACCESSORY: Headphones, OTHER: Package };
const blankCustomer = { name: '', phone: '', address: '', gstin: '', stateCode: '' };
const num = (v: string) => Number(v) || 0;

/** Sales Billing: customer, products, GST and payment on one screen. Separate from Service delivery bills. */
export function SalesBillingPage() {
  const { can } = useSalesAccess();
  const options = useSalesOptions();
  const navigate = useNavigate();
  const { branchId, picker, needsBranch } = useStoreBranch();
  const settings = useSalesSettings(branchId).data?.branch;
  const isCounter = !can.has('overrideLimit');

  const [customer, setCustomer] = useState(blankCustomer);
  const [isGst, setIsGst] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [payments, setPayments] = useState<ReceiptRow[]>([receiptRow()]);
  const [paymentTouched, setPaymentTouched] = useState(false);
  const [boxContents, setBoxContents] = useState('');
  const [clearing, setClearing] = useState(false);
  // Stock belongs to one branch: changing it starts the list again.
  useEffect(() => setItems([]), [branchId]);

  const lines = items.map((i) => ({ item: i, ...salesLineAmounts({ rate: num(i.rate), quantity: num(i.quantity), discount: num(i.discount), gstRate: i.product.gstRate, taxInclusive: i.product.taxInclusive }, isGst) }));
  const sumOf = (k: 'gross' | 'taxable' | 'gst' | 'amount') => roundMoney(lines.reduce((s, l) => s + l[k], 0));
  const total = sumOf('amount');
  const discount = roundMoney(items.reduce((s, i) => s + num(i.discount), 0));
  const pieces = items.reduce((s, i) => s + num(i.quantity), 0);
  // Until it is edited, the single payment row follows the bill total.
  useEffect(() => {
    if (!paymentTouched) setPayments((rows) => (rows.length === 1 ? [{ ...rows[0]!, amount: total > 0 ? String(total) : '' }] : rows));
  }, [total, paymentTouched]);
  const received = receiptTotal(payments);
  const balance = roundMoney(total - received);

  const phoneOk = /^[6-9]\d{9}$/.test(customer.phone);
  const known = useSales<CustomerInfo>('billing/customer', { phone: customer.phone, branchId }, { enabled: phoneOk && !needsBranch });
  const info = phoneOk && !known.isPlaceholderData ? known.data : undefined;
  useEffect(() => {
    const c = info?.customer;
    if (c) setCustomer((v) => ({ ...v, name: v.name || c.name, address: v.address || (c.address ?? ''), gstin: v.gstin || (c.gstin ?? '') }));
  }, [info]);

  const add = (product: SalesBillingProduct, phone: Phone | null) => {
    if (phone ? items.some((i) => i.phone?.id === phone.id) : false) return void toast.info('This phone is already on the bill');
    const same = phone ? undefined : items.find((i) => i.product.id === product.id);
    if (same) {
      if (num(same.quantity) >= product.stock) return void toast.error(`Only ${product.stock} in stock`);
      return update(same.key, { quantity: String(num(same.quantity) + 1) });
    }
    setItems((list) => [
      ...list,
      { key: crypto.randomUUID(), product, phone, serial: '', quantity: '1', rate: String((phone?.sellingPrice ?? product.sellingPrice) || ''), discount: '', warranty: product.warranty ?? '' },
    ]);
  };
  const update = (key: string, patch: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...patch } : i)));

  /** Why a line cannot be billed as it is. */
  const lineProblem = (i: Item) => {
    const listed = i.phone?.sellingPrice ?? i.product.sellingPrice;
    const net = num(i.rate) * num(i.quantity) - num(i.discount);
    if (!Number.isInteger(num(i.quantity)) || num(i.quantity) < 1) return 'Enter the quantity';
    if (!isPhone(i.product) && num(i.quantity) > i.product.stock) return `Only ${i.product.stock} in stock`;
    if (num(i.rate) <= 0) return 'Enter the rate';
    if (net <= 0) return 'Discount is more than the price';
    if (isCounter && settings) {
      if (!listed) return 'No selling rate is set. Ask the manager';
      if (!settings.counterCanEditRate && num(i.rate) !== listed) return `The rate is fixed at ${formatCurrency(listed)}`;
      const lowest = roundMoney(listed * num(i.quantity) * (1 - settings.maxDiscountPercent / 100));
      if (roundMoney(net) < lowest) return `Lowest allowed is ${formatCurrency(lowest)} (${settings.maxDiscountPercent}% off)`;
    }
    return undefined;
  };

  const { save, saving, errors } = useSalesSave(
    () =>
      api.post<{ id: string; invoiceNumber: string }>('/sales/invoices', {
        branchId, isGst,
        customer: { ...customer, stateCode: customer.stateCode || null },
        items: items.map((i) => ({
          productId: i.product.id, unitId: i.phone?.id ?? null, serialNumber: i.serial || null, quantity: num(i.quantity), rate: num(i.rate), discount: num(i.discount), warranty: i.warranty || null,
        })),
        boxContents, payments: receiptsToBody(payments),
      }),
    { success: (r) => `Invoice ${r.invoiceNumber} saved`, onDone: (r) => void navigate(`/sales/invoices/${r.id}`) },
  );

  const gstMissing = settings?.needsGstin;
  const problem =
    customer.name.trim().length < 2 ? 'Enter the customer name'
    : !phoneOk ? 'Enter a 10-digit mobile number'
    : !items.length ? 'Add a product'
    : gstMissing ? 'Enter the GSTIN of this branch in Sales Settings first'
    : items.some(lineProblem) ? 'Correct the marked product'
    : receiptProblem(payments, total);

  const clear = () => {
    setCustomer(blankCustomer);
    setItems([]);
    setBoxContents('');
    setPayments([receiptRow()]);
    setPaymentTouched(false);
    setClearing(false);
  };

  return (
    <div>
      <PageHeader
        title="Sales Billing"
        description="Mobiles, accessories and other products"
        actions={<>{picker}{items.length > 0 && <Button variant="secondary" onClick={() => setClearing(true)}>Clear bill</Button>}</>}
      />
      {needsBranch ? <NeedBranch /> : (
        <form onSubmit={(e) => (e.preventDefault(), !problem && save())} className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0 space-y-4">
            <Card
              title="Customer"
              icon={UserRound}
              actions={<Switch checked={isGst} onChange={setIsGst} label="GST bill" />}
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Mobile number" required error={customer.phone.length === 10 && !phoneOk ? 'Enter a valid mobile number' : undefined}>
                  <input value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} inputMode="numeric" autoFocus className={inputClass} placeholder="10 digits" />
                </Field>
                <Field label="Customer name" required>
                  <input value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} maxLength={100} className={inputClass} />
                </Field>
                <Field label="Address">
                  <input value={customer.address} onChange={(e) => setCustomer({ ...customer, address: e.target.value })} maxLength={300} className={inputClass} />
                </Field>
                {isGst && (
                  <>
                    <Field label="Customer GSTIN" hint="Only for a business customer">
                      <input value={customer.gstin} onChange={(e) => setCustomer({ ...customer, gstin: e.target.value.toUpperCase().slice(0, 15) })} className={`${inputClass} font-mono`} />
                    </Field>
                    <Field label="State of supply" hint={customer.gstin.length >= 2 ? 'Taken from the GSTIN' : undefined}>
                      <select value={customer.gstin.length >= 2 ? customer.gstin.slice(0, 2) : customer.stateCode} disabled={customer.gstin.length >= 2} onChange={(e) => setCustomer({ ...customer, stateCode: e.target.value })} className={inputClass}>
                        <option value="">Same as the shop{settings?.effective.stateCode ? ` (${GST_STATES[settings.effective.stateCode]})` : ''}</option>
                        {Object.entries(GST_STATES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                      </select>
                    </Field>
                  </>
                )}
              </div>
              {gstMissing && <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">This branch has no GSTIN yet. Enter it in Sales Settings before billing.</p>}
              {!!info && (info.due > 0 || info.credits.length > 0) && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {info.due > 0 && <Badge tone="amber">Earlier balance due: {formatCurrency(info.due)}</Badge>}
                  {info.credits.map((c) => <Badge key={c.returnNumber} tone="green">Return credit {formatCurrency(c.left)}</Badge>)}
                </div>
              )}
              <FieldError>{errors.customer}</FieldError>
            </Card>

            <ProductFinder branchId={branchId} items={items} onAdd={add} />

            <Card title={`Bill items${items.length ? ` (${items.length})` : ''}`} icon={ShoppingCart}>
              {!items.length ? (
                <p className="py-6 text-center text-sm text-slate-500">No products yet. Find a product above and add it.</p>
              ) : (
                <ul className="-my-3 divide-y divide-slate-100">
                  {lines.map(({ item: i, amount }) => {
                    const Icon = ICONS[i.product.category];
                    const wrong = lineProblem(i);
                    return (
                      <li key={i.key} className="py-3">
                        <div className="flex items-start gap-3">
                          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600" title={SALES_CATEGORY_LABELS[i.product.category]}><Icon className="size-4" /></span>
                          <div className="min-w-0 flex-1">
                            <div className="font-medium">{i.product.name} <span className="ml-1 font-mono text-xs font-normal text-slate-500">{i.product.code}</span></div>
                            <div className="text-xs text-slate-500">
                              {[i.phone ? `IMEI ${[i.phone.imei1, i.phone.imei2].filter(Boolean).join(' / ')}` : productInfo(i.product), isGst && `GST ${i.product.gstRate}%${i.product.taxInclusive ? ' included' : ' extra'}`].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                          <div className="text-right font-semibold whitespace-nowrap">{formatCurrency(amount)}</div>
                          <IconAction icon={Trash2} tone="danger" label={`Remove ${i.product.name}`} onClick={() => setItems((l) => l.filter((x) => x.key !== i.key))} />
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5 sm:pl-12">
                          <Small label="Quantity"><input value={i.quantity} disabled={!!i.phone} onChange={(e) => update(i.key, { quantity: e.target.value.replace(/\D/g, '') })} inputMode="numeric" className={inputClass} /></Small>
                          <Small label="Rate ₹"><input value={i.rate} disabled={isCounter && settings?.counterCanEditRate === false} onChange={(e) => update(i.key, { rate: e.target.value })} inputMode="decimal" className={inputClass} /></Small>
                          <Small label="Discount ₹"><input value={i.discount} onChange={(e) => update(i.key, { discount: e.target.value })} inputMode="decimal" placeholder="0" className={inputClass} /></Small>
                          <Small label="Warranty"><SuggestInput value={i.warranty} onChange={(warranty) => update(i.key, { warranty })} options={options('WARRANTY')} placeholder="None" /></Small>
                          {!i.phone && <Small label="Serial no."><input value={i.serial} onChange={(e) => update(i.key, { serial: e.target.value })} maxLength={40} placeholder="Optional" className={inputClass} /></Small>}
                        </div>
                        {wrong && <div className="sm:pl-12"><FieldError>{wrong}</FieldError></div>}
                      </li>
                    );
                  })}
                </ul>
              )}
              {items.length > 0 && (
                <Field label="Box contents handed over" hint="Printed on the invoice" className="mt-4">
                  <input value={boxContents} onChange={(e) => setBoxContents(e.target.value)} maxLength={150} placeholder="e.g. Phone, cable, SIM pin, manual" className={inputClass} />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {options('BOX_CONTENT').map(({ value }) => {
                      const given = boxContents.split(',').map((x) => x.trim()).filter(Boolean);
                      const on = given.some((x) => x.toLowerCase() === value.toLowerCase());
                      return (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setBoxContents((on ? given.filter((x) => x.toLowerCase() !== value.toLowerCase()) : [...given, value]).join(', ').slice(0, 150))}
                          className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 transition active:scale-95 ${on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-600 ring-slate-300 hover:ring-brand-500'}`}
                        >
                          {value}
                        </button>
                      );
                    })}
                  </div>
                </Field>
              )}
              <FieldError>{errors.items}</FieldError>
            </Card>
          </div>

          <Card title="Bill summary" icon={Wallet} className="xl:sticky xl:top-0">
            <dl className="space-y-1.5 text-sm">
              <Line label="Total products" value={items.length} />
              <Line label="Total quantity" value={pieces} />
              <Line label="Gross amount" value={formatCurrency(sumOf('gross'))} />
              <Line label="Total discount" value={`− ${formatCurrency(discount)}`} />
              {isGst && <Line label="Taxable amount" value={formatCurrency(sumOf('taxable'))} />}
              {isGst && <Line label="GST amount" value={formatCurrency(sumOf('gst'))} />}
              <div className="flex items-baseline justify-between border-t border-slate-200 pt-2 text-lg font-semibold"><dt>Grand total</dt><dd>{formatCurrency(total)}</dd></div>
            </dl>
            <div className="mt-4 border-t border-slate-200 pt-4">
              <div className="mb-2 text-sm font-medium text-slate-700">Payment received</div>
              <ReceiptEditor rows={payments} onChange={(r) => (setPaymentTouched(true), setPayments(r))} due={total} credits={info?.credits} />
              <FieldError>{errors.payments}</FieldError>
            </div>
            <dl className="mt-4 space-y-1.5 border-t border-slate-200 pt-3 text-sm">
              <Line label="Amount received" value={formatCurrency(received)} />
              <div className={`flex justify-between font-semibold ${balance > 0 ? 'text-orange-700' : 'text-emerald-700'}`}><dt>Balance due</dt><dd>{formatCurrency(Math.max(0, balance))}</dd></div>
            </dl>
            <Button type="submit" loading={saving} disabled={!!problem} className="mt-4 w-full py-2.5!">Save invoice</Button>
            {problem && <p className="mt-2 text-center text-xs text-slate-500">{problem}</p>}
          </Card>
        </form>
      )}
      <ConfirmDialog open={clearing} title="Clear this bill?" message="The customer, products and payment typed here are removed. Nothing has been saved yet." confirmLabel="Clear bill" danger onConfirm={clear} onClose={() => setClearing(false)} />
    </div>
  );
}

const Small = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block"><span className="mb-0.5 block text-xs text-slate-500">{label}</span>{children}</label>
);
const Line = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex justify-between gap-3"><dt className="text-slate-600">{label}</dt><dd>{value}</dd></div>
);

/** Product type → its products, searched by part code, name, brand or model; phones are picked by IMEI. */
function ProductFinder({ branchId, items, onAdd }: { branchId: string; items: Item[]; onAdd: (p: SalesBillingProduct, phone: Phone | null) => void }) {
  const [category, setCategory] = useState<SalesCategory>('MOBILE');
  const [search, setSearch] = useState('');
  const [imei, setImei] = useState('');
  const [openId, setOpenId] = useState<string>();
  const { data, isLoading } = useSales<SalesBillingProduct[]>('billing/products', { branchId, category, search });
  const onBill = (id: string) => items.some((i) => i.phone?.id === id);

  // A full IMEI, typed or scanned, adds that phone at once.
  const addRef = useRef(onAdd);
  addRef.current = onAdd;
  useEffect(() => {
    if (imei.length !== 15) return;
    let stale = false;
    void api
      .get<SalesBillingProduct[]>(`/sales/billing/products?${toQueryString({ branchId, category: 'MOBILE', search: imei })}`)
      .then((found) => {
        if (stale) return;
        const product = found.find((p) => p.phones.some((u) => u.imei1 === imei || u.imei2 === imei));
        const phone = product?.phones.find((u) => u.imei1 === imei || u.imei2 === imei);
        if (product && phone) (addRef.current(product, phone), setImei(''));
        else toast.error(`IMEI ${imei} is not in stock at this branch`);
      })
      .catch((e: Error) => !stale && toast.error(e.message));
    return () => { stale = true; };
  }, [imei, branchId]);

  return (
    <Card title="Find product" icon={Search}>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs label="Product type" value={category} onChange={(c) => (setCategory(c), setOpenId(undefined))} options={SALES_CATEGORIES.map((c) => ({ value: c, label: SALES_CATEGORY_LABELS[c] }))} />
        <SearchInput onSearch={setSearch} placeholder="Part code, name, brand or model" className="max-sm:w-full!" />
        {category === 'MOBILE' && <div className="w-64 max-sm:w-full"><ImeiInput value={imei} onChange={(e) => setImei(e.target.value)} placeholder="Or scan / type IMEI" aria-label="IMEI" /></div>}
      </div>
      <ul className="mt-3 max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
        {isLoading && <li className="p-4 text-center text-sm text-slate-500">Loading…</li>}
        {data?.length === 0 && <li className="p-4 text-center text-sm text-slate-500">No {SALES_CATEGORY_LABELS[category].toLowerCase()} found{search && ` for “${search}”`}.</li>}
        {data?.map((p) => {
          const open = openId === p.id;
          const phone = isPhone(p);
          return (
            <li key={p.id}>
              <button
                type="button"
                disabled={p.stock === 0}
                aria-expanded={phone ? open : undefined}
                onClick={() => (phone ? setOpenId(open ? undefined : p.id) : onAdd(p, null))}
                className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors duration-150 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p.name} {p.condition === 'USED' && <Badge tone="blue">Second-hand</Badge>}</span>
                  <span className="block truncate text-xs text-slate-500"><span className="font-mono">{p.code}</span>{productInfo(p) && ` · ${productInfo(p)}`}</span>
                </span>
                <StockCount stock={p.stock} low={p.reorderLevel} />
                <span className="w-24 text-right font-semibold">{p.sellingPrice ? formatCurrency(p.sellingPrice) : '—'}</span>
                {!phone && <Plus className="size-4 text-brand-600" aria-label="Add" />}
              </button>
              {phone && open && (
                <ul className="flex flex-wrap gap-2 bg-slate-50 px-3 py-2">
                  {p.phones.map((u) => (
                    <li key={u.id}>
                      <button type="button" disabled={onBill(u.id)} onClick={() => onAdd(p, u)} className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs transition hover:border-brand-500 hover:text-brand-700 active:scale-[0.97] disabled:opacity-50">
                        {u.imei1}
                        {u.sellingPrice !== p.sellingPrice && <span className="font-sans font-semibold">{u.sellingPrice ? formatCurrency(u.sellingPrice) : 'No rate'}</span>}
                        {onBill(u.id) ? <span className="font-sans">Added</span> : <Plus className="size-3.5" aria-hidden />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
