import { useSearchParams } from 'react-router';
import {
  SALES_CATEGORIES, SALES_CATEGORY_LABELS, SALES_CONDITION_LABELS, SALES_CONDITIONS, SALES_PAY_MODE_LABELS, SALES_PAY_MODES, SALES_REPORTS, salesReportsFor,
  type SalesReportColumn, type SalesReportDto, type SalesReportKey, type SalesSubcategoryDto, type SalesProductPage,
} from '@msm/shared';
import { Combobox } from '@/components/ui/Combobox';
import { ExportButtons } from '@/components/ui/ExportButtons';
import { inputClass } from '@/components/ui/Field';
import { FilterSelect } from '@/components/ui/Filters';
import { PageHeader } from '@/components/ui/PageHeader';
import { useSalesAccess } from './access';
import { useAuth } from '@/features/auth/auth-context';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { formatCurrency, formatDate, todayIso } from '@/lib/format';
import { DateRange, useSales } from './common';

const isNumber = (c: SalesReportColumn) => c.type !== 'text' && c.type !== 'date';
const show = (c: SalesReportColumn, v: string | number | null | undefined) =>
  v === null || v === undefined || v === '' ? '—' : c.type === 'money' ? formatCurrency(Number(v)) : c.type === 'percent' ? `${v}%` : c.type === 'date' ? formatDate(String(v)) : String(v);

/** All Sales reports on one page: pick a report, a period and filters. The address keeps them, so a report can be bookmarked. */
export function SalesReportsPage() {
  const { user } = useAuth();
  const { branchId, picker, branchName } = useStoreBranch();
  const [params, setParams] = useSearchParams();
  const { can } = useSalesAccess();
  const allowed = salesReportsFor(can);
  const get = (k: string) => params.get(k) ?? '';
  const key = (allowed.includes(get('report') as SalesReportKey) ? get('report') : allowed[0]) as SalesReportKey;
  const from = get('from') || todayIso();
  const to = get('to') || todayIso();
  const set = (patch: Record<string, string>) =>
    setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(patch)) (v ? n.set(k, v) : n.delete(k)); return n; }, { replace: true });

  const filters = { category: get('category'), subcategoryId: get('subcategoryId'), productId: get('productId'), brand: get('brand'), condition: get('condition'), gst: get('gst'), mode: get('mode') };
  const { data, isFetching, error } = useSales<SalesReportDto>(`reports/${key}`, { from, to, branchId, ...filters });
  const { data: subcategories } = useSales<SalesSubcategoryDto[]>('subcategories');
  const { data: names } = useSales<{ brands: string[] }>('products/names');
  const { data: products } = useSales<SalesProductPage>('products', { pageSize: 5000 });
  const money = key !== 'stock' && key !== 'purchase';
  const filtered = Object.values(filters).some(Boolean);

  return (
    <div>
      <PageHeader title="Sales Reports" description="Sales & Trading only. Service is not included." actions={picker} />
      <div className="mb-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <select value={key} onChange={(e) => set({ report: e.target.value })} aria-label="Report" className={`${inputClass} w-72! font-medium`}>
            {allowed.map((k) => <option key={k} value={k}>{SALES_REPORTS[k]}</option>)}
          </select>
          <DateRange from={from} to={to} onChange={(f, t) => set({ from: f, to: t })} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <FilterSelect value={filters.category} onChange={(category) => set({ category, subcategoryId: '' })} placeholder="All categories" options={SALES_CATEGORIES.map((c) => ({ value: c, label: SALES_CATEGORY_LABELS[c] }))} />
          <FilterSelect value={filters.subcategoryId} onChange={(subcategoryId) => set({ subcategoryId })} placeholder="All subcategories" options={(subcategories ?? []).filter((s) => !filters.category || s.category === filters.category).map((s) => ({ value: s.id, label: s.name }))} />
          <div className="w-64"><Combobox value={filters.productId} onChange={(productId) => set({ productId })} placeholder="All products" options={[{ value: '', label: 'All products' }, ...(products?.items ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))]} /></div>
          <FilterSelect value={filters.brand} onChange={(brand) => set({ brand })} placeholder="All brands" options={(names?.brands ?? []).map((b) => ({ value: b, label: b }))} />
          <FilterSelect value={filters.condition} onChange={(condition) => set({ condition })} placeholder="New and second-hand" options={SALES_CONDITIONS.map((c) => ({ value: c, label: SALES_CONDITION_LABELS[c] }))} />
          {money && <FilterSelect value={filters.gst} onChange={(gst) => set({ gst })} placeholder="GST and non-GST" options={[{ value: 'true', label: 'GST bills' }, { value: 'false', label: 'Non-GST bills' }]} />}
          {money && key !== 'cash' && key !== 'upi' && <FilterSelect value={filters.mode} onChange={(mode) => set({ mode })} placeholder="Any payment mode" options={SALES_PAY_MODES.map((m) => ({ value: m, label: SALES_PAY_MODE_LABELS[m] }))} />}
          {filtered && <button type="button" onClick={() => set(Object.fromEntries(Object.keys(filters).map((k) => [k, ''])))} className="text-sm font-medium text-brand-600 hover:underline">Clear filters</button>}
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error.message}</p>}
      {!data && !error && <p className="p-10 text-center text-sm text-slate-500">Loading…</p>}
      {data && (
        <div className={`transition-opacity duration-150 ${isFetching ? 'opacity-60' : ''}`}>
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div><h2 className="font-semibold">{data.title}</h2><p className="text-sm text-slate-500">{formatDate(from)} to {formatDate(to)} · {data.rows.length} rows{data.note && ` · ${data.note}`}</p></div>
            <ExportButtons
              title={data.title}
              subtitle={`${formatDate(from)} to ${formatDate(to)} · ${branchName || (user?.branch?.name ?? 'All branches')}`}
              headers={data.columns.map((c) => c.label)}
              rows={[...data.rows.map((r) => data.columns.map((c) => r[c.key])), ...(data.rows.length ? [data.columns.map((c, i) => (i === 0 ? 'Total' : data.totals[c.key]))] : [])]}
            />
          </div>
          <div className="theme-panel overflow-x-auto rounded-lg bg-white ring-1 ring-slate-200">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50"><tr>{data.columns.map((c) => <th key={c.key} className={`px-3 py-2.5 font-medium whitespace-nowrap text-slate-600 ${isNumber(c) ? 'text-right' : 'text-left'}`}>{c.label}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {!data.rows.length && <tr><td colSpan={data.columns.length} className="px-4 py-10 text-center text-slate-500">Nothing in this period</td></tr>}
                {data.rows.map((r, i) => <tr key={i} className="hover:bg-slate-50">{data.columns.map((c) => <td key={c.key} className={`px-3 py-2 ${isNumber(c) ? 'text-right whitespace-nowrap' : ''}`}>{show(c, r[c.key])}</td>)}</tr>)}
              </tbody>
              {data.rows.length > 0 && (
                <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-semibold"><tr>{data.columns.map((c, i) => <td key={c.key} className={`px-3 py-2.5 whitespace-nowrap ${isNumber(c) ? 'text-right' : ''}`}>{i === 0 ? 'Total' : data.totals[c.key] === undefined ? '' : show(c, data.totals[c.key])}</td>)}</tr></tfoot>
              )}
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
