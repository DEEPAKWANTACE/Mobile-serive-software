import { useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus, Tags } from 'lucide-react';
import { PART_CATALOGUE_VIEWS, ROLES, STORE_ROLES, linkLabel, type PartCatalogueDto, type PartDto, type PartLookupDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { PdfExportButton } from '@/components/ui/ExportButtons';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/features/auth/auth-context';
import { StockForm } from '@/features/inventory/StockForms';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { api } from '@/lib/api-client';
import { toQueryString } from '@/lib/crud';
import { formatCurrency } from '@/lib/format';
import { fetchAllPages } from '@/lib/print-table';
import { PartForm } from './PartForm';
import { BrandsDrawer } from './parts/BrandsDrawer';
import { ColourGroup } from './parts/ColourGroup';
import { PageNumbers } from './parts/filters';
import { PartRow, phonesOf } from './parts/PartRow';
import { PartsBulkBar } from './parts/PartsBulkBar';
import { groupColours, ListMessage, num, PAGE_SIZE, plural, StatusTabs, useOpenGroups, usePartFilters, VIEW_LABELS } from './parts/usePartFilters';

type Dialog = { kind: 'part'; part?: PartDto } | { kind: 'receive' | 'adjust'; part: PartLookupDto } | null;

/**
 * Parts Catalogue: status tabs with counts, one row of search and filters, then the parts. Everyone can look things
 * up; storekeepers (and managers) also change rates in the list, stock in / adjust, add and edit parts, brands and
 * models, and change several ticked parts together from the bottom bar.
 */
export function PartsCatalogPage() {
  const { user } = useAuth();
  const role = user?.role;
  const { branchId, picker, isCentral, viewingOther, branchName } = useStoreBranch();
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

  // Ticks are dropped whenever the listed rows change.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const filters = usePartFilters({ branchId, views: PART_CATALOGUE_VIEWS, onChange: () => setSelected(new Set()) });
  const { view, update, brandIds, modelIds } = filters;
  const [dialog, setDialog] = useState<Dialog>(null);
  const [brandsOpen, setBrandsOpen] = useState(false);
  const listTop = useRef<HTMLDivElement>(null);
  const goTo = (p: number) => {
    update({ page: p > 1 ? String(p) : '' });
    listTop.current?.scrollIntoView({ block: 'start' });
  };

  const parts = useQuery({
    queryKey: ['parts', 'catalogue', filters.query],
    queryFn: () => api.get<PartCatalogueDto>(`/parts/catalogue?${toQueryString(filters.query)}`),
    placeholderData: keepPreviousData,
  });
  const rows = parts.data?.items ?? [];
  const total = parts.data?.total ?? 0;
  const totalGroups = parts.data?.totalGroups ?? 0;
  const shownPage = parts.data?.page ?? filters.page;
  const openGroups = useOpenGroups();

  // ── Ticking ──
  const tickable = rows.filter((p) => canEditRow(p) || hideable(p)).map((p) => p.id);
  const allTicked = tickable.length > 0 && tickable.every((id) => selected.has(id));
  /** Ticks these rows, or unticks them when all are ticked already. */
  const tick = (ids: string[]) => {
    const all = ids.every((id) => selected.has(id));
    const next = new Set(selected);
    for (const id of ids) {
      if (all) next.delete(id);
      else next.add(id);
    }
    setSelected(next);
  };
  const partRow = (p: PartLookupDto, inGroup = false) => (
    <PartRow
      key={p.id}
      part={p}
      manages={canEdit}
      canEdit={canEditRow(p) && view !== 'hidden'}
      canHide={hideable(p)}
      hiddenView={view === 'hidden'}
      inGroup={inGroup}
      checked={selected.has(p.id)}
      onCheck={() => tick([p.id])}
      onEdit={() => setDialog({ kind: 'part', part: p })}
      onStockIn={isStore && !isBranchStorekeeper ? () => setDialog({ kind: 'receive', part: p }) : undefined}
      onAdjust={isStore ? () => setDialog({ kind: 'adjust', part: p }) : undefined}
      adjustLabel={isBranchStorekeeper ? 'Request adjustment' : 'Adjust stock'}
    />
  );

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Parts Catalogue</h1>
          <p className="mt-0.5 text-sm text-slate-500">{parts.data ? `${plural(total, 'part')}${view === 'all' ? '' : ` · ${VIEW_LABELS[view]}`}` : 'Brand → Model → Parts'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          {picker}
          <PdfExportButton
            label="Download PDF"
            size="md"
            className="h-10 max-sm:flex-1"
            load={async () => {
              const all = await fetchAllPages((page) =>
                api.get<PartCatalogueDto>(`/parts/catalogue?${toQueryString({ ...filters.query, page, pageSize: 200 })}`),
              );
              const place = branchName || user?.branch?.name || (isCentral ? 'Central Store' : 'All branches');
              const headers = canEdit
                ? ['#', 'Code', 'Part name', 'Colour', 'Compatible phones', 'Categories', 'Stock', 'Alert at', 'Purchase', 'Branch', 'Customer', 'Warranty', 'Status']
                : ['#', 'Code', 'Part name', 'Colour', 'Compatible phones', 'Categories', 'Stock', 'Customer', 'Warranty'];
              return {
                title: 'Parts Catalogue',
                subtitle: `${place} · ${VIEW_LABELS[view]} · ${all.length} part${all.length === 1 ? '' : 's'}`,
                headers,
                landscape: true,
                rows: all.map((p, i) => {
                  const cats = p.categories.map(linkLabel).join(', ');
                  const phones = phonesOf(p);
                  const stockVal = p.stock ?? '—';
                  return canEdit
                    ? [
                        i + 1, p.code, p.name, p.color ?? '—', phones, cats || '—', stockVal, p.reorderLevel,
                        p.costPrice === null ? '—' : formatCurrency(p.costPrice),
                        p.branchSalePrice === null ? '—' : formatCurrency(p.branchSalePrice),
                        formatCurrency(p.sellingPrice),
                        p.warranty ?? '—',
                        p.isActive ? 'Active' : 'Inactive',
                      ]
                    : [i + 1, p.code, p.name, p.color ?? '—', phones, cats || '—', stockVal, formatCurrency(p.sellingPrice), p.warranty ?? '—'];
                }),
              };
            }}
          />
          <Button variant="secondary" onClick={() => setBrandsOpen(true)} aria-haspopup="dialog" className="h-10 px-3! whitespace-nowrap max-sm:flex-1"><Tags className="size-4" aria-hidden /> Brands &amp; models</Button>
          {canEdit && <Button onClick={() => setDialog({ kind: 'part' })} className="h-10 whitespace-nowrap max-sm:flex-1"><Plus className="size-4" aria-hidden /> Add part</Button>}
        </div>
      </div>

      <StatusTabs views={PART_CATALOGUE_VIEWS} labels={VIEW_LABELS} counts={parts.data?.counts ?? {}} view={view} onChange={(v) => update({ view: v })} />

      <div ref={listTop} className="theme-panel scroll-mt-3 rounded-xl bg-white ring-1 ring-slate-200/80">
        {filters.toolbar}
        <ListMessage
          error={parts.error}
          loading={!parts.data}
          empty={!rows.length}
          emptyText={filters.filtered ? 'No parts match' : view === 'all' ? 'No parts yet' : `Nothing under “${VIEW_LABELS[view]}”`}
          onRetry={() => void parts.refetch()}
          onShowAll={filters.filtered || view !== 'all' ? filters.showAll : undefined}
        />
        {!parts.error && rows.length > 0 && (
          <div className={`pl transition-opacity duration-150 ${parts.isPlaceholderData ? 'pointer-events-none opacity-60' : ''}`}>
            <div className={`pl-head ${canEdit ? '' : 'pl-view'}`}>
              {canEdit && (
                <input
                  type="checkbox"
                  checked={allTicked}
                  disabled={!tickable.length}
                  onChange={() => tick(tickable)}
                  aria-label="Select all on this page"
                  className="block size-5 cursor-pointer accent-brand-600"
                />
              )}
              {canEdit && <span className="pl-narrow">Select all on this page</span>}
              <span className="pl-wide">Part</span>
              <span className="pl-wide">Phones &amp; category</span>
              <span className="pl-wide">Stock</span>
              <span className={`pl-wide ${canEdit ? '' : 'text-right'}`}>{canEdit ? 'Rates' : 'Customer rate'}</span>
            </div>
            {groupColours(rows).map((g) => {
              if (g.parts.length === 1) return partRow(g.parts[0]!);
              const ids = g.parts.map((p) => p.id).filter((id) => tickable.includes(id));
              return (
                <ColourGroup
                  key={g.key}
                  parts={g.parts}
                  manages={canEdit}
                  open={openGroups.isOpen(g.key)}
                  onToggle={() => openGroups.toggle(g.key)}
                  tickable={ids.length}
                  ticked={ids.filter((id) => selected.has(id)).length}
                  onTick={() => tick(ids)}
                >
                  {g.parts.map((p) => partRow(p, true))}
                </ColourGroup>
              );
            })}
          </div>
        )}

        <PartsBulkBar rows={rows} selected={selected} onSelectedChange={setSelected} categories={filters.categories} canHide={canHide} hiddenView={view === 'hidden'}>
          {filters.filtersButton('md:hidden')}
          <p className="hidden text-sm text-slate-500 md:block">
            {total ? `${num((shownPage - 1) * PAGE_SIZE + 1)}–${num(Math.min(totalGroups, shownPage * PAGE_SIZE))} of ${num(totalGroups)}${totalGroups < total ? ` (${plural(total, 'part')} with colours)` : ''}` : 'No parts'}
            {canEdit && total > 0 && <span className="hidden xl:inline"> · Tick parts to change them together</span>}
          </p>
          <PageNumbers page={shownPage} pages={Math.max(1, Math.ceil(totalGroups / PAGE_SIZE))} onChange={goTo} />
        </PartsBulkBar>
      </div>

      {filters.drawer(total, parts.isPlaceholderData)}
      <BrandsDrawer
        open={brandsOpen}
        onClose={() => setBrandsOpen(false)}
        branchId={branchId || undefined}
        canAdd={canEdit}
        canEditRow={canEditRow}
        onPick={(brand, model) => {
          update({ brand, model: model ?? '' });
          setBrandsOpen(false);
        }}
      />

      <Modal open={dialog?.kind === 'part'} onClose={() => setDialog(null)} title={dialog?.kind === 'part' && dialog.part ? 'Edit part' : 'Add part'} size="lg">
        {dialog?.kind === 'part' && (
          <PartForm
            part={dialog.part}
            branchId={null}
            scope={isGlobalEditor ? { scope: 'global' } : { scope: 'effective' }}
            defaults={{ brandId: brandIds.length === 1 ? brandIds[0]! : null, deviceModelId: brandIds.length === 1 && modelIds.length === 1 ? modelIds[0]! : null }}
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
