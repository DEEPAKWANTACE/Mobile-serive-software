import { useState } from 'react';
import { ROLES, BLANK_CATEGORY_DEFAULT, SALES_OPTIONAL_PAY_MODES, SALES_PAY_MODE_LABELS, type SalesCategoryDto, type SalesSettingsDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field, inputClass } from '@/components/ui/Field';
import { PageHeader } from '@/components/ui/PageHeader';
import { useAuth } from '@/features/auth/auth-context';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { api } from '@/lib/api-client';
import { DEFAULT_NOTES } from './InvoiceSheet';
import { NeedBranch, Switch, useSalesCategories, useSalesSave, useSalesSettings } from './common';

/** Branch details on sales invoices and counter rules (Branch Manager), and department defaults (Super Admin). */
export function SalesSettingsPage() {
  const { user } = useAuth();
  const { branchId, picker, needsBranch } = useStoreBranch();
  const { data } = useSalesSettings(branchId);
  const { active: categories } = useSalesCategories();
  return (
    <div className="max-w-4xl">
      <PageHeader title="Sales Settings" description="Invoice details, counter rules, GST and warranty" actions={picker} />
      <div className="space-y-5">
        {needsBranch ? <NeedBranch /> : data?.branch && <BranchForm key={branchId} data={data.branch} />}
        {data && user?.role === ROLES.SUPER_ADMIN && categories.length > 0 && <DepartmentForm data={data} categories={categories} />}
      </div>
    </div>
  );
}

const TEXT = ['shopName', 'gstin', 'address', 'phone', 'email', 'invoiceTerms', 'gstPrefix', 'billPrefix'] as const;

function BranchForm({ data }: { data: NonNullable<SalesSettingsDto['branch']> }) {
  const [v, setV] = useState(() => ({ ...Object.fromEntries(TEXT.map((k) => [k, data[k] ?? ''])) as Record<(typeof TEXT)[number], string>, maxDiscountPercent: String(data.maxDiscountPercent), counterCanEditRate: data.counterCanEditRate, counterCanReturn: data.counterCanReturn }));
  const { save, saving, errors } = useSalesSave(() => api.put('/sales/settings/branch', { ...v, branchId: data.branchId }), { success: 'Branch settings saved', fields: [...TEXT, 'maxDiscountPercent'] });
  const text = (k: (typeof TEXT)[number], label: string, hint: string | undefined, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label} error={errors[k]} hint={hint}><input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} className={inputClass} {...props} /></Field>
  );
  const fallback = (value: string | null) => (value ? `Blank = ${value}` : undefined);
  const e = data.effective;
  return (
    <form onSubmit={(ev) => (ev.preventDefault(), save())}>
      <Card title="This branch" subtitle="Printed on its sales invoices">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {text('shopName', 'Shop name', v.shopName ? undefined : fallback(e.name), { maxLength: 100 })}
          {text('gstin', 'GSTIN', v.gstin ? undefined : (data.needsGstin ? 'Needed before anything in Sales can be changed' : undefined), { required: data.needsGstin, maxLength: 15, className: `${inputClass} font-mono uppercase` })}
          {text('address', 'Address', v.address ? undefined : fallback(e.address), { maxLength: 300 })}
          {text('phone', 'Phone', v.phone ? undefined : fallback(e.phone), { maxLength: 30 })}
          {text('email', 'Email', v.email ? undefined : fallback(e.email), { maxLength: 150 })}
          <div />
          {text('gstPrefix', 'GST bill prefix', `Next number: ${data.nextGstNumber}`, { maxLength: 6, className: `${inputClass} uppercase` })}
          {text('billPrefix', 'Non-GST bill prefix', `Next number: ${data.nextBillNumber}`, { maxLength: 6, className: `${inputClass} uppercase` })}
          <Field label="Terms & conditions on sales invoices" error={errors.invoiceTerms} className="sm:col-span-2"><textarea value={v.invoiceTerms} onChange={(ev) => setV({ ...v, invoiceTerms: ev.target.value })} rows={4} maxLength={1500} className={inputClass} /></Field>
        </div>
        <div className="mt-5 grid grid-cols-1 gap-4 border-t border-slate-200 pt-5 sm:grid-cols-2">
          <Field label="Counter can reduce the price by up to (%)" error={errors.maxDiscountPercent} hint="CCO and Sales Operator. Lower rate and discount together. Managers have no limit."><input value={v.maxDiscountPercent} onChange={(ev) => setV({ ...v, maxDiscountPercent: ev.target.value })} inputMode="decimal" className={`${inputClass} w-28!`} /></Field>
          <div className="space-y-3 self-center">
            <Switch checked={v.counterCanEditRate} onChange={(counterCanEditRate) => setV({ ...v, counterCanEditRate })} label="Counter can change the selling rate" />
            <Switch checked={v.counterCanReturn} onChange={(counterCanReturn) => setV({ ...v, counterCanReturn })} label="Counter can take returns" hint="Cancelling an invoice always needs the Branch Manager" />
          </div>
        </div>
        <div className="mt-5 flex justify-end"><Button type="submit" loading={saving}>Save branch settings</Button></div>
      </Card>
    </form>
  );
}

function DepartmentForm({ data, categories }: { data: SalesSettingsDto; categories: SalesCategoryDto[] }) {
  const savedOf = (c: string) => data.categoryDefaults[c] ?? BLANK_CATEGORY_DEFAULT;
  const [v, setV] = useState(() => ({
    costMethod: data.costMethod, taxInclusive: data.taxInclusive, payModesOff: data.payModesOff, invoiceNotes: data.invoiceNotes ?? DEFAULT_NOTES.join('\n'),
    categoryDefaults: Object.fromEntries(categories.map(({ key: c }) => { const d = savedOf(c); return [c, { gstRate: String(d.gstRate), hsnCode: d.hsnCode ?? '', warranty: d.warranty ?? '', warrantyTerms: d.warrantyTerms ?? '' }]; })) as Record<string, { gstRate: string; hsnCode: string; warranty: string; warrantyTerms: string }>,
  }));
  const [keepRates, setKeepRates] = useState<string[]>([]);
  const rateChanged = (c: string) => v.categoryDefaults[c]!.gstRate.trim() !== '' && Number(v.categoryDefaults[c]!.gstRate) !== savedOf(c).gstRate;
  const { save, saving } = useSalesSave(
    () => api.put<{ productsUpdated: number }>('/sales/settings', { ...v, updateProducts: Object.keys(v.categoryDefaults).filter((c) => rateChanged(c) && !keepRates.includes(c)) }),
    { success: (r) => (r.productsUpdated ? `Department settings saved. GST % changed on ${r.productsUpdated} product${r.productsUpdated === 1 ? '' : 's'}` : 'Department settings saved') },
  );
  const set = (c: string, patch: Partial<(typeof v)['categoryDefaults'][string]>) => setV({ ...v, categoryDefaults: { ...v.categoryDefaults, [c]: { ...v.categoryDefaults[c]!, ...patch } } });
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())}>
      <Card title="All branches" subtitle="GST rates, defaults for new products, and how profit is worked out">
        <div className="space-y-5">
          {categories.map(({ key: c, name }) => {
            const d = v.categoryDefaults[c]!;
            return (
              <fieldset key={c} className="rounded-lg border border-slate-200 p-4">
                <legend className="px-1 font-medium">{name}</legend>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Field label="GST %"><input required value={d.gstRate} onChange={(e) => set(c, { gstRate: e.target.value })} inputMode="decimal" className={inputClass} /></Field>
                  <Field label="HSN code"><input value={d.hsnCode} onChange={(e) => set(c, { hsnCode: e.target.value })} inputMode="numeric" maxLength={8} className={inputClass} /></Field>
                  <Field label="Warranty" className="col-span-2"><input value={d.warranty} onChange={(e) => set(c, { warranty: e.target.value })} maxLength={60} placeholder="e.g. 1 year" className={inputClass} /></Field>
                  <Field label="Warranty terms" hint="Printed on invoices that have such a product with warranty" className="col-span-2 sm:col-span-4"><textarea value={d.warrantyTerms} onChange={(e) => set(c, { warrantyTerms: e.target.value })} rows={2} maxLength={1000} className={inputClass} /></Field>
                </div>
                {rateChanged(c) && (
                  <div className="mt-4 rounded-md bg-amber-50 p-3">
                    <Switch
                      checked={!keepRates.includes(c)}
                      onChange={(on) => setKeepRates((k) => (on ? k.filter((x) => x !== c) : [...k, c]))}
                      label={`Also change existing products from ${savedOf(c).gstRate}% to ${d.gstRate}%`}
                      hint="Products with a different GST % keep theirs. Bills already made do not change."
                    />
                  </div>
                )}
              </fieldset>
            );
          })}
          <fieldset className="text-sm">
            <legend className="mb-2 font-medium">Payment modes offered on bills</legend>
            <div className="flex flex-wrap gap-x-8 gap-y-3">
              {SALES_OPTIONAL_PAY_MODES.map((m) => <Switch key={m} checked={!v.payModesOff.includes(m)} onChange={(on) => setV({ ...v, payModesOff: on ? v.payModesOff.filter((x) => x !== m) : [...v.payModesOff, m] })} label={SALES_PAY_MODE_LABELS[m]} />)}
            </div>
            <p className="mt-2 text-xs text-slate-500">Cash and return credit are always there.</p>
          </fieldset>
          <Field label="Notes at the bottom of invoices" hint="One per line. A branch with its own terms prints those instead"><textarea value={v.invoiceNotes} onChange={(e) => setV({ ...v, invoiceNotes: e.target.value })} rows={4} maxLength={1500} className={inputClass} /></Field>
          <Switch checked={v.taxInclusive} onChange={(taxInclusive) => setV({ ...v, taxInclusive })} label="New products: selling rate includes GST" hint="Can be changed for each product" />
          <fieldset className="text-sm">
            <legend className="mb-2 font-medium">Purchase cost for profit (products counted by quantity)</legend>
            {([['LATEST', 'Newest purchase rate', 'When a new rate comes, it replaces the old one'], ['AVERAGE', 'Average of the stock', 'Old and new rates are averaged']] as const).map(([value, label, hint]) => (
              <label key={value} className="mb-2 flex cursor-pointer items-start gap-2"><input type="radio" name="costMethod" checked={v.costMethod === value} onChange={() => setV({ ...v, costMethod: value })} className="mt-1 accent-brand-600" /><span>{label}<span className="block text-xs text-slate-500">{hint}</span></span></label>
            ))}
            <p className="text-xs text-slate-500">Products tracked by IMEI always use the cost of each piece.</p>
          </fieldset>
        </div>
        <div className="mt-5 flex justify-end"><Button type="submit" loading={saving}>Save department settings</Button></div>
      </Card>
    </form>
  );
}
