import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { SlidersHorizontal, X } from 'lucide-react';
import {
  LINK_LIST_SEP,
  linkKey,
  linkLabel,
  PART_CATALOGUE_SORTS,
  parseLink,
  type BrandDto,
  type ModelDto,
  type PartCatalogueSort,
  type PartCatalogueView,
  type PartCategoryDto,
  type PartLookupDto,
} from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { inputClass } from '@/components/ui/Field';
import { quickRanges } from '@/components/ui/QuickDateRange';
import { joinList, MultiSelect, splitList } from '@/components/ui/MultiSelect';
import { api } from '@/lib/api-client';
import { toQueryString, useOptions } from '@/lib/crud';
import { formatCurrency } from '@/lib/format';
import { FilterField, RateRange, SearchBox } from './filters';

export const PAGE_SIZE = 50;
export const num = (n: number) => n.toLocaleString('en-IN');
export const plural = (n: number, word: string) => `${num(n)} ${n === 1 ? word : word.endsWith('y') ? `${word.slice(0, -1)}ies` : `${word}s`}`;

const NO_FILTERS = { q: '', brand: '', model: '', cat: '', min: '', max: '', from: '', to: '', partId: '', part: '' };
const SORT_LABELS: Record<PartCatalogueSort, string> = {
  name: 'Name A–Z',
  code: 'Code',
  recent: 'Newest first',
  stock: 'Stock: low to high',
  'stock-desc': 'Stock: high to low',
  price: 'Rate: low to high',
  'price-desc': 'Rate: high to low',
};

/** "1 Dec – 14 Dec 2026". */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * Search, filters, status tab, sorting and page of a parts list (Parts Catalogue, Stock), kept in the page address so
 * a refresh keeps them. Gives the API parameters and the ready-made toolbar and Filters drawer. The first of `views`
 * is the one a page opens with. With `dated` the list is a log (Ledger, Transfers): dates instead of rates and sorting.
 */
export function usePartFilters<V extends string>({ branchId, views, dated = false, noun = 'part', onChange }: {
  branchId: string;
  views: readonly [V, ...V[]];
  dated?: boolean;
  /** What the list holds, e.g. "transfer". */
  noun?: string;
  /** Called with every change, also of the page (e.g. to untick the rows). */
  onChange?: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  /** Changes filters in the address; anything but a page change goes back to page 1. */
  const update = (changes: Record<string, string>) => {
    onChange?.();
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
  const from = get('from');
  const to = get('to');
  const partId = get('partId');
  const view = views.find((v) => v === get('view')) ?? views[0];
  const sort = PART_CATALOGUE_SORTS.find((s) => s === get('sort')) ?? 'name';
  const page = Math.max(1, Math.floor(Number(get('page'))) || 1);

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
    ...(partId ? [{ key: 'part', label: `Only ${get('part') || 'one part'}`, remove: () => update({ partId: '', part: '' }) }] : []),
    ...(from || to ? [{ key: 'dates', label: from === to ? day(from) : from && to ? `${day(from)} – ${day(to)}` : from ? `From ${day(from)}` : `Up to ${day(to)}`, remove: () => update({ from: '', to: '' }) }] : []),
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

  const ranges = quickRanges(false);
  const picked = ranges.findIndex((r) => r.from === from && r.to === to);
  const dateFilter = (
    <select
      value={!from && !to ? '' : picked >= 0 ? String(picked) : 'custom'}
      onChange={(e) => {
        const r = ranges[Number(e.target.value)];
        if (e.target.value === 'custom') setDrawerOpen(true);
        else update({ from: (e.target.value && r?.from) || '', to: (e.target.value && r?.to) || '' });
      }}
      aria-label="Dates"
      className={inputClass}
    >
      <option value="">Any date</option>
      {ranges.map((r, i) => <option key={r.label} value={i}>{r.label}</option>)}
      <option value="custom">Choose dates…</option>
    </select>
  );

  const [drawerOpen, setDrawerOpen] = useState(false);
  const filterCount = brandIds.length + modelIds.length + links.length + (minPrice || maxPrice ? 1 : 0) + (from || to ? 1 : 0) + (partId ? 1 : 0);
  const filtersButton = (className = '') => (
    <Button variant="secondary" onClick={() => setDrawerOpen(true)} aria-haspopup="dialog" className={`h-10 shrink-0 ${className}`}>
      <SlidersHorizontal className="size-4" aria-hidden /> Filters
      {filterCount > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-brand-600 px-1.5 text-xs font-semibold text-white">{filterCount}</span>}
    </Button>
  );
  const toolbar = (
    <div className="@container border-b border-slate-200 p-3 md:p-4">
      <div className="flex gap-2 [&_input]:h-10 [&_select]:h-10">
        <SearchBox value={term} onChange={(q) => update({ q })} />
        {/* Where these do not fit, they are in the Filters drawer. */}
        {dated && <div className="hidden w-40 shrink-0 @min-[36rem]:block">{dateFilter}</div>}
        <div className={`hidden w-40 shrink-0 ${dated ? '@min-[48rem]:block' : '@min-[36rem]:block'}`}>{brandFilter}</div>
        <div className={`hidden w-44 shrink-0 ${dated ? '@min-[64rem]:block' : '@min-[52rem]:block'}`}>{modelFilter}</div>
        <div className={`hidden w-44 shrink-0 ${dated ? '@min-[78rem]:block' : '@min-[64rem]:block'}`}>{categoryFilter}</div>
        {!dated && <div className="hidden w-44 shrink-0 @min-[78rem]:block">{sortFilter}</div>}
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
  );
  const drawer = (total: number, loading: boolean) => (
    <Drawer
      open={drawerOpen}
      onClose={() => setDrawerOpen(false)}
      title="Filters"
      footer={
        <>
          <Button variant="link" onClick={() => update({ ...NO_FILTERS, q: term, sort: '' })}>Reset</Button>
          <Button onClick={() => setDrawerOpen(false)} className="ml-auto h-11 px-6!">{loading ? 'Loading…' : `Show ${plural(total, noun)}`}</Button>
        </>
      }
    >
      <div className="space-y-5">
        {dated && (
          <FilterField label="Dates">
            {dateFilter}
            <div className="mt-2 grid grid-cols-2 gap-2">
              {([['From', from, 'from', undefined, to], ['To', to, 'to', from, undefined]] as const).map(([label, value, key, min, max]) => (
                <label key={key} className="block text-xs text-slate-500">
                  {label}
                  <input type="date" value={value} min={min || undefined} max={max || undefined} onChange={(e) => update({ [key]: e.target.value })} className={`${inputClass} mt-1 max-md:text-base!`} />
                </label>
              ))}
            </div>
          </FilterField>
        )}
        <FilterField label="Brand">{brandFilter}</FilterField>
        <FilterField label="Model">{modelFilter}</FilterField>
        <FilterField label="Category / sub-category">{categoryFilter}</FilterField>
        {!dated && (
          <FilterField label="Customer rate">
            <RateRange key={`${minPrice}|${maxPrice}`} min={minPrice} max={maxPrice} onChange={(min, max) => update({ min, max })} />
          </FilterField>
        )}
        {!dated && <FilterField label="Sort by">{sortFilter}</FilterField>}
      </div>
    </Drawer>
  );

  return {
    view,
    page,
    brandIds,
    modelIds,
    categories: cats.data ?? [],
    filtered: chips.length > 0,
    update,
    showAll: () => update({ ...NO_FILTERS, view: views[0] === 'all' ? '' : 'all' }),
    /** Query parameters for the API. */
    query: {
      page,
      pageSize: PAGE_SIZE,
      branchId,
      search: term,
      brandId: brandIds.join(','),
      deviceModelId: modelIds.join(','),
      links: links.join(LINK_LIST_SEP),
      view,
      ...(dated ? { from, to, partId } : { minPrice, maxPrice, sort }),
    },
    toolbar,
    filtersButton,
    drawer,
  };
}

/** Round status tabs with counts; on phones the row scrolls sideways. */
export function StatusTabs<V extends string>({ views, labels, counts, view, onChange }: {
  views: readonly V[];
  labels: Record<V, string>;
  counts: Partial<Record<V, number>>;
  view: V;
  onChange: (view: string) => void;
}) {
  return (
    <nav aria-label="Part status" className="-mx-3 mb-4 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:-mx-5 sm:px-5 md:mx-0 md:flex-wrap md:px-0">
      {views.filter((v) => counts[v] !== undefined || v === view).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          onClick={() => onChange(v === views[0] ? '' : v)}
          className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-all duration-150 active:scale-[0.97] ${view === v ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'}`}
        >
          {labels[v]}
          <span className={`text-xs font-normal tabular-nums ${view === v ? 'opacity-75' : 'text-slate-500'}`}>{num(counts[v] ?? 0)}</span>
        </button>
      ))}
    </nav>
  );
}

export const VIEW_LABELS: Record<PartCatalogueView, string> = {
  all: 'All parts',
  in: 'In stock',
  need: 'To order',
  low: 'Low stock',
  out: 'Out of stock',
  nocat: 'No category',
  nocost: 'No purchase rate',
  inactive: 'Inactive',
  hidden: 'Deleted here',
};

/** Colours of one part follow each other in the list: puts them together under one key. */
export function groupColours<T extends PartLookupDto & { group: string }>(rows: T[]) {
  const groups: { key: string; parts: T[] }[] = [];
  for (const p of rows) {
    const last = groups.at(-1);
    if (last && last.key === p.group) last.parts.push(p);
    else groups.push({ key: p.group, parts: [p] });
  }
  return groups;
}

/** Which colour groups are open. */
export function useOpenGroups() {
  const [open, setOpen] = useState<Set<string>>(new Set());
  return {
    isOpen: (key: string) => open.has(key),
    toggle: (key: string) => {
      const next = new Set(open);
      if (!next.delete(key)) next.add(key);
      setOpen(next);
    },
  };
}

/** What a parts list shows instead of rows: loading, an error, or nothing found. Null when there are rows. */
export function ListMessage({ error, loading, empty, emptyText, onRetry, onShowAll, showAllLabel = 'Show all parts' }: {
  error: Error | null;
  loading: boolean;
  empty: boolean;
  emptyText: string;
  onRetry: () => void;
  /** Set when a filter or tab is on. */
  onShowAll?: () => void;
  showAllLabel?: string;
}): ReactNode {
  if (error) {
    return (
      <div className="px-6 py-16 text-center">
        <p className="font-medium">Could not load the list</p>
        <p className="mt-1 mb-4 text-sm text-slate-500">{error.message}</p>
        <Button variant="secondary" onClick={onRetry}>Try again</Button>
      </div>
    );
  }
  if (loading) return <p className="px-6 py-16 text-center text-sm text-slate-500">Loading…</p>;
  if (!empty) return null;
  return (
    <div className="px-6 py-16 text-center">
      <p className="text-lg font-medium">{emptyText}</p>
      {onShowAll && <button type="button" onClick={onShowAll} className="mt-1 text-sm font-medium text-brand-600 hover:underline">{showAllLabel}</button>}
    </div>
  );
}
