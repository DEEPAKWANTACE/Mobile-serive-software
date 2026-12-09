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
import { api } from '@/lib/api-client';
import { toQueryString, useOptions, useSave } from '@/lib/crud';
import { handleFormError } from '@/lib/form-errors';
import { focusNextField } from '@/lib/enter-to-next';

const COLOURS = ['Black', 'White', 'Blue', 'Green', 'Gold', 'Silver', 'Grey', 'Red', 'Purple', 'Pink', 'Yellow', 'Orange'];

/** Add or edit a spare part (used by the Parts Catalogue). */
export function PartForm({ part, branchId: scopeBranch, scope, defaults, onDone }: {
  part?: PartDto;
  branchId: string | null;
  scope: { scope: string; branchId?: string };
  /** Brand and model to start a new part with (Parts Catalogue). */
  defaults?: { brandId: string | null; deviceModelId: string | null };
  onDone: () => void;
}) {
  const save = useSave<PartCreateData>('parts');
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
    },
  });
  // Every phone the part fits (none = any phone). Starts with the catalogue's brand / model for a new part.
  type Fit = { brandId: string; deviceModelId: string | null; brandName?: string; modelName?: string };
  const [fits, setFits] = useState<Fit[]>(() =>
    part
      ? part.fits.map((f) => ({ brandId: f.brand.id, deviceModelId: f.model?.id ?? null, brandName: f.brand.name, modelName: f.model?.name }))
      : defaults?.brandId ? [{ brandId: defaults.brandId, deviceModelId: defaults.deviceModelId }] : [],
  );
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
          categories: links.filter((l) => l.category.trim()),
          fits: fits.filter((f) => f.brandId).map((f) => ({ brandId: f.brandId, deviceModelId: f.deviceModelId })),
        },
      },
      {
        onSuccess: () => {
          toast.success(part ? 'Part updated' : 'Part added');
          if (!again) return onDone();
          reset({ code: '', name: '', color: '', branchId: scopeBranch, sellingPrice: '' as unknown as number, branchSalePrice: '' as unknown as number, costPrice: '' as unknown as number, reorderLevel: 1 });
          void nextCode.refetch().then((r) => {
            if (r.data && !getValues('code')) setValue('code', r.data.code);
          });
          setTimeout(() => setFocus('name'), 0);
        },
        onError: (err) => handleFormError(err, setError),
      },
    ),
  );
  const onSubmit = (e: React.FormEvent) => {
    setPending('save');
    return submit(false)(e);
  };
  const onSaveAndAdd = () => {
    setPending('add-another');
    void submit(true)();
  };

  return (
    <form onSubmit={onSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Part code" error={errors.code?.message} hint={part ? 'Short code staff will type' : 'Next free number is filled in; change it if you like'}>
        <input {...register('code')} className={`${inputClass} font-mono uppercase`} placeholder={nextCode.isLoading ? 'Loading…' : 'Auto'} />
      </Field>
      <Field label="Part name" required error={errors.name?.message}>
        <input {...register('name')} autoFocus className={inputClass} placeholder="e.g. Display – Galaxy S24 OG" />
      </Field>
      <div className="sm:col-span-2">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-sm font-medium text-slate-700">Categories</span>
          <span className="text-xs text-slate-500">Optional · a part can be in several · manage the list under Store → Part Categories</span>
        </div>
        <div className="space-y-2">
          {shownLinks.map((l, i) => {
            const subs = subOptionsOf(l.category);
            return (
              <div key={i} className="flex items-center gap-2">
                <select
                  value={l.category}
                  onChange={(e) => {
                    const category = e.target.value;
                    const from = e.currentTarget;
                    setLink(i, { category, subcategory: null });
                    if (!category) return;
                    // Next step: its subcategory list opens; with no subcategories, move on to the next field.
                    setTimeout(() => {
                      const sub = document.getElementById(`${formId}-sub-${i}`) as HTMLSelectElement | null;
                      if (sub && subOptionsOf(category).length) {
                        sub.focus();
                        try {
                          sub.showPicker();
                        } catch {
                          /* older browsers: focus is enough */
                        }
                      } else focusNextField(sub ?? from);
                    }, 0);
                  }}
                  aria-label={`Category ${i + 1}`}
                  className={inputClass}
                >
                  <option value="">Pick a category</option>
                  {l.category && !catOptions.some((c) => sameName(c, l.category)) && <option value={l.category}>{l.category}</option>}
                  {catOptions.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                {l.category && <select
                  id={`${formId}-sub-${i}`}
                  value={l.subcategory ?? ''}
                  onChange={(e) => setLink(i, { ...l, subcategory: e.target.value || null })}
                  aria-label={`Subcategory ${i + 1}`}
                  className={inputClass}
                >
                  <option value="">No subcategory</option>
                  {l.subcategory && !subs.some((s) => sameName(s, l.subcategory!)) && <option value={l.subcategory}>{l.subcategory}</option>}
                  {subs.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>}
                <button
                  type="button"
                  onClick={() => setLinks((cur) => cur.filter((_, j) => j !== i))}
                  disabled={!links.length}
                  aria-label={`Remove category ${i + 1}`}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-red-600 disabled:invisible"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => setLinks((cur) => [...(cur.length ? cur : [blankLink]), blankLink])}
          className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline"
        >
          <Plus className="size-4" aria-hidden /> Add category
        </button>
      </div>
      <Field label="Colour" error={errors.color?.message} hint="Optional, e.g. Black, Blue">
        <SuggestInput
          value={watch('color') ?? ''}
          onChange={(v) => setValue('color', v, { shouldDirty: true, shouldValidate: !!errors.color })}
          options={COLOURS.map((value) => ({ value }))}
          placeholder="Pick or type a colour"
          aria-label="Colour"
        />
      </Field>
      <div className="sm:col-span-2">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-sm font-medium text-slate-700">Fits these phones</span>
          <span className="text-xs text-slate-500">Optional · leave blank for any phone · model blank = any model of the brand</span>
        </div>
        <div className="space-y-2">
          {shownFits.map((f, i) => (
            <FitRow
              key={i}
              index={i}
              fit={f}
              brands={brands}
              onChange={(next) => setFit(i, next)}
              onRemove={fits.length ? () => setFits((cur) => cur.filter((_, j) => j !== i)) : undefined}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => setFits((cur) => [...(cur.length ? cur : [blankFit]), blankFit])}
          className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline"
        >
          <Plus className="size-4" aria-hidden /> Add brand / model
        </button>
        {errors.deviceModelId?.message && <p className="mt-1 text-xs text-red-600">{errors.deviceModelId.message}</p>}
      </div>
      <Field label="Customer Rate (₹)" required error={errors.sellingPrice?.message} hint="Final selling rate to customer">
        <input {...register('sellingPrice')} inputMode="decimal" className={inputClass} />
      </Field>
      <Field label="Branch Sale Rate (₹)" error={errors.branchSalePrice?.message} hint="Rate charged by Main Store to branches">
        <input {...register('branchSalePrice')} inputMode="decimal" className={inputClass} />
      </Field>
      <Field label="Purchase Rate (₹)" error={errors.costPrice?.message} hint="Actual purchase cost">
        <input {...register('costPrice')} inputMode="decimal" className={inputClass} />
      </Field>
      <Field label="Low-stock alert at" error={errors.reorderLevel?.message}>
        <input {...register('reorderLevel')} type="number" min={0} className={inputClass} />
      </Field>
      <div className="sm:col-span-2">
        <FormActions onCancel={onDone} loading={save.isPending} pending={pending} onSaveAndAdd={part ? undefined : onSaveAndAdd} />
      </div>
    </form>
  );
}

/** One phone the part fits: brand (type to search) and model of that brand (blank = any model). */
function FitRow({ index, fit, brands, onChange, onRemove }: {
  index: number;
  fit: { brandId: string; deviceModelId: string | null; brandName?: string; modelName?: string };
  brands: BrandDto[];
  onChange: (f: { brandId: string; deviceModelId: string | null }) => void;
  /** Omitted for the blank starter row (nothing to remove). */
  onRemove?: () => void;
}) {
  const modelRef = useRef<HTMLInputElement>(null);
  const { items: models } = useOptions<ModelDto>('models', { brandId: fit.brandId }, { enabled: !!fit.brandId });
  const brandOptions = brands.map((b) => ({ value: b.id, label: b.name }));
  if (fit.brandId && !brands.some((b) => b.id === fit.brandId)) brandOptions.unshift({ value: fit.brandId, label: fit.brandName ?? 'Selected brand' });
  const modelOptions = [{ value: '', label: 'Any model of this brand' }, ...models.map((m) => ({ value: m.id, label: m.name }))];
  if (fit.deviceModelId && !models.some((m) => m.id === fit.deviceModelId)) modelOptions.push({ value: fit.deviceModelId, label: fit.modelName ?? 'Selected model' });
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1" aria-label={`Brand ${index + 1}`}>
        <Combobox
          value={fit.brandId}
          onChange={(v) => {
            onChange({ brandId: v, deviceModelId: null });
            // Next step: the model list of this brand opens.
            if (v) setTimeout(() => modelRef.current?.focus(), 0);
          }} placeholder="Type brand, e.g. Samsung" options={brandOptions} />
      </div>
      {fit.brandId && <div className="min-w-0 flex-1" aria-label={`Model ${index + 1}`}>
        <Combobox
          value={fit.deviceModelId ?? ''}
          onChange={(v) => onChange({ brandId: fit.brandId, deviceModelId: v || null })}
          inputRef={modelRef}
          placeholder="Any model · type to pick one"
          emptyText="Model not found"
          options={modelOptions}
        />
      </div>}
      <button type="button" onClick={onRemove} disabled={!onRemove} aria-label={`Remove phone ${index + 1}`} title="Remove" className="rounded-full p-1.5 disabled:invisible text-slate-400 transition hover:bg-red-50 hover:text-red-600 active:scale-90">
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
