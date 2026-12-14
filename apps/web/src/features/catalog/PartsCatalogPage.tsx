import { useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PackagePlus, Pencil, Plus, RotateCcw, Search, SlidersHorizontal, Trash2 } from 'lucide-react';
import { linkLabel, ROLES, STORE_ROLES, type BrandDto, type ModelDto, type Paginated, type PartDto, type PartLookupDto } from '@msm/shared';
import { StatusToggle } from '@/components/StatusToggle';
import { activeActions, BulkBar } from '@/components/ui/BulkBar';
import { Button } from '@/components/ui/Button';
import { IconAction } from '@/components/ui/IconAction';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { useAuth } from '@/features/auth/auth-context';
import { StockForm } from '@/features/inventory/StockPage';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { StockBadge } from '@/features/jobs/QuotedPartsEditor';
import { api, ApiError } from '@/lib/api-client';
import { toQueryString, useList, useSave } from '@/lib/crud';
import { formatCurrency } from '@/lib/format';
import { PartForm } from './PartForm';

type Dialog =
  | { kind: 'brand'; brand?: BrandDto }
  | { kind: 'model'; model?: ModelDto }
  | { kind: 'part'; part?: PartDto }
  | { kind: 'receive' | 'adjust'; part: PartLookupDto }
  | null;

/**
 * Brand → Model → Parts: each part with its name, code, stock and price. Everyone can look things up;
 * storekeepers (and managers) add and change brands, models and parts, stock in / adjust, see the
 * branch / purchase rates and deactivate parts. With no model picked it lists every part, page by page.
 */
export function PartsCatalogPage() {
  const { user } = useAuth();
  const role = user?.role;
  const { branchId, picker, isCentral, viewingOther } = useStoreBranch();
  const isGlobalEditor = role === ROLES.SUPER_ADMIN || role === ROLES.CENTRAL_STOREKEEPER;
  const canEdit = isGlobalEditor || role === ROLES.BRANCH_MANAGER || role === ROLES.STOREKEEPER;
  /** Branch staff change only their own branch's rows; the shared defaults stay with Super Admin / Central. */
  const canEditRow = (row: { isGlobal: boolean; branchId: string | null }) =>
    canEdit && (isGlobalEditor || (!row.isGlobal && row.branchId === user?.branch?.id));
  const isStore = !!role && STORE_ROLES.includes(role) && !viewingOther && !!branchId;
  const isBranchStorekeeper = role === ROLES.STOREKEEPER;
  /** Branch Manager / storekeeper of a branch: may hide shared parts from their own branch's lists. */
  const canHide = (role === ROLES.BRANCH_MANAGER || role === ROLES.STOREKEEPER) && !!user?.branch?.id;
  const hideable = (row: { isGlobal: boolean }) => canHide && row.isGlobal;

  // Clicking a name or its tick box adds / removes it, so several brands / models can be picked; "Clear" resets.
  const [brandIds, setBrandIds] = useState<string[]>([]);
  const [modelIds, setModelIds] = useState<string[]>([]);
  const brandId = brandIds.length === 1 ? brandIds[0]! : '';
  const modelId = modelIds.length === 1 ? modelIds[0]! : '';
  const toggle = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  // Ticking another brand keeps the models already ticked; unticking a brand drops only that brand's models.
  const setBrands = (next: string[]) => {
    const dropped = brandIds.filter((id) => !next.includes(id));
    if (!next.length) setModelIds([]);
    else if (dropped.length) setModelIds((ids) => ids.filter((id) => !dropped.includes(modelBrand.current.get(id) ?? '')));
    setBrandIds(next);
    setPage(1);
  };
  /** Model id → brand id, remembered for every model seen, so a hidden model can still be matched to its brand. */
  const modelBrand = useRef(new Map<string, string>());
  const setModels = (next: string[]) => (setModelIds(next), setPage(1));
  const [brandSearch, setBrandSearch] = useState('');
  const [modelSearch, setModelSearch] = useState('');
  const [partSearch, setPartSearch] = useState('');
  const [view, setView] = useState<'active' | 'inactive' | 'hidden'>('active');
  const showInactive = view === 'inactive';
  const showHidden = view === 'hidden';
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const scope = { branchId: branchId || undefined };

  const brands = useList<BrandDto>('brands', { isActive: true, pageSize: 200, search: brandSearch.trim() || undefined, ...scope });
  const models = useList<ModelDto>('models', { isActive: true, pageSize: 200, brandId: brandIds.join(','), search: modelSearch.trim() || undefined, ...scope }, { enabled: brandIds.length > 0 });
  for (const m of models.data?.items ?? []) modelBrand.current.set(m.id, m.brand.id);
  const brand = brands.data?.items.find((b) => b.id === brandId);
  const model = models.data?.items.find((m) => m.id === modelId);
  const term = partSearch.trim();
  const parts = useQuery({
    queryKey: ['parts', 'cco-stock', 'catalogue', branchId, brandIds, modelIds, term, view, page],
    queryFn: () =>
      api.get<Paginated<PartLookupDto>>(`/parts/cco-stock?${toQueryString({
        page,
        pageSize: 50,
        isActive: showInactive ? false : undefined,
        hidden: showHidden || undefined,
        branchId: branchId || undefined,
        brandId: brandIds.join(',') || undefined,
        deviceModelId: modelIds.join(',') || undefined,
        search: term || undefined,
      })}`),
  });
  const names = (ids: string[], rows: { id: string; name: string }[] | undefined) => ids.map((id) => rows?.find((r) => r.id === id)?.name).filter(Boolean).join(', ');
  const rateCell = (v: number | null) => (v !== null ? formatCurrency(v) : '—');

  const columns: Column<PartLookupDto>[] = [
    { header: 'Code', cell: (p) => <span className="font-mono text-xs font-semibold">{p.code}</span> },
    {
      header: 'Part name',
      cell: (p) => (
        <span>
          <span className="font-medium text-slate-900">{p.name}</span>
          {p.color && <span className="ml-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{p.color}</span>}
          {p.warranty && <span className="ml-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-xs whitespace-nowrap text-emerald-700">{p.warranty === 'No warranty' ? p.warranty : `${p.warranty} warranty`}</span>}
          {p.categories.length > 0 && <span className="block text-xs text-slate-500">{p.categories.map(linkLabel).join(' · ')}</span>}
          <span className="block text-xs text-slate-500">{p.fits.length ? p.fits.map((f) => `${f.brand.name} ${f.model?.name ?? '(any model)'}`).join(' · ') : 'Any phone'}</span>
        </span>
      ),
    },
    { header: 'Stock', className: 'text-right', cell: (p) => <StockBadge qty={p.stock} reorderLevel={p.reorderLevel} /> },
    { header: canEdit ? 'Customer rate' : 'Price', className: 'text-right', cell: (p) => <span className="font-semibold text-brand-700">{formatCurrency(p.sellingPrice)}</span> },
    ...(canEdit
      ? ([
          { header: 'Branch rate', className: 'text-right', cell: (p) => rateCell(p.branchSalePrice) },
          { header: 'Purchase rate', className: 'text-right', cell: (p) => rateCell(p.costPrice) },
          { header: 'Reorder at', className: 'text-right', cell: (p) => p.reorderLevel },
        ] satisfies Column<PartLookupDto>[])
      : []),
    ...(canEdit || isStore
      ? [{
          header: '',
          className: 'text-right',
          cell: (p: PartLookupDto) => (
            <div className="flex items-center justify-end gap-1 whitespace-nowrap">
              {isStore && !isBranchStorekeeper && <IconAction icon={PackagePlus} label="Stock in" onClick={() => setDialog({ kind: 'receive', part: p })} />}
              {isStore && <IconAction icon={SlidersHorizontal} label={isBranchStorekeeper ? 'Request adjustment' : 'Adjust stock'} onClick={() => setDialog({ kind: 'adjust', part: p })} />}
              {canEditRow(p) && <IconAction icon={Pencil} label="Edit part" onClick={() => setDialog({ kind: 'part', part: p })} />}
              {canEditRow(p) && <StatusToggle resource="parts" id={p.id} name={`${p.code} ${p.name}`} isActive={p.isActive} />}
              {canEditRow(p) && <DeletePartButton id={p.id} name={`${p.code} ${p.name}`} />}
              {hideable(p) && <HidePartButton id={p.id} name={`${p.code} ${p.name}`} hidden={showHidden} />}
            </div>
          ),
        } satisfies Column<PartLookupDto>]
      : []),
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Parts Catalogue"
        description="Brand → Model → Parts, with part name, code, stock and price"
        actions={picker}
      />

      <div className="grid gap-4 lg:grid-cols-[15rem_15rem_minmax(0,1fr)]">
        <Pane
          title="Brands"
          search={brandSearch}
          onSearch={setBrandSearch}
          picked={brandIds.length}
          onClear={() => setBrands([])}
          onAdd={canEdit ? () => setDialog({ kind: 'brand' }) : undefined}
          loading={brands.isLoading}
          empty="No brands"
        >
          {brands.data?.items.map((b) => (
            <ListButton
              key={b.id}
              active={brandIds.includes(b.id)}
              onClick={() => setBrands(toggle(brandIds, b.id))}
              onTick={() => setBrands(toggle(brandIds, b.id))}
              onEdit={canEditRow(b) ? () => setDialog({ kind: 'brand', brand: b }) : undefined}
              hint={`${b.modelCount} model${b.modelCount === 1 ? '' : 's'} (${b.partCount} part${b.partCount === 1 ? '' : 's'})`}
            >
              {b.name}
            </ListButton>
          ))}
        </Pane>

        <Pane
          title={brand ? `${brand.name} models` : brandIds.length ? `Models (${brandIds.length} brands)` : 'Models'}
          search={modelSearch}
          onSearch={setModelSearch}
          picked={modelIds.length}
          onClear={() => setModels([])}
          onAdd={brand && canEditRow(brand) ? () => setDialog({ kind: 'model' }) : undefined}
          loading={brandIds.length > 0 && models.isLoading}
          empty={brandIds.length ? 'No models' : 'Pick a brand'}
        >
          {brandIds.length > 0 && models.data?.items.map((m) => (
            <ListButton
              key={m.id}
              active={modelIds.includes(m.id)}
              onClick={() => setModels(toggle(modelIds, m.id))}
              onTick={() => setModels(toggle(modelIds, m.id))}
              onEdit={canEditRow(m) ? () => setDialog({ kind: 'model', model: m }) : undefined}
              hint={`${m.partCount} part${m.partCount === 1 ? '' : 's'}`}
            >
              {brandIds.length > 1 ? `${m.brand.name} ${m.name}` : m.name}
            </ListButton>
          ))}
        </Pane>

        <section className="theme-panel min-w-0 rounded-xl bg-white p-3 ring-1 ring-slate-200/80">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">
              {model ? `${model.brand.name} ${model.name} parts`
                : modelIds.length ? `Parts of ${names(modelIds, models.data?.items)}`
                  : term ? 'Search results'
                    : brand ? `${brand.name} parts`
                      : brandIds.length ? `Parts of ${names(brandIds, brands.data?.items)}`
                        : 'All parts'}
              {showInactive && ' (inactive)'}
              {showHidden && ' (deleted from this branch)'}
              {parts.data && <span className="ml-1.5 text-sm font-normal text-slate-500">({parts.data.total})</span>}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
            {canEdit && (
              <select value={view} onChange={(e) => (setView(e.target.value as typeof view), setPage(1), setSelected(new Set()))} aria-label="Part status" className={`${inputClass} w-36! py-1.5!`}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                {canHide && <option value="hidden">Deleted here</option>}
              </select>
            )}
            {canEdit && (
              <Button size="sm" onClick={() => setDialog({ kind: 'part' })}>
                <Plus className="size-4" aria-hidden /> Add part{model ? ` for ${model.name}` : ''}
              </Button>
            )}
            </div>
          </div>
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input
              value={partSearch}
              onChange={(e) => (setPartSearch(e.target.value), setPage(1))}
              placeholder={model ? `Search ${model.name} parts by name, code or colour` : 'Search any part by name, code or colour'}
              aria-label="Search parts"
              className={`${inputClass} pl-8!`}
            />
          </div>
          {canEdit && (
            <BulkBar
              selected={selected}
              onSelectedChange={setSelected}
              noun="part"
              actions={showHidden ? [
                { label: 'Restore to this branch', run: (id) => api.post(`/parts/${id}/unhide`, {}) },
              ] : [
                ...(canHide ? [{
                  label: 'Delete from this branch',
                  danger: true,
                  confirm: 'Shared parts are deleted for this branch only: other branches keep them, and old jobs and stock records are not touched. Bring them back any time under "Deleted here". Your own parts are skipped: use Delete for those.',
                  run: (id: string) => api.post(`/parts/${id}/hide`, {}),
                }] : []),
                ...activeActions('parts'),
                {
                  label: 'Delete',
                  danger: true,
                  confirm: 'Parts are removed for good. Parts with stock, stock history or use on jobs or bills are skipped: deactivate those instead.',
                  run: (id) => api.delete(`/parts/${id}`),
                },
              ]}
            />
          )}
          <DataTable
            columns={columns}
            rows={parts.data?.items}
            rowKey={(p) => p.id}
            isLoading={parts.isLoading}
            {...(canEdit && { selected, onSelectedChange: setSelected, canSelect: (p: PartLookupDto) => canEditRow(p) || hideable(p) })}
            emptyMessage={term ? 'No part matches your search' : showInactive ? 'No inactive parts' : modelId ? 'No parts for this model yet' : 'No parts yet'}
          />
          {parts.data && parts.data.total > parts.data.pageSize && (
            <Pagination page={parts.data.page} pageSize={parts.data.pageSize} total={parts.data.total} onChange={setPage} />
          )}
        </section>
      </div>

      <Modal open={dialog?.kind === 'brand'} onClose={() => setDialog(null)} title={dialog?.kind === 'brand' && dialog.brand ? 'Edit brand' : 'Add brand'} size="sm">
        {dialog?.kind === 'brand' && (
          <NameForm
            resource="brands"
            id={dialog.brand?.id}
            initial={dialog.brand?.name ?? ''}
            label="Brand name"
            extra={{}}
            onDone={(id) => (setDialog(null), id && !dialog.brand && setBrands([id]))}
          />
        )}
      </Modal>
      <Modal open={dialog?.kind === 'model'} onClose={() => setDialog(null)} title={dialog?.kind === 'model' && dialog.model ? 'Edit model' : `Add ${brand?.name ?? ''} model`} size="sm">
        {dialog?.kind === 'model' && (
          <NameForm
            resource="models"
            id={dialog.model?.id}
            initial={dialog.model?.name ?? ''}
            label="Model name"
            extra={dialog.model ? {} : { brandId }}
            onDone={(id) => (setDialog(null), id && !dialog.model && setModels([id]))}
          />
        )}
      </Modal>
      <Modal open={dialog?.kind === 'part'} onClose={() => setDialog(null)} title={dialog?.kind === 'part' && dialog.part ? 'Edit part' : 'Add part'} size="lg">
        {dialog?.kind === 'part' && (
          <PartForm
            part={dialog.part}
            branchId={null}
            scope={isGlobalEditor ? { scope: 'global' } : { scope: 'effective' }}
            defaults={{ brandId: brandId || null, deviceModelId: modelId || null }}
            stockBranchId={viewingOther ? '' : branchId}
            onDone={() => setDialog(null)}
          />
        )}
      </Modal>
      <Modal
        open={dialog?.kind === 'receive' || dialog?.kind === 'adjust'}
        onClose={() => setDialog(null)}
        title={dialog?.kind === 'adjust' ? (isBranchStorekeeper ? 'Request stock adjustment' : 'Adjust stock') : isCentral ? 'Stock in (Central Store)' : 'Stock in'}
        size="sm"
      >
        {(dialog?.kind === 'receive' || dialog?.kind === 'adjust') && (
          <StockForm kind={dialog.kind} part={{ ...dialog.part, brand: dialog.part.brand?.name ?? null, model: dialog.part.model?.name ?? null }} branchId={branchId} requestOnly={isBranchStorekeeper} onDone={() => setDialog(null)} />
        )}
      </Modal>
    </div>
  );
}

function Pane({ title, search, onSearch, onAdd, picked = 0, onClear, loading, empty, children }: {
  title: string;
  /** How many are picked; with `onClear`, shows a "Clear (n)" button. */
  picked?: number;
  onClear?: () => void;
  search: string;
  onSearch: (v: string) => void;
  onAdd?: () => void;
  loading: boolean;
  empty: string;
  children: ReactNode;
}) {
  const items = Array.isArray(children) ? children.filter(Boolean) : children ? [children] : [];
  return (
    <section className="theme-panel flex min-w-0 flex-col rounded-xl bg-white p-3 ring-1 ring-slate-200/80">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="truncate font-semibold text-slate-900">{title}</h2>
        <span className="flex shrink-0 items-center gap-1">
        {onClear && picked > 0 && (
          <button type="button" onClick={onClear} title="Untick all" className="rounded-md px-2 py-1 text-xs font-medium text-slate-500 transition-colors duration-150 hover:bg-slate-100 hover:text-red-600">
            Clear ({picked})
          </button>
        )}
        {onAdd && (
          <button type="button" onClick={onAdd} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">
            <Plus className="size-3.5" aria-hidden /> Add
          </button>
        )}
        </span>
      </div>
      <input value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search" aria-label={`Search ${title}`} className={`${inputClass} mb-2 py-1.5!`} />
      <div className="-mx-1 max-h-[22rem] overflow-y-auto px-1 lg:max-h-[60vh]">
        {loading ? <p className="py-3 text-sm text-slate-500">Loading…</p> : items.length ? <ul className="space-y-0.5">{children}</ul> : <p className="py-3 text-sm text-slate-500">{empty}</p>}
      </div>
    </section>
  );
}

/**
 * Branch staff can't change a shared part (it belongs to every branch), but can delete it for their own branch:
 * it disappears from this branch's lists only and can be restored under "Deleted here".
 */
function HidePartButton({ id, name, hidden }: { id: string; name: string; hidden: boolean }) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: () => api.post(`/parts/${id}/${hidden ? 'unhide' : 'hide'}`, {}),
    onSuccess: () => {
      toast.success(hidden ? `${name} restored to this branch` : `${name} deleted from this branch`);
      setOpen(false);
      void queryClient.invalidateQueries();
    },
    onError: (err) => toast.error(err.message),
  });
  if (hidden) {
    return <IconAction icon={RotateCcw} tone="success" label="Restore to this branch" loading={toggle.isPending} onClick={() => toggle.mutate()} />;
  }
  return (
    <>
      <IconAction icon={Trash2} tone="danger" label="Delete from this branch (shared part)" onClick={() => setOpen(true)} />
      <ConfirmDialog
        open={open}
        title={`Delete ${name} from this branch?`}
        message="This is a shared part, so it is deleted for this branch only. Other branches keep it, and old jobs and stock records are not touched. You can restore it any time under “Deleted here”."
        confirmLabel="Delete from this branch"
        danger
        loading={toggle.isPending}
        onConfirm={() => toggle.mutate()}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

/** Deletes a part that was never used; the server refuses (and says why) if it has stock or history. */
function DeletePartButton({ id, name }: { id: string; name: string }) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const del = useMutation({
    mutationFn: () => api.delete(`/parts/${id}`),
    onSuccess: () => {
      toast.success(`${name} deleted`);
      setOpen(false);
      void queryClient.invalidateQueries();
    },
    onError: (err) => toast.error(err.message),
  });
  return (
    <>
      <IconAction icon={Trash2} tone="danger" label="Delete part" onClick={() => setOpen(true)} />
      <ConfirmDialog
        open={open}
        title={`Delete ${name}?`}
        message="The part is removed for good. Parts with stock, stock history or use on jobs or bills cannot be deleted: deactivate those instead."
        confirmLabel="Delete"
        danger
        loading={del.isPending}
        onConfirm={() => del.mutate()}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

function ListButton({ active, onClick, onTick, onEdit, hint, children }: { active: boolean; onClick: () => void; onTick?: () => void; onEdit?: () => void; hint?: string; children: ReactNode }) {
  return (
    <li className="group flex items-center gap-1">
      {onTick && (
        <input
          type="checkbox"
          checked={active}
          onChange={onTick}
          aria-label="Tick to pick several"
          title="Tick to pick several"
          className="size-4 shrink-0 cursor-pointer accent-brand-600"
        />
      )}
      <button
        type="button"
        onClick={onClick}
        aria-pressed={active}
        className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm ${active ? 'bg-brand-600 font-semibold text-white' : 'text-slate-700 hover:bg-slate-100'}`}
      >
        <span className="truncate">{children}</span>
        {hint && <span className={`shrink-0 whitespace-nowrap text-xs ${active ? 'text-white/80' : 'text-slate-400'}`}>{hint}</span>}
      </button>
      {onEdit && (
        <button type="button" onClick={onEdit} aria-label="Edit" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
          <Pencil className="size-3.5" aria-hidden />
        </button>
      )}
    </li>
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
        <input value={name} onChange={(e) => (setName(e.target.value), setError(undefined))} autoFocus className={inputClass} />
      </Field>
      <FormActions onCancel={() => onDone()} loading={save.isPending} />
    </form>
  );
}
