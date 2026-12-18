import { useState, type ReactNode } from 'react';
import { linkKey, linkLabel, parseLink, type PartCategoryDto, type PartLookupDto } from '@msm/shared';
import { useBulkRun } from '@/components/ui/BulkBar';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { inputClass } from '@/components/ui/Field';
import { useServiceList } from '@/features/masters/useServiceList';
import { api } from '@/lib/api-client';

type Need = 'category' | 'pct' | 'warranty' | 'number';
type Action = { value: string; label: string; need?: Need; danger?: boolean; warning?: string };

const PRESETS = [5, 10, 15, 20, 25, 30];
const GROUPS: [string, Action[]][] = [
  ['Category', [
    { value: 'cat:move', label: 'Move to category', need: 'category' },
    { value: 'cat:add', label: 'Also add to category', need: 'category' },
  ]],
  ['Rates', [
    { value: 'sellingPrice:up', label: 'Raise customer rate by %', need: 'pct' },
    { value: 'sellingPrice:down', label: 'Lower customer rate by %', need: 'pct' },
    { value: 'branchSalePrice:up', label: 'Raise branch rate by %', need: 'pct' },
    { value: 'branchSalePrice:down', label: 'Lower branch rate by %', need: 'pct' },
  ]],
  ['Details', [
    { value: 'warranty', label: 'Set warranty', need: 'warranty' },
    { value: 'alert', label: 'Set low-stock alert', need: 'number' },
  ]],
  ['Status', [
    { value: 'activate', label: 'Activate' },
    { value: 'deactivate', label: 'Deactivate', danger: true, warning: 'They will be hidden from selection lists.' },
  ]],
];
const HIDE: Action = {
  value: 'hide',
  label: 'Delete from this branch',
  danger: true,
  warning: 'Shared parts are deleted for this branch only: other branches keep them, and old jobs and stock records are not touched. Bring them back any time under “Deleted here”. Your own parts are skipped: use “Delete for good” for those.',
};
const DELETE: Action = {
  value: 'delete',
  label: 'Delete for good',
  danger: true,
  warning: 'Parts with stock, stock history or use on jobs or bills are skipped: deactivate those instead.',
};
const RESTORE: Action = { value: 'restore', label: 'Restore to this branch' };

type Props = {
  rows: PartLookupDto[];
  selected: Set<string>;
  onSelectedChange: (next: Set<string>) => void;
  categories: PartCategoryDto[];
  canHide: boolean;
  /** Listing the parts deleted from this branch: they can only be restored. */
  hiddenView: boolean;
};

/** Bottom bar of the parts list: page numbers (`children`), or the bulk editor once parts are ticked. */
export function PartsBulkBar({ children, ...props }: Props & { children: ReactNode }) {
  const ticked = props.selected.size > 0;
  return <ListBar dark={ticked}>{ticked ? <BulkEditor key={String(props.hiddenView)} {...props} /> : <ListBarRow>{children}</ListBarRow>}</ListBar>;
}

/** Bar that stays at the bottom of a parts list; dark while rows are ticked. */
export function ListBar({ dark, children }: { dark: boolean; children: ReactNode }) {
  return (
    <div className={`sticky bottom-0 z-20 rounded-b-xl border-t shadow-[0_-10px_24px_-18px_rgba(0,0,0,0.45)] ${dark ? 'border-transparent bg-[var(--app-text)] text-[var(--app-bg)]' : 'border-slate-200 bg-slate-50'}`}>
      {children}
    </div>
  );
}

export function ListBarRow({ children }: { children: ReactNode }) {
  return <div className="flex min-h-14 items-center justify-between gap-3 px-3 py-2 md:px-4">{children}</div>;
}

function BulkEditor({ rows, selected, onSelectedChange, categories, canHide, hiddenView }: Props) {
  const [value, setValue] = useState('');
  const warranties = useServiceList('PART_WARRANTY');
  const [target, setTarget] = useState('');
  const [asking, setAsking] = useState(false);
  const { busy, run } = useBulkRun({ selected, onSelectedChange, noun: 'part' });
  const groups: [string, Action[]][] = hiddenView ? [['Deleted here', [RESTORE]]] : [...GROUPS, ['Remove', [...(canHide ? [HIDE] : []), DELETE]]];
  const action = groups.flatMap(([, a]) => a).find((a) => a.value === value);
  const need = action?.need;
  const n = Number(target);
  const ready =
    !!action &&
    (need === 'pct' ? n > 0 && n <= 90 : need === 'number' ? target.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= 100_000 : need ? !!target : true);
  const things = `${selected.size} part${selected.size === 1 ? '' : 's'}`;
  const detail = !need ? '' : need === 'pct' ? ` (${target}%)` : `: ${need === 'category' && target ? linkLabel(parseLink(target)) : target}`;

  const apply = async (id: string) => {
    const part = rows.find((r) => r.id === id);
    if (!part) throw new Error('The part is no longer in the list');
    const patch = (data: object) => api.patch(`/parts/${id}`, data);
    switch (value) {
      case 'cat:move':
        return patch({ categories: [parseLink(target)] });
      case 'cat:add':
        // The server drops a category the part already has.
        return patch({ categories: [...part.categories, parseLink(target)] });
      case 'warranty':
        return patch({ warranty: target });
      case 'alert':
        return patch({ reorderLevel: n });
      case 'activate':
        return patch({ isActive: true });
      case 'deactivate':
        return patch({ isActive: false });
      case 'hide':
        return api.post(`/parts/${id}/hide`, {});
      case 'restore':
        return api.post(`/parts/${id}/unhide`, {});
      case 'delete':
        return api.delete(`/parts/${id}`);
      default: {
        const [field, way] = value.split(':') as ['sellingPrice' | 'branchSalePrice', 'up' | 'down'];
        const old = part[field];
        if (old === null) throw new Error(`${part.code} has no branch rate yet`);
        return patch({ [field]: Math.round(old * (1 + ((way === 'up' ? 1 : -1) * n) / 100)) });
      }
    }
  };

  const field = `${inputClass} h-11 py-0! md:h-10 max-md:text-base!`;
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) setAsking(true);
        }}
        className="flex flex-col gap-2.5 p-3 md:flex-row md:flex-wrap md:items-center md:px-4"
      >
        <p className="flex items-center justify-between gap-3 text-sm md:mr-1" aria-live="polite">
          <span className="font-semibold">{selected.size} selected</span>
          <button type="button" onClick={() => onSelectedChange(new Set())} className="py-1 text-sm underline-offset-4 opacity-80 hover:underline hover:opacity-100">Clear</button>
        </p>
        <select value={value} onChange={(e) => (setValue(e.target.value), setTarget(''))} aria-label="Action for the selected parts" className={`${field} md:w-60!`}>
          <option value="" disabled>Choose an action…</option>
          {groups.map(([label, list]) => (
            <optgroup key={label} label={label}>{list.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</optgroup>
          ))}
        </select>
        {need === 'category' && (
          <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Category" className={`${field} md:w-60!`}>
            <option value="" disabled>Choose category…</option>
            {categories.map((c) => (
              <optgroup key={c.name} label={c.name}>
                <option value={linkKey({ category: c.name, subcategory: null })}>{c.name}{c.subcategories.length ? ' (no sub-category)' : ''}</option>
                {c.subcategories.map((s) => <option key={s.name} value={linkKey({ category: c.name, subcategory: s.name })}>{c.name} › {s.name}</option>)}
              </optgroup>
            ))}
          </select>
        )}
        {need === 'warranty' && (
          <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Warranty" className={`${field} md:w-44!`}>
            <option value="" disabled>Choose warranty…</option>
            {warranties.map((w) => <option key={w} value={w}>{w}</option>)}
          </select>
        )}
        {need === 'number' && <input value={target} onChange={(e) => setTarget(e.target.value)} inputMode="numeric" placeholder="Pieces, e.g. 2" aria-label="Low-stock alert at" className={`${field} md:w-36!`} />}
        {need === 'pct' && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="relative w-24">
              <input value={target} onChange={(e) => setTarget(e.target.value)} inputMode="decimal" placeholder="0" aria-label="Percent" className={`${field} pr-7!`} />
              <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-slate-500">%</span>
            </span>
            {PRESETS.map((x) => (
              <button
                key={x}
                type="button"
                onClick={() => setTarget(String(x))}
                aria-pressed={target === String(x)}
                className={`h-9 rounded-full border border-current px-2.5 text-xs transition active:scale-95 ${target === String(x) ? 'font-semibold' : 'opacity-60 hover:opacity-100'}`}
              >
                {x}%
              </button>
            ))}
          </div>
        )}
        <Button type="submit" variant={action?.danger ? 'danger' : 'primary'} loading={!!busy} disabled={!ready} className="h-11 md:ml-auto md:h-10">Apply</Button>
      </form>
      <ConfirmDialog
        open={asking}
        title={`${action?.label}${detail}?`}
        message={`Apply to ${things}.${need === 'pct' ? ' New rates are rounded to whole rupees.' : ''}${action?.warning ? ` ${action.warning}` : ''}`}
        confirmLabel="Apply"
        danger={action?.danger}
        loading={!!busy}
        onConfirm={() => action && void run(action.label, apply).then(() => setAsking(false))}
        onClose={() => !busy && setAsking(false)}
      />
    </>
  );
}
