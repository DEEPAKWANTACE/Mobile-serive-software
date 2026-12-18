import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import {
  modelCreateSchema,
  ROLES,
  type BrandDto,
  type ModelBulkImportData,
  type ModelBulkImportResultDto,
  type ModelCreateData,
  type ModelCreateInput,
  type ModelDto,
} from '@msm/shared';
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
import { toQueryString, useList, useOptions, useSave } from '@/lib/crud';
import { fetchAllPages } from '@/lib/print-table';
import { api } from '@/lib/api-client';
import { handleFormError } from '@/lib/form-errors';
import { useAuth } from '@/features/auth/auth-context';
import { CatalogScopePicker, scopeParams } from './CatalogScopePicker';

export function ModelsPage() {
  const [searchParams] = useSearchParams();
  const list = useListState({ brandId: searchParams.get('brandId') ?? '' });
  const { user } = useAuth();
  const [scopeBranch, setScopeBranch] = useState('');
  // Branch staff see the Super Admin defaults (read-only) together with their own branch's rows.
  const scope = user?.role === ROLES.SUPER_ADMIN ? scopeParams(scopeBranch) : { scope: 'effective' };
  const readOnlyRow = (r: { isGlobal: boolean }) => user?.role !== ROLES.SUPER_ADMIN && r.isGlobal;
  const { data, isLoading } = useList<ModelDto>('models', { ...list.params, ...scope });
  const { items: brands } = useOptions<BrandDto>('brands', scope);
  const [editing, setEditing] = useState<ModelDto | 'new' | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showImport, setShowImport] = useState(false);

  const columns: Column<ModelDto>[] = [
    { header: 'Brand', cell: (m) => m.brand.name },
    { header: 'Model', cell: (m) => <span className="font-medium">{m.name}</span> },
    { header: 'Status', cell: (m) => <StatusBadge active={m.isActive} /> },
    {
      header: 'Actions',
      className: 'text-right',
      cell: (m) => readOnlyRow(m) ? <span className="text-xs text-slate-400">Default · all branches</span> : (
        <div className="flex items-center justify-end gap-1">
          <IconAction icon={Pencil} label="Edit" onClick={() => setEditing(m)} />
          <StatusToggle resource="models" id={m.id} name={`${m.brand.name} ${m.name}`} isActive={m.isActive} />
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Models"
        description="Phone models under each brand"
        actions={
          <>
            <PdfExportButton
              label="Download PDF"
              size="md"
              className="h-10"
              load={async () => {
                const rows = await fetchAllPages((page) =>
                  api.get(`/models?${toQueryString({ ...list.params, ...scope, page, pageSize: 200 })}`),
                ) as ModelDto[];
                return {
                  title: 'Brands & Models List',
                  subtitle: `${rows.length} model${rows.length === 1 ? '' : 's'} · ${user?.role === ROLES.SUPER_ADMIN ? (scopeBranch ? 'Branch catalogue' : 'Global defaults') : (user?.branch?.name ?? 'All branches + branch')}`,
                  headers: ['#', 'Brand', 'Model', 'Parts', 'Status', 'Scope'],
                  rows: rows.map((m, i) => [i + 1, m.brand.name, m.name, m.partCount, m.isActive ? 'Active' : 'Inactive', m.isGlobal ? 'All branches' : 'Branch only']),
                };
              }}
            />
            <Button variant="secondary" onClick={() => setShowImport(true)}>Bulk upload</Button>
            <Button onClick={() => setEditing('new')}>Add model</Button>
          </>
        }
      />
      <FilterBar>
        <CatalogScopePicker value={scopeBranch} onChange={setScopeBranch} />
        <SearchInput onSearch={list.setSearch} placeholder="Search model or brand" />
        <FilterMultiSelect
          value={list.filters.brandId}
          onChange={(v) => list.setFilter('brandId', v)}
          placeholder="All brands"
          options={brands.map((b) => ({ value: b.id, label: b.name }))}
        />
        <StatusFilter value={list.status} onChange={list.setStatus} />
      </FilterBar>
      <BulkBar selected={selected} onSelectedChange={setSelected} noun="model" actions={activeActions('models')} />
      <DataTable columns={columns} rows={data?.items} rowKey={(m) => m.id} isLoading={isLoading} selected={selected} onSelectedChange={setSelected} canSelect={(r) => !readOnlyRow(r)} />
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={list.setPage} />}

      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add model' : 'Edit model'} size="sm">
        {editing && (
          <ModelForm
            model={editing === 'new' ? undefined : editing}
            defaultBrandId={list.filters.brandId}
            brands={brands}
            onDone={() => setEditing(null)}
          />
        )}
      </Modal>
      <Modal open={showImport} onClose={() => setShowImport(false)} title="Bulk upload models" size="md">
        <ModelBulkImport branchId={scopeBranch || null} onDone={() => setShowImport(false)} />
      </Modal>
    </div>
  );
}

type ImportRow = ModelBulkImportData['rows'][number];

function parseCsv(text: string): ImportRow[] {
  const table: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      row.push(cell);
      cell = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      if (row.some((value) => value.trim())) table.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error('The CSV contains an unclosed quoted value.');
  row.push(cell);
  if (row.some((value) => value.trim())) table.push(row);

  if (!table.length) throw new Error('The CSV is empty.');
  const firstRow = table[0]!;
  firstRow[0] = (firstRow[0] ?? '').replace(/^\uFEFF/, '');
  const hasHeader = firstRow[0].trim().toLowerCase() === 'brand' && firstRow[1]?.trim().toLowerCase() === 'model';
  const dataRows = hasHeader ? table.slice(1) : table;
  if (!dataRows.length) throw new Error('The CSV does not contain any model rows.');
  if (dataRows.length > 5000) throw new Error('A maximum of 5,000 rows can be imported at once.');

  return dataRows.map((values, index) => {
    const line = index + (hasHeader ? 2 : 1);
    if (values.length !== 2) throw new Error(`Row ${line} must contain exactly two columns: Brand and Model.`);
    const brand = values[0]!.trim();
    const model = values[1]!.trim();
    if (!brand || !model) throw new Error(`Row ${line} must include both a brand and a model.`);
    if (brand.length > 100 || model.length > 100) throw new Error(`Row ${line} contains a value longer than 100 characters.`);
    return { brand, model };
  });
}

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob(['Brand,Model\r\nSamsung,Galaxy S24\r\nApple,iPhone 16\r\n'], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'model-import-template.csv';
  link.click();
  URL.revokeObjectURL(url);
}

function ModelBulkImport({ branchId, onDone }: { branchId: string | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const importModels = useMutation({
    mutationFn: (data: ModelBulkImportData) => api.post<ModelBulkImportResultDto>('/models/bulk-import', data),
    onSuccess: (result) => {
      queryClient.invalidateQueries();
      toast.success(`${result.createdModels} models added; ${result.skippedModels} duplicates skipped`);
      onDone();
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Import failed'),
  });

  const submit = async () => {
    if (!file) {
      setError('Choose a CSV file.');
      return;
    }
    setError('');
    try {
      const rows = parseCsv(await file.text());
      importModels.mutate({ branchId, rows });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the CSV file.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-md bg-slate-50 p-3 text-sm text-slate-700">
        Upload a CSV with two columns: <span className="font-medium">Brand</span> and <span className="font-medium">Model</span>.
        New brands are created automatically. Existing brand/model pairs are skipped.
      </div>
      <Field label="CSV file" required error={error || undefined} hint="Up to 5,000 rows. A header row is recommended.">
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setError('');
          }}
          className={`${inputClass} file:mr-3 file:rounded file:border-0 file:bg-slate-100 file:px-3 file:py-1 file:text-sm`}
        />
      </Field>
      <button type="button" onClick={downloadTemplate} className="text-sm text-brand-600 hover:underline">
        Download CSV template
      </button>
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onDone}>Cancel</Button>
        <Button onClick={submit} loading={importModels.isPending}>Upload models</Button>
      </div>
    </div>
  );
}

type ModelFormProps = { model?: ModelDto; defaultBrandId: string; brands: BrandDto[]; onDone: () => void };

function ModelForm({ model, defaultBrandId, brands, onDone }: ModelFormProps) {
  const save = useSave<ModelCreateData>('models');
  const { register, handleSubmit, setError, reset, getValues, setFocus, formState: { errors } } = useForm<ModelCreateInput, unknown, ModelCreateData>({
    resolver: zodResolver(modelCreateSchema),
    defaultValues: { brandId: model?.brand.id ?? defaultBrandId, name: model?.name ?? '' },
  });

  const [pending, setPending] = useState<'save' | 'add-another'>('save');
  const submit = (addAnother: boolean) => {
    setPending(addAnother ? 'add-another' : 'save');
    return handleSubmit((data) =>
      save.mutate(
        { id: model?.id, data },
        {
          onSuccess: () => {
            toast.success(model ? 'Model updated' : `${data.name} added`);
            // "Save & add another" keeps the brand selected for fast entry of many models.
            if (!addAnother) return onDone();
            reset({ brandId: getValues('brandId'), name: '' });
            setTimeout(() => setFocus('name'), 0);
          },
          onError: (err) => handleFormError(err, setError),
        },
      ),
    );
  };

  return (
    <form onSubmit={(e) => submit(false)(e)} className="space-y-4">
      <Field label="Brand" required error={errors.brandId?.message}>
        <select {...register('brandId')} className={inputClass} aria-invalid={!!errors.brandId}>
          <option value="">Select brand</option>
          {model && !brands.some((b) => b.id === model.brand.id) && <option value={model.brand.id}>{model.brand.name}</option>}
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Model name" required error={errors.name?.message} hint="e.g. Galaxy S24, iPhone 15 Pro">
        <input {...register('name')} autoFocus className={inputClass} aria-invalid={!!errors.name} />
      </Field>
      <FormActions onCancel={onDone} loading={save.isPending} pending={pending} onSaveAndAdd={model ? undefined : () => void submit(true)()} />
    </form>
  );
}
