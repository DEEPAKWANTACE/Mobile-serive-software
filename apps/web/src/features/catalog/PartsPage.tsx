import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { partCreateSchema, ROLES, type BrandDto, type ModelDto, type PartCreateData, type PartCreateInput, type PartCategoryDto, type PartDto } from '@msm/shared';
import { StatusToggle } from '@/components/StatusToggle';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, inputClass } from '@/components/ui/Field';
import { FilterBar, SearchInput, StatusFilter } from '@/components/ui/Filters';
import { FormActions } from '@/components/ui/FormActions';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useListState } from '@/hooks/use-list-state';
import { api } from '@/lib/api-client';
import { toQueryString, useList, useOptions, useSave } from '@/lib/crud';
import { handleFormError } from '@/lib/form-errors';
import { formatCurrency } from '@/lib/format';
import { useAuth } from '@/features/auth/auth-context';
import { CatalogScopePicker, scopeParams } from './CatalogScopePicker';

export function PartsPage() {
  const list = useListState({});
  const { user } = useAuth();
  const [scopeBranch, setScopeBranch] = useState('');
  const isGlobalEditor = user?.role === ROLES.SUPER_ADMIN || user?.role === ROLES.CENTRAL_STOREKEEPER;
  // Branch staff see the Super Admin defaults (read-only) together with their own branch's rows.
  const scope = isGlobalEditor ? scopeParams(scopeBranch) : { scope: 'effective' };
  const readOnlyRow = (r: { isGlobal: boolean }) => user?.role !== ROLES.SUPER_ADMIN && r.isGlobal;
  const { data, isLoading } = useList<PartDto>('parts', { ...list.params, ...scope });
  const [editing, setEditing] = useState<PartDto | 'new' | null>(null);

  const columns: Column<PartDto>[] = [
    { header: 'Code', cell: (p) => <span className="font-mono font-semibold">{p.code}</span> },
    { header: 'Part', cell: (p) => <span className="font-medium">{p.name}</span> },
    { header: 'Category', cell: (p) => p.category ? `${p.category}${p.subcategory ? ` › ${p.subcategory}` : ''}${p.color ? ` · ${p.color}` : ''}` : (p.color ?? '—') },
    { header: 'For', cell: (p) => (p.model ? `${p.brand?.name ?? ''} ${p.model.name}` : (p.brand?.name ?? 'Any')) },
    { header: 'Customer Rate', cell: (p) => formatCurrency(p.sellingPrice) },
    { header: 'Branch Rate', cell: (p) => (p.branchSalePrice !== null ? formatCurrency(p.branchSalePrice) : '—') },
    { header: 'Purchase Rate', cell: (p) => (p.costPrice !== null ? formatCurrency(p.costPrice) : '—') },
    { header: 'Reorder at', cell: (p) => p.reorderLevel },
    { header: 'Status', cell: (p) => <StatusBadge active={p.isActive} /> },
    {
      header: 'Actions',
      className: 'text-right',
      cell: (p) => readOnlyRow(p) ? <span className="text-xs text-slate-400">Default · all branches</span> : (
        <div className="flex justify-end gap-3">
          <Button variant="link" onClick={() => setEditing(p)}>
            Edit
          </Button>
          <StatusToggle resource="parts" id={p.id} name={`${p.code} ${p.name}`} isActive={p.isActive} />
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Spare Parts"
        description="Part codes used by engineers and the store (e.g. 105 = a display)"
        actions={<Button onClick={() => setEditing('new')}>Add part</Button>}
      />
      <FilterBar>
        <CatalogScopePicker value={scopeBranch} onChange={setScopeBranch} />
        <SearchInput onSearch={list.setSearch} placeholder="Search code or name" />
        <StatusFilter value={list.status} onChange={list.setStatus} />
      </FilterBar>
      <DataTable columns={columns} rows={data?.items} rowKey={(p) => p.id} isLoading={isLoading} />
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={list.setPage} />}
      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add part' : 'Edit part'} size="lg">
        {editing && <PartForm part={editing === 'new' ? undefined : editing} branchId={scopeBranch || null} scope={scope} onDone={() => setEditing(null)} />}
      </Modal>
    </div>
  );
}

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
  const { register, handleSubmit, watch, setValue, setError, formState: { errors } } = useForm<PartCreateInput, unknown, PartCreateData>({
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
  const catWatch = watch('category');
  const cats = useQuery({ queryKey: ['part-categories', scope], queryFn: () => api.get<PartCategoryDto[]>(`/parts/categories?${toQueryString({ ...scope, branchId: scopeBranch ?? undefined })}`) });
  const subOptions = (cats.data ?? []).find((c) => c.name === catWatch)?.subcategories ?? [];
  const { items: models } = useOptions<ModelDto>('models', { brandId: brandId ?? '' }, { enabled: !!brandId });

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
      <Field label="Part code" required error={errors.code?.message} hint="Short code staff will type, e.g. 105">
        <input {...register('code')} autoFocus className={`${inputClass} font-mono uppercase`} />
      </Field>
      <Field label="Part name" required error={errors.name?.message}>
        <input {...register('name')} className={inputClass} placeholder="e.g. Display – Galaxy S24 OG" />
      </Field>
      <Field label="Category" error={errors.category?.message} hint="Pick one or type a new one (manage under Store → Part Categories)">
        <input {...register('category')} list="part-cat-list" className={inputClass} />
        <datalist id="part-cat-list">{(cats.data ?? []).map((c) => <option key={c.name} value={c.name} />)}</datalist>
      </Field>
      <Field label="Subcategory" error={errors.subcategory?.message} hint="e.g. Not glowing, Broken, No touch">
        <input {...register('subcategory')} list="part-sub-list" className={inputClass} />
        <datalist id="part-sub-list">{subOptions.map((s) => <option key={s.name} value={s.name} />)}</datalist>
      </Field>
      <Field label="Colour" error={errors.color?.message} hint="e.g. Black, Blue — give each colour its own part code">
        <input {...register('color')} list="part-color-list" className={inputClass} />
        <datalist id="part-color-list">{['Black', 'Blue', 'Green', 'Gold', 'White', 'Silver', 'Red'].map((c) => <option key={c} value={c} />)}</datalist>
      </Field>
      <Field label="Brand" hint="Optional — leave blank for universal parts">
        <select
          {...register('brandId', { setValueAs: (v: string | null) => v || null, onChange: () => setValue('deviceModelId', null) })}
          className={inputClass}
        >
          <option value="">Any brand</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Model" error={errors.deviceModelId?.message}>
        <select {...register('deviceModelId', { setValueAs: (v: string | null) => v || null })} disabled={!brandId} className={inputClass}>
          <option value="">Any model</option>
          {part?.model && !models.some((m) => m.id === part.model!.id) && <option value={part.model.id}>{part.model.name}</option>}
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
