import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { partCreateSchema, type BrandDto, type ModelDto, type PartCreateData, type PartCreateInput, type PartCategoryDto, type PartDto } from '@msm/shared';
import { Field, inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { api } from '@/lib/api-client';
import { toQueryString, useOptions, useSave } from '@/lib/crud';
import { handleFormError } from '@/lib/form-errors';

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
  const { register, handleSubmit, watch, setValue, getValues, setError, formState: { errors } } = useForm<PartCreateInput, unknown, PartCreateData>({
    resolver: zodResolver(partCreateSchema),
    defaultValues: {
      code: part?.code ?? '',
      name: part?.name ?? '',
      category: part?.category ?? '',
      subcategory: part?.subcategory ?? '',
      color: part?.color ?? '',
      branchId: scopeBranch,
      brandId: part ? (part.brand?.id ?? null) : (defaults?.brandId ?? null),
      deviceModelId: part ? (part.model?.id ?? null) : (defaults?.deviceModelId ?? null),
      sellingPrice: part?.sellingPrice ?? ('' as unknown as number),
      branchSalePrice: part?.branchSalePrice ?? ('' as unknown as number),
      costPrice: part?.costPrice ?? ('' as unknown as number),
      reorderLevel: part?.reorderLevel ?? 1,
    },
  });
  const brandId = watch('brandId');
  const deviceModelId = watch('deviceModelId');
  const category = watch('category') ?? '';
  const subcategory = watch('subcategory') ?? '';
  const cats = useQuery({ queryKey: ['part-categories', scope], queryFn: () => api.get<PartCategoryDto[]>(`/parts/categories?${toQueryString({ ...scope, branchId: scopeBranch ?? undefined })}`) });
  const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const catOptions = (cats.data ?? []).map((c) => c.name);
  const subOptions = ((cats.data ?? []).find((c) => sameName(c.name, category))?.subcategories ?? []).map((s) => s.name);
  const { items: models } = useOptions<ModelDto>('models', { brandId: brandId ?? '' }, { enabled: !!brandId });

  // New part: fill in the lowest free code (1, 2, 3 …); staff can still type their own.
  const nextCode = useQuery({ queryKey: ['parts', 'next-code'], queryFn: () => api.get<{ code: string }>('/parts/next-code'), enabled: !part, staleTime: 0 });
  useEffect(() => {
    if (!part && nextCode.data && !getValues('code')) setValue('code', nextCode.data.code);
  }, [part, nextCode.data, getValues, setValue]);

  const onSubmit = handleSubmit((data) =>
    save.mutate(
      { id: part?.id, data },
      {
        onSuccess: () => {
          toast.success(part ? 'Part updated' : 'Part added');
          onDone();
        },
        onError: (err) => handleFormError(err, setError),
      },
    ),
  );

  return (
    <form onSubmit={onSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Part code" error={errors.code?.message} hint={part ? 'Short code staff will type' : 'Next free number is filled in; change it if you like'}>
        <input {...register('code')} className={`${inputClass} font-mono uppercase`} placeholder={nextCode.isLoading ? 'Loading…' : 'Auto'} />
      </Field>
      <Field label="Part name" required error={errors.name?.message}>
        <input {...register('name')} autoFocus className={inputClass} placeholder="e.g. Display – Galaxy S24 OG" />
      </Field>
      <Field label="Category" error={errors.category?.message} hint="Manage the list under Store → Part Categories">
        <select
          {...register('category', { onChange: () => setValue('subcategory', '') })}
          value={category}
          className={inputClass}
        >
          <option value="">No category</option>
          {category && !catOptions.some((c) => sameName(c, category)) && <option value={category}>{category}</option>}
          {catOptions.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </Field>
      <Field label="Subcategory" error={errors.subcategory?.message} hint={category ? `Subcategories of ${category}` : 'Pick a category first'}>
        <select {...register('subcategory')} value={subcategory} disabled={!category} className={inputClass}>
          <option value="">No subcategory</option>
          {subcategory && !subOptions.some((s) => sameName(s, subcategory)) && <option value={subcategory}>{subcategory}</option>}
          {subOptions.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </Field>
      <Field label="Colour" error={errors.color?.message} hint="Optional, e.g. Black, Blue">
        <input {...register('color')} list="part-color-list" className={inputClass} />
        <datalist id="part-color-list">{['Black', 'Blue', 'Green', 'Gold', 'White', 'Silver', 'Red'].map((c) => <option key={c} value={c} />)}</datalist>
      </Field>
      <Field label="Brand" hint="Optional — leave blank for universal parts">
        <select
          {...register('brandId', { setValueAs: (v: string | null) => v || null, onChange: () => setValue('deviceModelId', null) })}
          value={brandId ?? ''}
          className={inputClass}
        >
          <option value="">Any brand</option>
          {brandId && !brands.some((b) => b.id === brandId) && <option value={brandId}>{part?.brand?.name ?? 'Selected brand'}</option>}
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Model" error={errors.deviceModelId?.message}>
        <select {...register('deviceModelId', { setValueAs: (v: string | null) => v || null })} value={deviceModelId ?? ''} disabled={!brandId} className={inputClass}>
          <option value="">Any model</option>
          {deviceModelId && !models.some((m) => m.id === deviceModelId) && <option value={deviceModelId}>{part?.model?.id === deviceModelId ? part.model.name : 'Selected model'}</option>}
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </Field>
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
        <FormActions onCancel={onDone} loading={save.isPending} />
      </div>
    </form>
  );
}
