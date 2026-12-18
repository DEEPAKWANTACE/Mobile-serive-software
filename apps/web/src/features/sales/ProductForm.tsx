import { useState } from 'react';
import { SALES_CATEGORIES, SALES_CATEGORY_LABELS, SALES_CONDITION_LABELS, SALES_CONDITIONS, type SalesCategory, type SalesProductDto, type SalesSettingsDto, type SalesSubcategoryDto } from '@msm/shared';
import { Field, inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { SuggestInput } from '@/components/ui/SuggestInput';
import { api } from '@/lib/api-client';
import { Switch, useSales, useSalesSave } from './common';

const FIELDS = ['code', 'name', 'category', 'subcategoryId', 'brand', 'model', 'color', 'hsnCode', 'gstRate', 'sellingPrice', 'warranty', 'reorderLevel'];

/** Add or edit a Sales product. GST %, HSN and warranty start from the category's defaults in Sales Settings. */
export function ProductForm({ product, category: initial = 'MOBILE', onDone, onCancel }: {
  product?: SalesProductDto; category?: SalesCategory; onDone: (p: SalesProductDto | undefined) => void; onCancel: () => void;
}) {
  const { data: settings } = useSales<SalesSettingsDto>('settings');
  if (!product && !settings) return <p className="p-6 text-center text-sm text-slate-500">Loading…</p>;
  return <Form product={product} initial={initial} settings={settings} onDone={onDone} onCancel={onCancel} />;
}

function Form({ product, initial, settings, onDone, onCancel }: {
  product?: SalesProductDto; initial: SalesCategory; settings?: SalesSettingsDto; onDone: (p: SalesProductDto | undefined) => void; onCancel: () => void;
}) {
  const { data: subcategories } = useSales<SalesSubcategoryDto[]>('subcategories');
  const { data: names } = useSales<{ brands: string[]; models: { brand: string; model: string }[] }>('products/names');
  const defaultsOf = (c: SalesCategory) => {
    const d = settings?.categoryDefaults[c];
    return { hsnCode: d?.hsnCode ?? '', gstRate: String(d?.gstRate ?? 0), warranty: d?.warranty ?? '' };
  };
  const [v, setV] = useState(() =>
    product
      ? {
          code: product.code, name: product.name, category: product.category, subcategoryId: product.subcategory?.id ?? '', brand: product.brand ?? '', model: product.model ?? '', color: product.color ?? '', condition: product.condition,
          hsnCode: product.hsnCode ?? '', gstRate: String(product.gstRate), taxInclusive: product.taxInclusive, sellingPrice: String(product.sellingPrice), warranty: product.warranty ?? '', reorderLevel: String(product.reorderLevel),
        }
      : { code: '', name: '', category: initial, subcategoryId: '', brand: '', model: '', color: '', condition: 'NEW' as const, ...defaultsOf(initial), taxInclusive: settings?.taxInclusive ?? true, sellingPrice: '', reorderLevel: '1' },
  );
  const set = (patch: Partial<typeof v>) => setV((x) => ({ ...x, ...patch }) as typeof v);
  const { save, saving, errors } = useSalesSave(
    () => {
      const body = { ...v, subcategoryId: v.subcategoryId || null, sellingPrice: v.sellingPrice || 0 };
      return product ? api.patch<undefined>(`/sales/products/${product.id}`, body) : api.post<SalesProductDto>('/sales/products', body);
    },
    { success: product ? 'Product updated' : (r) => `${r!.name} added (${r!.code})`, onDone: (r) => onDone(r), fields: FIELDS },
  );
  const text = (k: 'code' | 'name' | 'color' | 'hsnCode' | 'gstRate' | 'sellingPrice' | 'warranty' | 'reorderLevel', props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input value={v[k]} onChange={(e) => set({ [k]: e.target.value })} aria-invalid={!!errors[k] || undefined} className={inputClass} {...props} />
  );
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Category" required error={errors.category}>
          <select value={v.category} onChange={(e) => { const category = e.target.value as SalesCategory; set({ category, subcategoryId: '', ...(!product && defaultsOf(category)) }); }} className={inputClass}>
            {SALES_CATEGORIES.map((c) => <option key={c} value={c}>{SALES_CATEGORY_LABELS[c]}</option>)}
          </select>
        </Field>
        <Field label="Subcategory" error={errors.subcategoryId} hint="Manage them in the Subcategories tab of Products & Stock">
          <select value={v.subcategoryId} onChange={(e) => set({ subcategoryId: e.target.value })} className={inputClass}>
            <option value="">None</option>
            {subcategories?.filter((s) => s.category === v.category && (s.isActive || s.id === v.subcategoryId)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Part code" error={errors.code} hint={product ? undefined : 'Blank = next free code'}>{text('code', { maxLength: 30, className: `${inputClass} font-mono uppercase` })}</Field>
        <Field label="Product name" required error={errors.name} className="sm:col-span-2">{text('name', { maxLength: 120, placeholder: 'e.g. Vivo Y20 4/64 GB' })}</Field>
        <Field label="Condition">
          <select value={v.condition} onChange={(e) => set({ condition: e.target.value as typeof v.condition })} className={inputClass}>
            {SALES_CONDITIONS.map((c) => <option key={c} value={c}>{SALES_CONDITION_LABELS[c]}</option>)}
          </select>
        </Field>
        <Field label="Brand" error={errors.brand}><SuggestInput value={v.brand} onChange={(brand) => set({ brand })} options={(names?.brands ?? []).map((value) => ({ value }))} /></Field>
        <Field label="Model" error={errors.model}><SuggestInput value={v.model} onChange={(model) => set({ model })} options={(names?.models ?? []).filter((m) => !v.brand || m.brand.toLowerCase() === v.brand.toLowerCase()).map((m) => ({ value: m.model }))} /></Field>
        <Field label="Colour" error={errors.color}>{text('color', { maxLength: 40 })}</Field>
        <Field label="Selling rate (₹)" required error={errors.sellingPrice}>{text('sellingPrice', { inputMode: 'decimal' })}</Field>
        <Field label="GST %" required error={errors.gstRate}>{text('gstRate', { inputMode: 'decimal' })}</Field>
        <Field label="HSN code" error={errors.hsnCode}>{text('hsnCode', { inputMode: 'numeric', maxLength: 8 })}</Field>
        <Field label="Warranty" error={errors.warranty} hint="Printed on the invoice">{text('warranty', { maxLength: 60, placeholder: 'e.g. 1 year' })}</Field>
        <Field label="Low stock at" error={errors.reorderLevel}>{text('reorderLevel', { inputMode: 'numeric' })}</Field>
        <div className="self-center"><Switch checked={v.taxInclusive} onChange={(taxInclusive) => set({ taxInclusive })} label="Selling rate includes GST" hint={v.taxInclusive ? 'GST is taken out of the rate' : 'GST is added on GST bills'} /></div>
      </div>
      <FormActions onCancel={onCancel} loading={saving} submitLabel={product ? 'Save' : 'Add product'} />
    </form>
  );
}
