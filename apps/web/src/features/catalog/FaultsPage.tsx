import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Pencil } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { faultCreateSchema, ROLES, type FaultCategoryDto, type FaultCreateData, type FaultCreateInput, type FaultDto } from '@msm/shared';
import { StatusToggle } from '@/components/StatusToggle';
import { Button } from '@/components/ui/Button';
import { IconAction } from '@/components/ui/IconAction';
import { activeActions, BulkBar } from '@/components/ui/BulkBar';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, inputClass } from '@/components/ui/Field';
import { FilterBar, FilterMultiSelect, SearchInput, StatusFilter } from '@/components/ui/Filters';
import { FormActions } from '@/components/ui/FormActions';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { PdfExportButton } from '@/components/ui/ExportButtons';
import { useListState } from '@/hooks/use-list-state';
import { api } from '@/lib/api-client';
import { toQueryString, useList, useOptions, useSave } from '@/lib/crud';
import { fetchAllPages } from '@/lib/print-table';
import { handleFormError } from '@/lib/form-errors';
import { useAuth } from '@/features/auth/auth-context';
import { CatalogScopePicker, scopeParams } from './CatalogScopePicker';

export function FaultsPage() {
  const [searchParams] = useSearchParams();
  const list = useListState({ categoryId: searchParams.get('categoryId') ?? '' });
  const { user } = useAuth();
  const [scopeBranch, setScopeBranch] = useState('');
  // Branch staff see the Super Admin defaults (read-only) together with their own branch's rows.
  const scope = user?.role === ROLES.SUPER_ADMIN ? scopeParams(scopeBranch) : { scope: 'effective' };
  const readOnlyRow = (r: { isGlobal: boolean }) => user?.role !== ROLES.SUPER_ADMIN && r.isGlobal;
  // A branch-specific fault may use either a global category or one defined by
  // that branch. The fault list itself remains branch-only on this admin page.
  const categoryScope = user?.role === ROLES.SUPER_ADMIN
    ? (scopeBranch ? { branchId: scopeBranch, scope: 'effective' } : { scope: 'global' })
    : { scope: 'effective' };
  const { data, isLoading } = useList<FaultDto>('faults', { ...list.params, ...scope });
  const { items: categories } = useOptions<FaultCategoryDto>('fault-categories', categoryScope);
  const [editing, setEditing] = useState<FaultDto | 'new' | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const columns: Column<FaultDto>[] = [
    { header: 'Category', cell: (f) => f.category?.name ?? <span className="text-amber-700">Uncategorised</span> },
    {
      header: 'Fault / problem',
      cell: (f) => (
        <span className="font-medium">
          {f.name}
          {f.requiresIdProof && (
            <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-xs font-normal text-red-700">Aadhaar required</span>
          )}
        </span>
      ),
    },
    { header: 'Description', cell: (f) => <span className="text-slate-600">{f.description ?? '—'}</span> },
    { header: 'Status', cell: (f) => <StatusBadge active={f.isActive} /> },
    {
      header: 'Actions',
      className: 'text-right',
      cell: (f) => readOnlyRow(f) ? <span className="text-xs text-slate-400">Default · all branches</span> : (
        <div className="flex items-center justify-end gap-1">
          <IconAction icon={Pencil} label="Edit" onClick={() => setEditing(f)} />
          <StatusToggle resource="faults" id={f.id} name={f.name} isActive={f.isActive} />
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Faults / Problems"
        description="Problems customers report, grouped by category"
        actions={
          <>
            <PdfExportButton
              label="Download PDF"
              size="md"
              className="h-10"
              load={async () => {
                const rows = await fetchAllPages((page) =>
                  api.get(`/faults?${toQueryString({ ...list.params, ...scope, page, pageSize: 200 })}`),
                ) as FaultDto[];
                return {
                  title: 'Faults / Problems List',
                  subtitle: `${rows.length} fault${rows.length === 1 ? '' : 's'}`,
                  headers: ['#', 'Category', 'Fault / problem', 'Description', 'Aadhaar required', 'Status', 'Scope'],
                  landscape: true,
                  rows: rows.map((f, i) => [
                    i + 1,
                    f.category?.name ?? 'Uncategorised',
                    f.name,
                    f.description ?? '—',
                    f.requiresIdProof ? 'Yes' : 'No',
                    f.isActive ? 'Active' : 'Inactive',
                    f.isGlobal ? 'All branches' : 'Branch only',
                  ]),
                };
              }}
            />
            <Button onClick={() => setEditing('new')}>Add fault</Button>
          </>
        }
      />
      <FilterBar>
        <CatalogScopePicker value={scopeBranch} onChange={setScopeBranch} />
        <SearchInput onSearch={list.setSearch} placeholder="Search fault" />
        <FilterMultiSelect
          value={list.filters.categoryId}
          onChange={(v) => list.setFilter('categoryId', v)}
          placeholder="All categories"
          options={categories.map((c) => ({ value: c.id, label: c.name }))}
        />
        <StatusFilter value={list.status} onChange={list.setStatus} />
      </FilterBar>
      <BulkBar selected={selected} onSelectedChange={setSelected} noun="problem" actions={activeActions('faults')} />
      <DataTable columns={columns} rows={data?.items} rowKey={(f) => f.id} isLoading={isLoading} selected={selected} onSelectedChange={setSelected} canSelect={(r) => !readOnlyRow(r)} />
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={list.setPage} />}

      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add fault' : 'Edit fault'}>
        {editing && (
          <FaultForm
            fault={editing === 'new' ? undefined : editing}
            categories={categories}
            defaultCategoryId={list.filters.categoryId}
            branchId={scopeBranch || null}
            onDone={() => setEditing(null)}
          />
        )}
      </Modal>
    </div>
  );
}

type FormProps = { fault?: FaultDto; categories: FaultCategoryDto[]; defaultCategoryId: string; branchId: string | null; onDone: () => void };

function FaultForm({ fault, categories, defaultCategoryId, branchId, onDone }: FormProps) {
  const save = useSave<FaultCreateData>('faults');
  const { register, handleSubmit, setError, formState: { errors } } = useForm<FaultCreateInput, unknown, FaultCreateData>({
    resolver: zodResolver(faultCreateSchema),
    defaultValues: {
      categoryId: fault?.category?.id ?? defaultCategoryId,
      name: fault?.name ?? '',
      description: fault?.description ?? '',
      requiresIdProof: fault?.requiresIdProof ?? false,
      branchId,
    },
  });

  const onSubmit = handleSubmit((data) =>
    save.mutate(
      { id: fault?.id, data },
      {
        onSuccess: () => {
          toast.success(fault ? 'Fault updated' : 'Fault added');
          onDone();
        },
        onError: (err) => handleFormError(err, setError),
      },
    ),
  );

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label="Category" required error={errors.categoryId?.message}>
        <select {...register('categoryId')} className={inputClass} aria-invalid={!!errors.categoryId}>
          <option value="">Select category</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Fault / problem" required error={errors.name?.message} hint="e.g. Battery not charging, Display broken">
        <input {...register('name')} autoFocus className={inputClass} aria-invalid={!!errors.name} />
      </Field>
      <Field label="Description" error={errors.description?.message}>
        <textarea {...register('description')} rows={2} className={inputClass} />
      </Field>
      <label className="flex items-start gap-2 rounded-md bg-slate-50 p-3 text-sm">
        <input type="checkbox" {...register('requiresIdProof')} className="mt-0.5 size-4 accent-brand-600" />
        <span>
          <span className="font-medium">Aadhaar / ID proof compulsory</span>
          <span className="block text-xs text-slate-500">
            For software unlock and similar jobs — the job sheet cannot be saved without the customer's Aadhaar photo.
          </span>
        </span>
      </label>
      <FormActions onCancel={onDone} loading={save.isPending} />
    </form>
  );
}
