import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus, SlidersHorizontal, Tags, X } from 'lucide-react';
import {
  LINK_LIST_SEP,
  linkKey,
  linkLabel,
  PART_CATALOGUE_SORTS,
  PART_CATALOGUE_VIEWS,
  parseLink,
  ROLES,
  STORE_ROLES,
  type BrandDto,
  type ModelDto,
  type PartCatalogueDto,
  type PartCatalogueSort,
  type PartCatalogueView,
  type PartCategoryDto,
  type PartDto,
  type PartLookupDto,
} from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { inputClass } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { joinList, MultiSelect, splitList } from '@/components/ui/MultiSelect';
import { useAuth } from '@/features/auth/auth-context';
import { StockForm } from '@/features/inventory/StockPage';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { api } from '@/lib/api-client';
import { toQueryString, useOptions } from '@/lib/crud';
import { formatCurrency } from '@/lib/format';
import { PartForm } from './PartForm';
import { BrandsDrawer } from './parts/BrandsDrawer';
import { ColourGroup } from './parts/ColourGroup';
import { FilterField, PageNumbers, RateRange, SearchBox } from './parts/filters';
import { PartRow } from './parts/PartRow';
import { PartsBulkBar } from './parts/PartsBulkBar';

type Dialog = { kind: 'part'; part?: PartDto } | { kind: 'receive' | 'adjust'; part: PartLookupDto } | null;

const VIEW_LABELS: Record<PartCatalogueView, string> = {
  all: 'All parts',
  in: 'In stock',
  low: 'Low stock',
  out: 'Out of stock',
  nocat: 'No category',
  nocost: 'No purchase rate',
  inactive: 'Inactive',
  hidden: 'Deleted here',
};
const SORT_LABELS: Record<PartCatalogueSort, string> = {
  name: 'Name A–Z',
  code: 'Code',
  recent: 'Newest first',
  stock: 'Stock: low to high',
  'stock-desc': 'Stock: high to low',
  price: 'Rate: low to high',
  'price-desc': 'Rate: high to low',
};
const PAGE_SIZE = 50;
const NO_FILTERS = { q: '', brand: '', model: '', cat: '', min: '', max: '' };
const num = (n: number) => n.toLocaleString('en-IN');
const plural = (n: number, word: string) => `${num(n)} ${word}${n === 1 ? '' : 's'}`;

/**
 * Parts Catalogue: status tabs with counts, one row of search and filters, then the parts. Everyone can look things
 * up; storekeepers (and managers) also change rates in the list, stock in / adjust, add and edit parts, brands and
 * models, and change several ticked parts together from the bottom bar. Filters live in the address, so a refresh
 * keeps them.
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

  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /** Changes filters in the address; anything but a page change goes back to page 1. Ticks are dropped with the rows. */
  const update = (changes: Record<string, string>) => {
    setSelected(new Set());
    setParams(
      (cur) => {
        const next = new URLSearchParams(cur);
        for (const [k, v] of Object.entries({ page: '', ...changes })) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace: true },
    );
  };

  const term = get('q');
  const brandIds = splitList(get('brand'));
  const modelIds = splitList(get('model'));
  const links = get('cat').split(LINK_LIST_SEP).filter(Boolean);
  const minPrice = get('min');
  const maxPrice = get('max');
  const view = PART_CATALOGUE_VIEWS.find((v) => v === get('view')) ?? 'all';
  const sort = PART_CATALOGUE_SORTS.find((s) => s === get('sort')) ?? 'name';
  const page = Math.max(1, Math.floor(Number(get('page'))) || 1);

  const [dialog, setDialog] = useState<Dialog>(null);
  const [drawer, setDrawer] = useState<'filters' | 'brands' | null>(null);
  const listTop = useRef<HTMLDivElement>(null);
  const goTo = (p: number) => {
    update({ page: p > 1 ? String(p) : '' });
    listTop.current?.scrollIntoView({ block: 'start' });
  };

  // Another branch has its own brands and models: start its list without the old ones.
  const lastBranch = useRef(branchId);
  useEffect(() => {
    if (lastBranch.current === branchId) return;
    lastBranch.current = branchId;
    update({ brand: '', model: '' });
  });

  const scope = { branchId: branchId || undefined };
  const brands = useOptions<BrandDto>('brands', scope);
  const [modelSearch, setModelSearch] = useState('');
  const models = useOptions<ModelDto>('models', { brandId: brandIds.join(','), search: modelSearch.trim() || undefined, ...scope }, { enabled: brandIds.length > 0 });
  /** Every model seen, so a ticked one keeps its name and brand while the list reloads or is searched. */
  const seenModels = useRef(new Map<string, ModelDto>());
  for (const m of models.items) seenModels.current.set(m.id, m);
  const cats = useQuery({ queryKey: ['part-categories', 'catalogue', branchId], queryFn: () => api.get<PartCategoryDto[]>(`/parts/categories?${toQueryString(scope)}`) });

  const parts = useQuery({
    queryKey: ['parts', 'catalogue', branchId, term, brandIds, modelIds, links, minPrice, maxPrice, view, sort, page],
    queryFn: () =>
      api.get<PartCatalogueDto>(`/parts/catalogue?${toQueryString({
        page,
        pageSize: PAGE_SIZE,
        branchId,
        search: term,
        brandId: brandIds.join(','),
        deviceModelId: modelIds.join(','),
        links: links.join(LINK_LIST_SEP),
        minPrice,
        maxPrice,
        view,
        sort,
      })}`),
    placeholderData: keepPreviousData,
  });
  const rows = parts.data?.items ?? [];
  const total = parts.data?.total ?? 0;
  const counts = parts.data?.counts ?? {};
  const totalGroups = parts.data?.totalGroups ?? 0;
  const pages = Math.max(1, Math.ceil(totalGroups / PAGE_SIZE));
  /** Colours of one part, listed under one row that opens. */
  const groups: { key: string; parts: PartLookupDto[] }[] = [];
  for (const p of rows) {
    if (groups.at(-1)?.key === p.group) groups.at(-1)!.parts.push(p);
    else groups.push({ key: p.group, parts: [p] });
  }
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const toggleGroup = (key: string) => {
    const next = new Set(openGroups);
    if (!next.delete(key)) next.add(key);
    setOpenGroups(next);
  };
  const shownPage = parts.data?.page ?? page;

  // ── Filters ──
  const brandName = (id: string) => brands.items.find((b) => b.id === id)?.name ?? 'Brand';
  const modelName = (id: string) => {
    const m = seenModels.current.get(id);
    return m ? `${m.brand.name} ${m.name}` : 'Model';
  };
  // Ticking another brand keeps the models already ticked; unticking a brand drops only that brand's models.
  const setBrands = (next: string[]) => {
    const dropped = brandIds.filter((id) => !next.includes(id));
    const keep = next.length ? modelIds.filter((id) => !dropped.includes(seenModels.current.get(id)?.brand.id ?? '')) : [];
    update({ brand: joinList(next), model: joinList(keep) });
  };
  const setModels = (next: string[]) => update({ model: joinList(next) });
  const setLinks = (next: string[]) => update({ cat: next.join(LINK_LIST_SEP) });

  const without = (list: string[], v: string) => list.filter((x) => x !== v);
  const rateLabel = minPrice && maxPrice ? `${formatCurrency(Number(minPrice))} – ${formatCurrency(Number(maxPrice))}` : minPrice ? `From ${formatCurrency(Number(minPrice))}` : `Up to ${formatCurrency(Number(maxPrice))}`;
  const chips: { key: string; label: string; remove: () => void }[] = [
    ...(term ? [{ key: 'q', label: `“${term}”`, remove: () => update({ q: '' }) }] : []),
    ...brandIds.map((id) => ({ key: id, label: brandName(id), remove: () => setBrands(without(brandIds, id)) })),
    ...modelIds.map((id) => ({ key: id, label: modelName(id), remove: () => setModels(without(modelIds, id)) })),
    ...links.map((l) => ({ key: l, label: linkLabel(parseLink(l)), remove: () => setLinks(without(links, l)) })),
    ...(minPrice || maxPrice ? [{ key: 'rate', label: rateLabel, remove: () => update({ min: '', max: '' }) }] : []),
  ];

  const linkOptions = (cats.data ?? []).flatMap((c) => [
    { value: linkKey({ category: c.name, subcategory: null }), label: c.name },
    ...c.subcategories.map((s) => ({ value: linkKey({ category: c.name, subcategory: s.name }), label: `${c.name} › ${s.name}` })),
  ]);
  const modelOptions = brandIds.length ? models.items.map((m) => ({ value: m.id, label: brandIds.length > 1 ? `${m.brand.name} ${m.name}` : m.name })) : [];
  const brandFilter = <MultiSelect value={brandIds} onChange={setBrands} options={brands.items.map((b) => ({ value: b.id, label: b.name }))} placeholder="All brands" summary={(n) => `${n} brands`} />;
  const modelFilter = (
    <MultiSelect
      value={modelIds}
      onChange={setModels}
      options={modelOptions}
      onSearchChange={setModelSearch}
      placeholder={brandIds.length ? 'All models' : 'Pick a brand first'}
      disabled={!brandIds.length}
      summary={(n) => (n === 1 ? modelName(modelIds[0]!) : `${n} models`)}
    />
  );
  const categoryFilter = <MultiSelect value={links} onChange={setLinks} options={linkOptions} placeholder="All categories" summary={(n) => `${n} categories`} />;
  const sortFilter = (
    <select value={sort} onChange={(e) => update({ sort: e.target.value === 'name' ? '' : e.target.value })} aria-label="Sort by" className={inputClass}>
      {PART_CATALOGUE_SORTS.filter((s) => !!branchId || !s.startsWith('stock')).map((s) => <option key={s} value={s}>{SORT_LABELS[s]}</option>)}
    </select>
  );
  const filterCount = brandIds.length + modelIds.length + links.length + (minPrice || maxPrice ? 1 : 0);
  const filtersButton = (className = '') => (
    <Button variant="secondary" onClick={() => setDrawer('filters')} aria-haspopup="dialog" className={`h-10 shrink-0 ${className}`}>
      <SlidersHorizontal className="size-4" aria-hidden /> Filters
      {filterCount > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-brand-600 px-1.5 text-xs font-semibold text-white">{filterCount}</span>}
    </Button>
  );

  // ── Ticking ──
  const tickable = rows.filter((p) => canEditRow(p) || hideable(p));
  const allTicked = tickable.length > 0 && tickable.every((p) => selected.has(p.id));
  const tick = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  };
  const tickGroup = (ids: string[]) => {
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
      onCheck={() => tick(p.id)}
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
          <Button variant="secondary" onClick={() => setDrawer('brands')} aria-haspopup="dialog" className="h-10 px-3! whitespace-nowrap max-sm:flex-1"><Tags className="size-4" aria-hidden /> Brands &amp; models</Button>
          {canEdit && <Button onClick={() => setDialog({ kind: 'part' })} className="h-10 whitespace-nowrap max-sm:flex-1"><Plus className="size-4" aria-hidden /> Add part</Button>}
        </div>
      </div>

      <nav aria-label="Part status" className="-mx-3 mb-4 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:-mx-5 sm:px-5 md:mx-0 md:flex-wrap md:px-0">
        {PART_CATALOGUE_VIEWS.filter((v) => counts[v] !== undefined || v === view).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => update({ view: v === 'all' ? '' : v })}
            className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-all duration-150 active:scale-[0.97] ${view === v ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'}`}
          >
            {VIEW_LABELS[v]}
            <span className={`text-xs font-normal tabular-nums ${view === v ? 'opacity-75' : 'text-slate-500'}`}>{num(counts[v] ?? 0)}</span>
          </button>
        ))}
      </nav>

      <div ref={listTop} className="theme-panel scroll-mt-3 rounded-xl bg-white ring-1 ring-slate-200/80">
        <div className="@container border-b border-slate-200 p-3 md:p-4">
          <div className="flex gap-2 [&_input]:h-10 [&_select]:h-10">
            <SearchBox value={term} onChange={(q) => update({ q })} />
            {/* Where these do not fit, they are in the Filters drawer. */}
            <div className="hidden w-40 shrink-0 @min-[36rem]:block">{brandFilter}</div>
            <div className="hidden w-44 shrink-0 @min-[52rem]:block">{modelFilter}</div>
            <div className="hidden w-44 shrink-0 @min-[64rem]:block">{categoryFilter}</div>
            <div className="hidden w-44 shrink-0 @min-[78rem]:block">{sortFilter}</div>
            {filtersButton()}
          </div>
          {chips.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              {chips.map((c) => (
                <button key={c.key} type="button" onClick={c.remove} aria-label={`Remove filter ${c.label}`} className="flex h-8 max-w-full items-center gap-1.5 rounded-full bg-brand-50 pr-2 pl-3 text-brand-800 transition hover:bg-brand-100 active:scale-[0.97]">
                  <span className="truncate">{c.label}</span>
                  <X className="size-3.5 shrink-0" aria-hidden />
                </button>
              ))}
              <button type="button" onClick={() => update(NO_FILTERS)} className="px-1 py-1.5 text-slate-500 underline-offset-4 hover:underline">Clear all</button>
            </div>
          )}
        </div>

        {parts.isError ? (
          <div className="px-6 py-16 text-center">
            <p className="font-medium">Could not load the parts</p>
            <p className="mt-1 mb-4 text-sm text-slate-500">{parts.error.message}</p>
            <Button variant="secondary" onClick={() => void parts.refetch()}>Try again</Button>
          </div>
        ) : !parts.data ? (
          <p className="px-6 py-16 text-center text-sm text-slate-500">Loading…</p>
        ) : rows.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-lg font-medium">{chips.length ? 'No parts match' : view === 'all' ? 'No parts yet' : `Nothing under “${VIEW_LABELS[view]}”`}</p>
            {(chips.length > 0 || view !== 'all') && (
              <button type="button" onClick={() => update({ ...NO_FILTERS, view: '' })} className="mt-1 text-sm font-medium text-brand-600 hover:underline">Show all parts</button>
            )}
          </div>
        ) : (
          <div className={`pl transition-opacity duration-150 ${parts.isPlaceholderData ? 'pointer-events-none opacity-60' : ''}`}>
            <div className={`pl-head ${canEdit ? '' : 'pl-view'}`}>
              {canEdit && (
                <input
                  type="checkbox"
                  checked={allTicked}
                  disabled={!tickable.length}
                  onChange={() => setSelected(allTicked ? new Set() : new Set(tickable.map((p) => p.id)))}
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
            {groups.map((g) => {
              if (g.parts.length === 1) return partRow(g.parts[0]!);
              const ids = g.parts.filter((p) => canEditRow(p) || hideable(p)).map((p) => p.id);
              return (
                <ColourGroup
                  key={g.key}
                  parts={g.parts}
                  manages={canEdit}
                  open={openGroups.has(g.key)}
                  onToggle={() => toggleGroup(g.key)}
                  tickable={ids.length}
                  ticked={ids.filter((id) => selected.has(id)).length}
                  onTick={() => tickGroup(ids)}
                >
                  {g.parts.map((p) => partRow(p, true))}
                </ColourGroup>
              );
            })}
          </div>
        )}

        <PartsBulkBar rows={rows} selected={selected} onSelectedChange={setSelected} categories={cats.data ?? []} canHide={canHide} hiddenView={view === 'hidden'}>
          {filtersButton('md:hidden')}
          <p className="hidden text-sm text-slate-500 md:block">
            {total ? `${num((shownPage - 1) * PAGE_SIZE + 1)}–${num(Math.min(totalGroups, shownPage * PAGE_SIZE))} of ${num(totalGroups)}${totalGroups < total ? ` (${plural(total, 'part')} with colours)` : ''}` : 'No parts'}
            {canEdit && total > 0 && <span className="hidden xl:inline"> · Tick parts to change them together</span>}
          </p>
          <PageNumbers page={shownPage} pages={pages} onChange={goTo} />
        </PartsBulkBar>
      </div>

      <Drawer
        open={drawer === 'filters'}
        onClose={() => setDrawer(null)}
        title="Filters"
        footer={
          <>
            <Button variant="link" onClick={() => update({ ...NO_FILTERS, q: term, sort: '' })}>Reset</Button>
            <Button onClick={() => setDrawer(null)} className="ml-auto h-11 px-6!">{parts.isPlaceholderData ? 'Loading…' : `Show ${plural(total, 'part')}`}</Button>
          </>
        }
      >
        <div className="space-y-5">
          <FilterField label="Brand">{brandFilter}</FilterField>
          <FilterField label="Model">{modelFilter}</FilterField>
          <FilterField label="Category / sub-category">{categoryFilter}</FilterField>
          <FilterField label="Customer rate">
            <RateRange key={`${minPrice}|${maxPrice}`} min={minPrice} max={maxPrice} onChange={(min, max) => update({ min, max })} />
          </FilterField>
          <FilterField label="Sort by">{sortFilter}</FilterField>
        </div>
      </Drawer>
      <BrandsDrawer
        open={drawer === 'brands'}
        onClose={() => setDrawer(null)}
        branchId={branchId || undefined}
        canAdd={canEdit}
        canEditRow={canEditRow}
        onPick={(brand, model) => {
          update({ brand, model: model ?? '' });
          setDrawer(null);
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
