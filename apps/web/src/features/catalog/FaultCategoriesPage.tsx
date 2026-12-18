import { useState } from 'react';
import { Link } from 'react-router';
import { Pencil } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import {
  faultCategoryCreateSchema,
  type FaultCategoryCreateData,
  type FaultCategoryCreateInput,
  type FaultCategoryDto,
  ROLES,
} from '@msm/shared';
import { StatusToggle } from '@/components/StatusToggle';
import { Button } from '@/components/ui/Button';
import { IconAction } from '@/components/ui/IconAction';
import { activeActions, BulkBar } from '@/components/ui/BulkBar';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, inputClass } from '@/components/ui/Field';
import { FilterBar, SearchInput, StatusFilter } from '@/components/ui/Filters';
import { FormActions } from '@/components/ui/FormActions';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { PdfExportButton } from '@/components/ui/ExportButtons';
import { useListState } from '@/hooks/use-list-state';
import { api } from '@/lib/api-client';
import { toQueryString, useList, useSave } from '@/lib/crud';
import { fetchAllPages } from '@/lib/print-table';
import { handleFormError } from '@/lib/form-errors';
import { useAuth } from '@/features/auth/auth-context';
import { CatalogScopePicker, scopeParams } from './CatalogScopePicker';

export function FaultCategoriesPage() {
  const list = useListState({});
  const { user } = useAuth();
  const [scopeBranch, setScopeBranch] = useState('');
  // Branch staff see the Super Admin defaults (read-only) together with their own branch's rows.
  const scope = user?.role === ROLES.SUPER_ADMIN ? scopeParams(scopeBranch) : { scope: 'effective' };
  const readOnlyRow = (r: { isGlobal: boolean }) => user?.role !== ROLES.SUPER_ADMIN && r.isGlobal;
  const { data, isLoading } = useList<FaultCategoryDto>('fault-categories', { ...list.params, ...scope });
  const [editing, setEditing] = useState<FaultCategoryDto | 'new' | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const columns: Column<FaultCategoryDto>[] = [
    { header: 'Category', cell: (c) => <span className="font-medium">{c.name}</span> },
    {
      header: 'Faults',
      cell: (c) => (
        <Link to={`/catalog/faults?categoryId=${c.id}`} className="text-brand-600 hover:underline">
          {c.faultCount}
        </Link>
      ),
    },
    { header: 'Order', cell: (c) => c.sortOrder },
    { header: 'Status', cell: (c) => <StatusBadge active={c.isActive} /> },
    {
      header: 'Actions',
      className: 'text-right',
      cell: (c) => readOnlyRow(c) ? <span className="text-xs text-slate-400">Default · all branches</span> : (
        <div className="flex items-center justify-end gap-1">
          <IconAction icon={Pencil} label="Edit" onClick={() => setEditing(c)} />
          <StatusToggle resource="fault-categories" id={c.id} name={c.name} isActive={c.isActive} />
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Fault Categories"
        description="Groups of problems, e.g. Display, Battery, Software"
        actions={
          <>
            <PdfExportButton
              label="Download PDF"
              size="md"
              className="h-10"
              load={async () => {
                const rows = await fetchAllPages((page) =>
                  api.get(`/fault-categories?${toQueryString({ ...list.params, ...scope, page, pageSize: 200 })}`),
                ) as FaultCategoryDto[];
                return {
                  title: 'Fault Categories List',
                  subtitle: `${rows.length} categor${rows.length === 1 ? 'y' : 'ies'}`,
                  headers: ['#', 'Category', 'Faults', 'Order', 'Status', 'Scope'],
                  rows: rows.map((c, i) => [i + 1, c.name, c.faultCount, c.sortOrder, c.isActive ? 'Active' : 'Inactive', c.isGlobal ? 'All branches' : 'Branch only']),
                };
              }}
            />
            <Button onClick={() => setEditing('new')}>Add category</Button>
          </>
        }
      />
      <FilterBar>
        <CatalogScopePicker value={scopeBranch} onChange={setScopeBranch} />
        <SearchInput onSearch={list.setSearch} placeholder="Search category" />
        <StatusFilter value={list.status} onChange={list.setStatus} />
      </FilterBar>
      <BulkBar selected={selected} onSelectedChange={setSelected} noun="category" actions={activeActions('fault-categories')} />
      <DataTable columns={columns} rows={data?.items} rowKey={(c) => c.id} isLoading={isLoading} selected={selected} onSelectedChange={setSelected} canSelect={(r) => !readOnlyRow(r)} />
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={list.setPage} />}

      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add category' : 'Edit category'} size="sm">
        {editing && <CategoryForm category={editing === 'new' ? undefined : editing} branchId={scopeBranch || null} onDone={() => setEditing(null)} />}
      </Modal>
    </div>
  );
}

function CategoryForm({ category, branchId, onDone }: { category?: FaultCategoryDto; branchId: string | null; onDone: () => void }) {
  const save = useSave<FaultCategoryCreateData>('fault-categories');
  const { register, handleSubmit, setError, formState: { errors } } = useForm<FaultCategoryCreateInput, unknown, FaultCategoryCreateData>({
    resolver: zodResolver(faultCategoryCreateSchema),
    defaultValues: { name: category?.name ?? '', sortOrder: category?.sortOrder ?? 0, branchId },
  });

  const onSubmit = handleSubmit((data) =>
    save.mutate(
      { id: category?.id, data },
      {
        onSuccess: () => {
          toast.success(category ? 'Category updated' : 'Category added');
          onDone();
        },
        onError: (err) => handleFormError(err, setError),
      },
    ),
  );

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label="Category name" required error={errors.name?.message}>
        <input {...register('name')} autoFocus className={inputClass} aria-invalid={!!errors.name} />
      </Field>
      <Field label="Display order" error={errors.sortOrder?.message} hint="Lower numbers show first on the job sheet">
        <input {...register('sortOrder')} type="number" min={0} className={inputClass} />
      </Field>
      <FormActions onCancel={onDone} loading={save.isPending} />
    </form>
  );
}
