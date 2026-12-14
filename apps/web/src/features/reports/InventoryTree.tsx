import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { InventoryReportRowDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { formatCurrency } from '@/lib/format';

type Row = InventoryReportRowDto;

/** The report's four levels, top to bottom, and what a part with nothing at that level is listed under. */
const LEVELS: { label: string; of: (r: Row) => string | null; none: (r: Row) => string }[] = [
  { label: 'Category', of: (r) => r.category, none: () => 'No category' },
  { label: 'Sub-Category', of: (r) => r.subcategory, none: () => 'No sub-category' },
  { label: 'Brand', of: (r) => r.brand, none: () => 'Any phone' },
  { label: 'Model', of: (r) => r.model, none: (r) => (r.brand ? 'Any model' : 'Any phone') },
];

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

/** Rows in Category → Sub-Category → Brand → Model → code order; blanks last at each level. */
export const sortByLevels = (rows: Row[]) =>
  [...rows].sort((a, b) => {
    for (const { of } of LEVELS) {
      const x = of(a);
      const y = of(b);
      if (x === null || y === null) {
        if (x !== y) return x === null ? 1 : -1;
        continue;
      }
      const c = byName(x, y);
      if (c) return c;
    }
    return byName(a.code, b.code) || byName(a.branchCode, b.branchCode);
  });

export const levelNames = (r: Row) => LEVELS.map((l) => l.of(r) ?? l.none(r));

type Group = { path: string; label: string; level: number; rows: Row[]; children: Group[] };

function group(rows: Row[], level = 0, parent = ''): Group[] {
  const def = LEVELS[level];
  if (!def) return [];
  const map = new Map<string, Row[]>();
  for (const r of rows) {
    const key = (def.of(r) ?? '').toLowerCase();
    const list = map.get(key);
    if (list) list.push(r);
    else map.set(key, [r]);
  }
  return [...map].map(([key, list]) => {
    const path = `${parent}/${encodeURIComponent(key)}`;
    return { path, label: def.of(list[0]!) ?? def.none(list[0]!), level, rows: list, children: group(list, level + 1, path) };
  });
}

const sum = (rows: Row[], of: (r: Row) => number) => rows.reduce((s, r) => s + of(r), 0);
const num = 'px-4 py-2 text-right tabular-nums whitespace-nowrap';

/** Inventory report as a tree: Category → Sub-Category → Brand → Model → parts, with totals on every level. */
export function InventoryTree({ rows, showBranch }: { rows: Row[]; showBranch: boolean }) {
  // Short reports start fully open, long ones as a list of categories.
  const [openAll, setOpenAll] = useState(rows.length <= 60);
  /** Groups that differ from `openAll`. */
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const tree = useMemo(() => group(rows), [rows]);
  const isOpen = (path: string) => openAll !== flipped.has(path);
  const toggle = (path: string) =>
    setFlipped((cur) => {
      const next = new Set(cur);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const setAll = (open: boolean) => (setOpenAll(open), setFlipped(new Set()));

  const renderGroup = (g: Group): React.ReactNode[] => {
    const open = isOpen(g.path);
    const low = g.rows.filter((r) => r.isLow).length;
    const out = g.rows.filter((r) => r.isOut).length;
    return [
      <tr key={g.path} className={`hover:bg-slate-50 ${g.level === 0 ? 'bg-slate-50 font-semibold' : 'font-medium'}`}>
        <td className="px-4 py-2" style={{ paddingLeft: `${1 + g.level * 1.25}rem` }}>
          <button type="button" onClick={() => toggle(g.path)} aria-expanded={open} className="flex items-center gap-1.5 text-left hover:text-brand-700">
            <ChevronRight className={`size-4 shrink-0 text-slate-400 transition-transform duration-150 ${open ? 'rotate-90' : ''}`} aria-hidden />
            <span>{g.label}</span>
            <span className="text-xs font-normal whitespace-nowrap text-slate-500">
              {LEVELS[g.level]!.label} · {g.rows.length} item{g.rows.length === 1 ? '' : 's'}
            </span>
          </button>
        </td>
        <td className={num}>{sum(g.rows, (r) => r.availableQty)}</td>
        <td className={num}>
          <span className={low ? 'text-amber-700' : 'text-slate-400'}>{low}</span> / <span className={out ? 'text-rose-700' : 'text-slate-400'}>{out}</span>
        </td>
        <td className={num}>{sum(g.rows, (r) => r.receivedInPeriod)}</td>
        <td className={num}>{sum(g.rows, (r) => r.dispatchedInPeriod)}</td>
        <td className={num}>{formatCurrency(sum(g.rows, (r) => r.stockValueAtCost))}</td>
      </tr>,
      ...(open ? (g.children.length ? g.children.flatMap(renderGroup) : g.rows.map(renderPart)) : []),
    ];
  };

  const renderPart = (r: Row) => (
    <tr key={`${r.branchId}:${r.partId}`} className="hover:bg-slate-50">
      <td className="px-4 py-2" style={{ paddingLeft: `${1 + LEVELS.length * 1.25 + 1.4}rem` }}>
        <span className="mr-2 font-mono text-xs font-semibold">{r.code}</span>
        {r.name}
        {r.color && <span className="ml-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{r.color}</span>}
        {showBranch && <span className="ml-1.5 text-xs text-slate-500">{r.branchCode}</span>}
      </td>
      <td className={num}>
        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${r.isOut ? 'bg-rose-50 text-rose-700' : r.isLow ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>{r.availableQty}</span>
      </td>
      <td className={`${num} text-xs`}>{r.isOut ? <span className="text-rose-700">Out</span> : r.isLow ? <span className="text-amber-700">Low</span> : <span className="text-slate-400">—</span>}</td>
      <td className={num}>{r.receivedInPeriod}</td>
      <td className={num}>{r.dispatchedInPeriod}</td>
      <td className={num}>{formatCurrency(r.stockValueAtCost)}</td>
    </tr>
  );

  return (
    <div className="space-y-2">
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={() => setAll(true)}>Expand all</Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => setAll(false)}>Collapse all</Button>
      </div>
      <div className="theme-panel overflow-x-auto rounded-lg bg-white ring-1 ring-slate-200">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-4 py-2.5 text-left font-medium">Category › Sub-Category › Brand › Model</th>
              {['Available', 'Low / Out', 'Received', 'Dispatched', 'Stock Value'].map((h) => (
                <th key={h} className="px-4 py-2.5 text-right font-medium whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {tree.length ? tree.flatMap(renderGroup) : (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">No parts match these filters</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
