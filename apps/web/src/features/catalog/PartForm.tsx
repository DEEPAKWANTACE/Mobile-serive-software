import { useEffect, useId, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { partCreateSchema, type PartCategoryLink, type BrandDto, type ModelDto, type PartCreateData, type PartCreateInput, type PartCategoryDto, type PartDto } from '@msm/shared';
import { Combobox } from '@/components/ui/Combobox';
import { Field, inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { SuggestInput } from '@/components/ui/SuggestInput';
import { useServiceList } from '@/features/masters/useServiceList';
import { api } from '@/lib/api-client';
import { toQueryString, useOptions, useSave } from '@/lib/crud';
import { handleFormError } from '@/lib/form-errors';
import { focusNextField } from '@/lib/enter-to-next';

const COLOURS = ['Black', 'White', 'Blue', 'Green', 'Gold', 'Silver', 'Grey', 'Red', 'Purple', 'Pink', 'Yellow', 'Orange'];

/** Add or edit a spare part (used by the Parts Catalogue). */
export function PartForm({ part, branchId: scopeBranch, scope, defaults, stockBranchId, onDone }: {
  part?: PartDto;
  branchId: string | null;
  scope: { scope: string; branchId?: string };
  /** Brand and model to start a new part with (Parts Catalogue). */
  defaults?: { brandId: string | null; deviceModelId: string | null };
  /** Branch whose shelf the opening stock of a new part goes to; blank = none picked yet. */
  stockBranchId?: string;
  onDone: () => void;
}) {
  const save = useSave<PartCreateData, PartDto>('parts');
  const warranties = useServiceList('PART_WARRANTY', part?.warranty);
  const { items: brands } = useOptions<BrandDto>('brands', scope);
  const { register, handleSubmit, watch, setValue, getValues, setError, reset, setFocus, formState: { errors } } = useForm<PartCreateInput, unknown, PartCreateData>({
    resolver: zodResolver(partCreateSchema),
    defaultValues: {
      code: part?.code ?? '',
      name: part?.name ?? '',
      color: part?.color ?? '',
      branchId: scopeBranch,
      sellingPrice: part?.sellingPrice ?? ('' as unknown as number),
      branchSalePrice: part?.branchSalePrice ?? ('' as unknown as number),
      costPrice: part?.costPrice ?? ('' as unknown as number),
      reorderLevel: part?.reorderLevel ?? 1,
      warranty: (part?.warranty ?? '') as PartCreateInput['warranty'],
      openingStock: '',
    },
  });
  // Every phone the part fits (none = any phone). Starts with the catalogue's brand / model for a new part.
  type Fit = { brandId: string; deviceModelId: string | null; brandName?: string; modelName?: string };
  const [fits, setFits] = useState<Fit[]>(() =>
    part
      ? part.fits.map((f) => ({ brandId: f.brand.id, deviceModelId: f.model?.id ?? null, brandName: f.brand.name, modelName: f.model?.name }))
      : defaults?.brandId ? [{ brandId: defaults.brandId, deviceModelId: defaults.deviceModelId }] : [],
  );
  const [focusModelIdx, setFocusModelIdx] = useState<number | null>(null);
  // With none yet, one blank row is shown so the first phone needs no "Add" click; it only counts once filled in.
  const blankFit: Fit = { brandId: '', deviceModelId: null };
  const shownFits = fits.length ? fits : [blankFit];
  const setFit = (i: number, f: Fit) => setFits((cur) => (cur.length ? cur : [blankFit]).map((x, j) => (j === i ? f : x)));
  // Every category the part is listed under (none is fine). The first one is its main category.
  const [links, setLinks] = useState<PartCategoryLink[]>(() => part?.categories ?? []);
  const blankLink: PartCategoryLink = { category: '', subcategory: null };
  const shownLinks = links.length ? links : [blankLink];
  const setLink = (i: number, l: PartCategoryLink) => setLinks((cur) => (cur.length ? cur : [blankLink]).map((x, j) => (j === i ? l : x)));
  const cats = useQuery({ queryKey: ['part-categories', scope], queryFn: () => api.get<PartCategoryDto[]>(`/parts/categories?${toQueryString({ ...scope, branchId: scopeBranch ?? undefined })}`) });
  const formId = useId();
  const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const catOptions = (cats.data ?? []).map((c) => c.name);
  const subOptionsOf = (category: string) => ((cats.data ?? []).find((c) => sameName(c.name, category))?.subcategories ?? []).map((s) => s.name);

  // New part: fill in the lowest free code (1, 2, 3 …); staff can still type their own.
  const nextCode = useQuery({ queryKey: ['parts', 'next-code'], queryFn: () => api.get<{ code: string }>('/parts/next-code'), enabled: !part, staleTime: 0 });
  useEffect(() => {
    if (!part && nextCode.data && !getValues('code')) setValue('code', nextCode.data.code);
  }, [part, nextCode.data, getValues, setValue]);

  // "Save & add another": after saving, the form stays open for the next part. Categories and phones are kept
  // (the next part is usually for the same phone); code, name, colour and rates are cleared.
  const [pending, setPending] = useState<'save' | 'add-another'>('save');
  const submit = (again: boolean) => handleSubmit((data) =>
    save.mutate(
      {
        id: part?.id,
        data: {
          ...data,
          ...(!part && { openingStockBranchId: stockBranchId || null }),
          categories: links.filter((l) => l.category.trim()),
          fits: fits.filter((f) => f.brandId).map((f) => ({ brandId: f.brandId, deviceModelId: f.deviceModelId })),
        },
      },
      {
        onSuccess: (saved) => {
          const entered = (data.code ?? '').trim().toUpperCase();
          const bumped = !part && entered && saved.code !== entered ? ` (code ${entered} existed, saved as ${saved.code})` : !part && !entered ? ` (code ${saved.code})` : '';
          toast.success(part ? 'Part updated' : `${data.openingStock ? `Part added with ${data.openingStock} in stock` : 'Part added'}${bumped}`);
          if (!again) return onDone();
          reset({ code: '', name: '', color: '', branchId: scopeBranch, sellingPrice: '' as unknown as number, branchSalePrice: '' as unknown as number, costPrice: '' as unknown as number, reorderLevel: 1, warranty: '' as PartCreateInput['warranty'], openingStock: '' });
          void nextCode.refetch().then((r) => {
            if (r.data && !getValues('code')) setValue('code', r.data.code);
          });
          setTimeout(() => setFocus('name'), 0);
        },
        onError: (err) => handleFormError(err, setError),
      },
    ),
  );
  const saveAs = (again: boolean) => (e?: React.FormEvent) => {
    setPending(again ? 'add-another' : 'save');
    return submit(again)(e);
  };

  const removeLink = (i: number) => setLinks((cur) => cur.filter((_, j) => j !== i));
  const removeFit = (i: number) => setFits((cur) => cur.filter((_, j) => j !== i));
  const fitNames = (i: number) => ({ brand: i ? `Brand ${i + 1}` : 'Brand', model: i ? `Model ${i + 1}` : 'Model' });

  return (
    <form onSubmit={saveAs(!part)} className="grid grid-cols-1 items-start gap-x-4 gap-y-3 sm:grid-cols-3">
      <Field label="Part code" error={errors.code?.message} hint={part ? 'Short code staff will type' : 'Next free number; if taken, tries the next 10'}>
        <input {...register('code')} className={`${inputClass} font-mono uppercase`} placeholder={nextCode.isLoading ? 'Loading…' : 'Auto'} />
      </Field>
      {shownLinks.map((l, i) => (
        <CategoryFields
          key={i}
          id={`${formId}-sub-${i}`}
          index={i}
          link={l}
          categories={catOptions}
          subcategoriesOf={subOptionsOf}
          autoFocus={i === 0 && !part}
          onChange={(next) => setLink(i, next)}
          onRemove={shownLinks.length > 1 ? () => removeLink(i) : undefined}
        />
      ))}
      <AddRow label="Add another category" hint="A part can be in several" onClick={() => setLinks((cur) => [...(cur.length ? cur : [blankLink]), blankLink])} />

      <FitFields names={fitNames(0)} fit={shownFits[0]!} brands={brands} onChange={(next) => setFit(0, next)} onRemove={shownFits.length > 1 ? () => removeFit(0) : undefined} />
      <Field label="Colour" error={errors.color?.message}>
        <SuggestInput
          value={watch('color') ?? ''}
          onChange={(v) => setValue('color', v, { shouldDirty: true, shouldValidate: !!errors.color })}
          options={COLOURS.map((value) => ({ value }))}
          placeholder="Pick or type a colour"
          aria-label="Colour"
        />
      </Field>
      {shownFits.slice(1).map((f, j) => (
        <FitFields
          key={j + 1}
          extra
          names={fitNames(j + 1)}
          fit={f}
          brands={brands}
          autoFocusModel={focusModelIdx === j + 1}
          onFocusedModel={() => setFocusModelIdx(null)}
          onChange={(next) => setFit(j + 1, next)}
          onRemove={() => removeFit(j + 1)}
        />
      ))}
      <AddRow
        label="Add another brand / model"
        hint="Keep “Any phone” if it fits every phone"
        onClick={() => {
          const base = fits.length ? fits : [blankFit];
          const last = base[base.length - 1]!;
          setFits([...base, { brandId: last.brandId, brandName: last.brandName, deviceModelId: null }]);
          if (last.brandId) setFocusModelIdx(base.length);
        }}
      />
      {errors.deviceModelId?.message && <p className="text-xs text-red-600 sm:col-span-3">{errors.deviceModelId.message}</p>}

      <Field label="Part name" required error={errors.name?.message}>
        <input {...register('name')} {...(part && { 'data-autofocus': true })} className={inputClass} placeholder="e.g. Charging board OG" />
      </Field>
      <Field label="Warranty" error={errors.warranty?.message}>
        <select {...register('warranty')} className={inputClass}>
          <option value="">Not set</option>
          {warranties.map((w) => <option key={w} value={w}>{w}</option>)}
        </select>
      </Field>
      <Field label="Purchase Rate (₹)" error={errors.costPrice?.message} hint="Actual purchase cost">
        <input {...register('costPrice')} inputMode="decimal" className={inputClass} />
      </Field>

      <Field label="Branch Sale Rate (₹)" error={errors.branchSalePrice?.message} hint="Main Store to branches">
        <input {...register('branchSalePrice')} inputMode="decimal" className={inputClass} />
      </Field>
      <Field label="Customer Sale Rate (₹)" required error={errors.sellingPrice?.message} hint="Final rate to the customer">
        <input {...register('sellingPrice')} inputMode="decimal" className={inputClass} />
      </Field>
      {!part && (
        <Field
          label="Opening stock"
          error={errors.openingStock?.message}
          hint={!stockBranchId ? 'Pick a branch on the page first' : 'Pieces you have right now'}
        >
          <input {...register('openingStock')} type="number" min={0} disabled={!stockBranchId} placeholder="0" className={inputClass} />
        </Field>
      )}
      <Field label="Low-stock alert at" error={errors.reorderLevel?.message}>
        <input {...register('reorderLevel')} type="number" min={0} className={inputClass} />
      </Field>
      <div className="sm:col-span-3">
        <FormActions
          onCancel={onDone}
          loading={save.isPending}
          pending={pending}
          // New part: Enter on the last field saves it and starts the next one for the same category and phone.
          enterAddsAnother={part ? undefined : { onSave: () => void saveAs(false)(), hint: 'Add another keeps the same category, sub-category, brand and model' }}
        />
      </div>
    </form>
  );
}

function AddRow({ label, hint, onClick }: { label: string; hint: string; onClick: () => void }) {
  return (
    <div className="-mt-1 flex flex-wrap items-center gap-x-2 sm:col-span-3">
      <button type="button" onClick={onClick} className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline">
        <Plus className="size-4" aria-hidden /> {label}
      </button>
      <span className="text-xs text-slate-500">{hint}</span>
    </div>
  );
}

const labelClass = 'mb-1 block text-sm font-medium text-slate-700';

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title="Remove" className="shrink-0 rounded-full p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600 active:scale-90">
      <X className="size-4" aria-hidden />
    </button>
  );
}

/** One category the part is listed under, and its subcategory: two cells of the form grid. */
function CategoryFields({ id, index, link, categories, subcategoriesOf, autoFocus, onChange, onRemove }: {
  /** Id of the subcategory list. */
  id: string;
  index: number;
  link: PartCategoryLink;
  categories: string[];
  subcategoriesOf: (category: string) => string[];
  autoFocus?: boolean;
  onChange: (l: PartCategoryLink) => void;
  onRemove?: () => void;
}) {
  const has = (list: string[], name: string) => list.some((x) => x.trim().toLowerCase() === name.trim().toLowerCase());
  const subs = subcategoriesOf(link.category);
  const no = index ? ` ${index + 1}` : '';
  return (
    <>
      <label className={`block ${index ? 'sm:col-start-2' : ''}`}>
        <span className={labelClass}>Category{no}</span>
        <select
          value={link.category}
          {...(autoFocus && { 'data-autofocus': true })}
          onChange={(e) => {
            const category = e.target.value;
            const from = e.currentTarget;
            onChange({ category, subcategory: null });
            if (!category) return;
            // Next step: its subcategory list opens; with no subcategories, move on to the next field.
            setTimeout(() => {
              const sub = document.getElementById(id) as HTMLSelectElement | null;
              if (sub && subcategoriesOf(category).length) {
                sub.focus();
                try {
                  sub.showPicker();
                } catch {
                  /* older browsers: focus is enough */
                }
              } else focusNextField(from);
            }, 0);
          }}
          className={inputClass}
        >
          <option value="">Pick a category</option>
          {link.category && !has(categories, link.category) && <option value={link.category}>{link.category}</option>}
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
      <div>
        <label htmlFor={id} className={labelClass}>Sub-category{no}</label>
        <div className="flex items-center gap-1">
          <select id={id} value={link.subcategory ?? ''} onChange={(e) => onChange({ ...link, subcategory: e.target.value || null })} disabled={!subs.length && !link.subcategory} className={inputClass}>
            <option value="">{!link.category ? 'Pick a category first' : 'No sub-category'}</option>
            {link.subcategory && !has(subs, link.subcategory) && <option value={link.subcategory}>{link.subcategory}</option>}
            {subs.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          {onRemove && <RemoveButton label={`Remove category ${index + 1}`} onClick={onRemove} />}
        </div>
      </div>
    </>
  );
}

/** One phone the part fits, as two cells of the form grid: brand (type to search) and model (blank = any model). */
function FitFields({ names, fit, brands, extra, autoFocusModel, onFocusedModel, onChange, onRemove }: {
  names: { brand: string; model: string };
  fit: { brandId: string; deviceModelId: string | null; brandName?: string; modelName?: string };
  brands: BrandDto[];
  /** A second, third … phone: starts on its own line. */
  extra?: boolean;
  autoFocusModel?: boolean;
  onFocusedModel?: () => void;
  onChange: (f: { brandId: string; deviceModelId: string | null }) => void;
  onRemove?: () => void;
}) {
  const modelRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!autoFocusModel || !fit.brandId) return;
    const id = setTimeout(() => {
      modelRef.current?.focus();
      onFocusedModel?.();
    }, 0);
    return () => clearTimeout(id);
  }, [autoFocusModel, fit.brandId, onFocusedModel]);
  const { items: models } = useOptions<ModelDto>('models', { brandId: fit.brandId }, { enabled: !!fit.brandId });
  const brandOptions = [{ value: '', label: 'Any phone' }, ...brands.map((b) => ({ value: b.id, label: b.name }))];
  if (fit.brandId && !brands.some((b) => b.id === fit.brandId)) brandOptions.push({ value: fit.brandId, label: fit.brandName ?? 'Selected brand' });
  const modelOptions = [{ value: '', label: 'Any model of this brand' }, ...(fit.brandId ? models : []).map((m) => ({ value: m.id, label: m.name }))];
  if (fit.deviceModelId && !models.some((m) => m.id === fit.deviceModelId)) modelOptions.push({ value: fit.deviceModelId, label: fit.modelName ?? 'Selected model' });
  return (
    <>
      <div className={extra ? 'sm:col-start-1' : ''}>
        <span className={labelClass}>{names.brand}</span>
        <Combobox
          value={fit.brandId}
          onChange={(v) => {
            onChange({ brandId: v, deviceModelId: null });
            // Next step: the model list of this brand opens.
            if (v) setTimeout(() => modelRef.current?.focus(), 0);
          }}
          placeholder="Type brand, e.g. Vivo"
          options={brandOptions}
        />
      </div>
      <div>
        <span className={labelClass}>{names.model}</span>
        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1">
            <Combobox
              value={fit.deviceModelId ?? ''}
              onChange={(v) => onChange({ brandId: fit.brandId, deviceModelId: v || null })}
              inputRef={modelRef}
              disabled={!fit.brandId}
              placeholder={fit.brandId ? 'Any model · type to pick one' : 'Pick a brand first'}
              emptyText="Model not found"
              options={fit.brandId ? modelOptions : []}
            />
          </div>
          {onRemove && <RemoveButton label={`Remove ${names.brand}`} onClick={onRemove} />}
        </div>
      </div>
    </>
  );
}
