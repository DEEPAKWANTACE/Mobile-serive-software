import { useState } from 'react';
import { toast } from 'sonner';
import { ChevronRight, Pencil, Plus, Search } from 'lucide-react';
import type { BrandDto, ModelDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { PdfExportButton } from '@/components/ui/ExportButtons';
import { Field, inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { api, ApiError } from '@/lib/api-client';
import { toQueryString, useList, useSave } from '@/lib/crud';
import { fetchAllPages } from '@/lib/print-table';

type Editing = { kind: 'brand'; brand?: BrandDto } | { kind: 'model'; brand: BrandDto; model?: ModelDto } | null;
type CanEditRow = (row: { isGlobal: boolean; branchId: string | null }) => boolean;

/** Brand → Model tree: pick one to list its parts, or (parts managers) add and rename brands and models. */
export function BrandsDrawer({ open, onClose, branchId, canAdd, canEditRow, onPick }: {
  open: boolean;
  onClose: () => void;
  branchId?: string;
  canAdd: boolean;
  canEditRow: CanEditRow;
  onPick: (brandId: string, modelId?: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [openBrand, setOpenBrand] = useState('');
  const [editing, setEditing] = useState<Editing>(null);
  const brands = useList<BrandDto>('brands', { isActive: true, pageSize: 200, search: search.trim() || undefined, branchId }, { enabled: open });
  return (
    <>
      <Drawer open={open} onClose={onClose} title="Brands & models">
        <div className="mb-3 flex flex-wrap gap-2">
          <label className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search brand" aria-label="Search brand" className={`${inputClass} h-10 pl-9! max-md:text-base!`} />
          </label>
          <PdfExportButton
            label="PDF"
            size="md"
            className="h-10"
            load={async () => {
              const q = search.trim() || undefined;
              const [allBrands, allModels] = await Promise.all([
                fetchAllPages((page) => api.get(`/brands?${toQueryString({ isActive: true, search: q, branchId, page, pageSize: 200 })}`)) as Promise<BrandDto[]>,
                fetchAllPages((page) => api.get(`/models?${toQueryString({ isActive: true, search: q, branchId, page, pageSize: 200 })}`)) as Promise<ModelDto[]>,
              ]);
              const byBrand = new Map<string, ModelDto[]>();
              for (const m of allModels) byBrand.set(m.brand.id, [...(byBrand.get(m.brand.id) ?? []), m]);
              const pdfRows: (string | number)[][] = [];
              for (const b of allBrands) {
                const ms = byBrand.get(b.id) ?? [];
                if (!ms.length) {
                  pdfRows.push([pdfRows.length + 1, b.name, '—', b.partCount]);
                } else {
                  for (const m of ms) pdfRows.push([pdfRows.length + 1, b.name, m.name, m.partCount]);
                }
              }
              return {
                title: 'Brands & Models List',
                subtitle: `${allBrands.length} brand${allBrands.length === 1 ? '' : 's'} · ${allModels.length} model${allModels.length === 1 ? '' : 's'}${q ? ` · Filter: “${q}”` : ''}`,
                headers: ['#', 'Brand', 'Model', 'Parts'],
                rows: pdfRows,
              };
            }}
          />
          {canAdd && <Button onClick={() => setEditing({ kind: 'brand' })}><Plus className="size-4" aria-hidden /> Brand</Button>}
        </div>
        {brands.isLoading ? (
          <p className="py-6 text-center text-sm text-slate-500">Loading…</p>
        ) : !brands.data?.items.length ? (
          <p className="py-6 text-center text-sm text-slate-500">No brands found</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {brands.data.items.map((b) => {
              const isOpen = openBrand === b.id;
              return (
                <li key={b.id} className="py-1">
                  <div className="flex items-center gap-1">
                    <button type="button" aria-expanded={isOpen} onClick={() => setOpenBrand(isOpen ? '' : b.id)} className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-left transition-colors hover:bg-slate-100">
                      <ChevronRight className={`size-4 shrink-0 text-slate-400 transition-transform duration-150 ${isOpen ? 'rotate-90' : ''}`} aria-hidden />
                      <span className="min-w-0 flex-1 truncate font-medium">{b.name}</span>
                      <span className="shrink-0 text-xs text-slate-500">{b.modelCount} model{b.modelCount === 1 ? '' : 's'} · {b.partCount} part{b.partCount === 1 ? '' : 's'}</span>
                    </button>
                    {canEditRow(b) && <IconAction icon={Pencil} label={`Edit ${b.name}`} onClick={() => setEditing({ kind: 'brand', brand: b })} />}
                  </div>
                  {isOpen && <Models brand={b} branchId={branchId} canEditRow={canEditRow} onPick={(m) => onPick(b.id, m)} onEdit={(model) => setEditing({ kind: 'model', brand: b, model })} />}
                </li>
              );
            })}
          </ul>
        )}
      </Drawer>
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={!editing ? '' : editing.kind === 'brand' ? (editing.brand ? 'Edit brand' : 'Add brand') : editing.model ? 'Edit model' : `Add ${editing.brand.name} model`}
        size="sm"
      >
        {editing?.kind === 'brand' && (
          <NameForm resource="brands" id={editing.brand?.id} initial={editing.brand?.name ?? ''} label="Brand name" extra={{}} onDone={(id) => (setEditing(null), id && setOpenBrand(id))} />
        )}
        {editing?.kind === 'model' && (
          <NameForm resource="models" id={editing.model?.id} initial={editing.model?.name ?? ''} label="Model name" extra={editing.model ? {} : { brandId: editing.brand.id }} onDone={() => setEditing(null)} />
        )}
      </Modal>
    </>
  );
}

function Models({ brand, branchId, canEditRow, onPick, onEdit }: {
  brand: BrandDto;
  branchId?: string;
  canEditRow: CanEditRow;
  onPick: (modelId?: string) => void;
  onEdit: (model?: ModelDto) => void;
}) {
  const models = useList<ModelDto>('models', { isActive: true, pageSize: 200, brandId: brand.id, branchId });
  // While another brand's list is still on screen (kept during loading), show "Loading…" instead.
  const rows = models.isPlaceholderData ? undefined : models.data?.items;
  const line = 'flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-brand-50 hover:text-brand-700';
  return (
    <div className="mb-2 ml-4 border-l border-slate-200 pl-3">
      <div className="flex">
        <button type="button" onClick={() => onPick()} className={`${line} font-medium text-brand-700`}>All {brand.name} parts</button>
      </div>
      {!rows ? (
        <p className="px-2 py-1.5 text-sm text-slate-500">Loading…</p>
      ) : (
        rows.map((m) => (
          <div key={m.id} className="flex items-center gap-1">
            <button type="button" onClick={() => onPick(m.id)} className={line}>
              <span className="truncate">{m.name}</span>
              <span className="shrink-0 text-xs text-slate-500">{m.partCount} part{m.partCount === 1 ? '' : 's'}</span>
            </button>
            {canEditRow(m) && <IconAction icon={Pencil} label={`Edit ${m.name}`} onClick={() => onEdit(m)} />}
          </div>
        ))
      )}
      {rows?.length === 0 && <p className="px-2 py-1.5 text-sm text-slate-500">No models yet</p>}
      {canEditRow(brand) && (
        <button type="button" onClick={() => onEdit()} className="mt-1 inline-flex items-center gap-1 px-2 py-1.5 text-sm font-medium text-brand-600 hover:underline">
          <Plus className="size-4" aria-hidden /> Add model
        </button>
      )}
    </div>
  );
}

/** Add or rename a brand / model. Calls `onDone` with the new row's id after an add. */
function NameForm({ resource, id, initial, label, extra, onDone }: {
  resource: 'brands' | 'models';
  id?: string;
  initial: string;
  label: string;
  extra: Record<string, string>;
  onDone: (newId?: string) => void;
}) {
  const save = useSave<Record<string, string>, { id: string }>(resource);
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string>();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          { id, data: { ...extra, name } },
          {
            onSuccess: (row) => {
              toast.success(id ? 'Saved' : `${name.trim()} added`);
              onDone(id ? undefined : row.id);
            },
            onError: (err) => {
              const d = err instanceof ApiError ? (err.details as Record<string, string[]> | undefined) : undefined;
              setError(d?.name?.[0] ?? err.message);
            },
          },
        );
      }}
      className="space-y-4"
    >
      <Field label={label} required error={error}>
        <input value={name} onChange={(e) => (setName(e.target.value), setError(undefined))} data-autofocus className={inputClass} />
      </Field>
      <FormActions onCancel={() => onDone()} loading={save.isPending} />
    </form>
  );
}
