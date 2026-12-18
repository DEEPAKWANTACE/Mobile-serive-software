import { useRef, useState } from 'react';
import { FolderPlus, ListPlus, Pencil, Plus, Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { CategoryUsageDto, PartCategoryDto } from '@msm/shared';
import { BulkBar } from '@/components/ui/BulkBar';
import { Button } from '@/components/ui/Button';
import { PdfExportButton } from '@/components/ui/ExportButtons';
import { IconAction } from '@/components/ui/IconAction';
import { Card } from '@/components/ui/Card';
import { inputClass } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { CatalogScopePicker } from '@/features/catalog/CatalogScopePicker';
import { api } from '@/lib/api-client';
import { toQueryString } from '@/lib/crud';

/** Part categories and subcategories (e.g. Combo › Vivo Combo): create, rename and remove in one place. */
export function PartCategoriesPage() {
  const queryClient = useQueryClient();
  const [scopeBranch, setScopeBranch] = useState('');
  const [catName, setCatName] = useState('');
  const [subParent, setSubParent] = useState('');
  const [subName, setSubName] = useState('');
  const subInput = useRef<HTMLInputElement>(null);
  const params = { scope: scopeBranch ? 'branch' : 'effective', branchId: scopeBranch || undefined };
  const q = useQuery({ queryKey: ['part-categories', params], queryFn: () => api.get<PartCategoryDto[]>(`/parts/categories?${toQueryString(params)}`) });
  const body = (extra: object) => ({ ...extra, branchId: scopeBranch || undefined });
  const done = (msg: string) => () => {
    toast.success(msg);
    void queryClient.invalidateQueries({ queryKey: ['part-categories'] });
  };
  const create = useMutation({
    mutationFn: (v: { name: string; parent?: string }) => api.post('/parts/categories', body(v)),
    onSuccess: (_d, v) => {
      if (v.parent) setSubName('');
      else setCatName('');
      done(v.parent ? `Subcategory “${v.name}” added to ${v.parent}` : `Category “${v.name}” added`)();
    },
    onError: (e) => toast.error(e.message),
  });
  /** "+ Subcategory" on a category card: pick it in the subcategory box and jump there. */
  const startSub = (parentName: string) => {
    setSubParent(parentName);
    subInput.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => subInput.current?.focus(), 250);
  };
  const rename = useMutation({ mutationFn: (v: { from: string; to: string; parent?: string }) => api.post('/parts/categories/rename', body(v)), onSuccess: done('Renamed'), onError: (e) => toast.error(e.message) });
  const [removing, setRemoving] = useState<{ name: string; parent?: string } | null>(null);

  const ask = (from: string, parentName?: string) => {
    const to = window.prompt(`Rename “${from}” to:`, from)?.trim();
    if (to && to !== from) rename.mutate({ from, to, parent: parentName });
  };
  const del = (n: string, parentName?: string) => setRemoving({ name: n, parent: parentName });
  const items = q.data ?? [];
  // Ticked rows: a main category is its name; a subcategory is "parent\u0000name".
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const key = (n: string, parentName?: string) => (parentName ? `${parentName}\u0000${n}` : n);
  const tick = (k: string) => setSelected((cur) => {
    const next = new Set(cur);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    return next;
  });
  const removeKey = (k: string) => {
    const [a, b] = k.split('\u0000');
    // A subcategory goes with its main category when both are ticked.
    if (b !== undefined && selected.has(a!)) return Promise.resolve();
    return api.post('/parts/categories/delete', body(b !== undefined ? { name: b, parent: a } : { name: a }));
  };
  const box = 'size-4 cursor-pointer accent-brand-600';
  return (
    <div className="space-y-4">
      <PageHeader
        title="Part Categories"
        description="Main categories and subcategories used to group spare parts, purchase orders and profit reports"
        actions={
          <PdfExportButton
            label="Download PDF"
            size="md"
            className="h-10"
            disabled={!items.length}
            load={async () => ({
              title: 'Part Categories List',
              subtitle: `${items.length} categor${items.length === 1 ? 'y' : 'ies'}`,
              headers: ['#', 'Category', 'Subcategories'],
              rows: items.map((c, i) => [i + 1, c.name, c.subcategories.map((s) => s.name).join(', ') || '—']),
            })}
          />
        }
      />
      <CatalogScopePicker value={scopeBranch} onChange={setScopeBranch} />
      {/* One row of same-height controls per box; the subcategory box has more to fill, so it is wider. */}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card title="New category" subtitle="A main group of spare parts" icon={FolderPlus}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (catName.trim().length < 2) return toast.error('Enter the category name (at least 2 letters)');
              create.mutate({ name: catName.trim() });
            }}
          >
            <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="new-cat">Category name</label>
            <div className="flex items-center gap-2">
              <input id="new-cat" value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="e.g. Combo, Back Panel, Charging Flex" className={`${inputClass} h-10 py-0! min-w-0 flex-1`} />
              <Button type="submit" className="h-10 shrink-0 whitespace-nowrap" loading={create.isPending && !create.variables?.parent}><Plus className="size-4" aria-hidden /> Add category</Button>
            </div>
            <p className="mt-1.5 text-xs text-slate-500">It appears in the list below; add subcategories to it in the next box.</p>
          </form>
        </Card>
        <Card title="Add a subcategory" subtitle="A smaller group inside a category" icon={ListPlus}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!subParent) return toast.error('First pick the category it belongs to');
              if (subName.trim().length < 2) return toast.error('Enter the subcategory name (at least 2 letters)');
              create.mutate({ name: subName.trim(), parent: subParent });
            }}
          >
            <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="sub-parent">1. Inside category</label>
                <select id="sub-parent" value={subParent} onChange={(e) => setSubParent(e.target.value)} className={`${inputClass} h-10 py-0!`}>
                  <option value="">Pick a category</option>
                  {items.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="sub-name">2. Subcategory name</label>
                <input
                  id="sub-name"
                  ref={subInput}
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  disabled={!subParent}
                  placeholder={subParent ? `e.g. Vivo ${subParent}` : 'Pick a category first'}
                  className={`${inputClass} h-10 py-0!`}
                />
              </div>
              <Button type="submit" className="h-10 whitespace-nowrap" disabled={!subParent} loading={create.isPending && !!create.variables?.parent}><Plus className="size-4" aria-hidden /> Add subcategory</Button>
            </div>
            <p className="mt-1.5 text-xs text-slate-500">{subParent ? <>Will be added under <b>{subParent}</b>.</> : 'Example: Combo › Vivo Combo.'}</p>
          </form>
        </Card>
      </div>
      <BulkBar
        selected={selected}
        onSelectedChange={setSelected}
        noun="category"
        actions={[{ label: 'Remove', danger: true, confirm: 'The ticked categories and subcategories are removed. Parts listed under them just lose that category and keep any others. To move parts to another category instead, use Remove on one category.', run: removeKey }]}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        {items.map((c) => (
          <Card
            key={c.name}
            title={
              <label className="flex items-center gap-2">
                <input type="checkbox" className={box} checked={selected.has(key(c.name))} onChange={() => tick(key(c.name))} aria-label={`Select ${c.name}`} />
                {`${c.name} (${c.count} part${c.count === 1 ? '' : 's'})`}
              </label>
            }
            actions={
              <span className="flex items-center gap-1">
                <Button size="sm" variant="secondary" onClick={() => startSub(c.name)}><Plus className="size-3.5" aria-hidden /> Subcategory</Button>
                <IconAction icon={Pencil} label={`Rename ${c.name}`} onClick={() => ask(c.name)} />
                <IconAction icon={Trash2} tone="danger" label={`Remove ${c.name}`} onClick={() => del(c.name)} />
              </span>
            }
          >
            {c.subcategories.length === 0 ? (
              <p className="text-sm text-slate-500">No subcategories.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {c.subcategories.map((s) => (
                  <li key={s.name} className="flex items-center justify-between py-1.5">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" className={box} checked={selected.has(key(s.name, c.name))} onChange={() => tick(key(s.name, c.name))} aria-label={`Select ${s.name}`} />
                      <span>{s.name} <span className="text-xs text-slate-500">({s.count})</span></span>
                    </label>
                    <span className="flex items-center gap-0.5">
                      <IconAction icon={Pencil} label={`Rename ${s.name}`} onClick={() => ask(s.name, c.name)} />
                      <IconAction icon={Trash2} tone="danger" label={`Remove ${s.name}`} onClick={() => del(s.name, c.name)} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ))}
        {!q.isLoading && items.length === 0 && <p className="text-sm text-slate-500">No categories yet — add the first one above.</p>}
      </div>
      <Modal open={!!removing} onClose={() => setRemoving(null)} title={removing ? `Remove “${removing.parent ? `${removing.parent} › ` : ''}${removing.name}”` : ''} size="lg">
        {removing && (
          <RemoveCategory
            target={removing}
            categories={items}
            branchId={scopeBranch || undefined}
            onDone={(changed) => {
              setRemoving(null);
              if (changed) done('Removed')();
            }}
          />
        )}
      </Modal>
    </div>
  );
}

/**
 * Before removing a category: lists the parts listed under it, then either moves them to another category or
 * just takes this category off them (they keep any others; a part may be left with no category).
 */
function RemoveCategory({ target, categories, branchId, onDone }: {
  target: { name: string; parent?: string };
  categories: PartCategoryDto[];
  branchId?: string;
  onDone: (changed: boolean) => void;
}) {
  const usage = useQuery({
    queryKey: ['part-categories', 'usage', target, branchId],
    queryFn: () => api.get<CategoryUsageDto[]>(`/parts/categories/usage?${toQueryString({ ...target, branchId })}`),
  });
  const [mode, setMode] = useState<'unlink' | 'move'>('unlink');
  const [toCat, setToCat] = useState('');
  const [toSub, setToSub] = useState('');
  const isTarget = (c: string, s = '') => (target.parent ? c === target.parent && s === target.name : c === target.name);
  const subs = categories.find((c) => c.name === toCat)?.subcategories ?? [];
  const remove = useMutation({
    mutationFn: () =>
      api.post('/parts/categories/delete', {
        name: target.name,
        parent: target.parent,
        branchId,
        ...(mode === 'move' && { moveTo: { category: toCat, subcategory: toSub || undefined } }),
      }),
    onSuccess: () => onDone(true),
    onError: (e) => toast.error(e.message),
  });
  const rows = usage.data ?? [];
  const moveInvalid = mode === 'move' && (!toCat || isTarget(toCat, toSub));
  const label = target.parent ? `${target.parent} › ${target.name}` : target.name;

  return (
    <div className="space-y-4">
      {usage.isLoading ? (
        <p className="text-sm text-slate-500">Checking which parts use it…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-600">No part is listed under “{label}”. It can be removed straight away.</p>
      ) : (
        <>
          <p className="text-sm text-slate-700"><b>{rows.length} part{rows.length === 1 ? ' is' : 's are'}</b> listed under “{label}”:</p>
          <div className="max-h-64 overflow-auto rounded-md border border-slate-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
                <tr><th className="px-3 py-1.5">Code</th><th className="px-3 py-1.5">Part</th><th className="px-3 py-1.5">Phone</th><th className="px-3 py-1.5">Other categories</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-1.5 font-mono text-xs font-semibold">{p.code}</td>
                    <td className="px-3 py-1.5">{p.name}{p.color ? ` · ${p.color}` : ''}</td>
                    <td className="px-3 py-1.5 text-slate-600">{[p.brand, p.model].filter(Boolean).join(' ') || 'Any phone'}</td>
                    <td className="px-3 py-1.5 text-slate-600">{p.otherCategories.join(', ') || <span className="text-slate-400">none</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="space-y-2 text-sm">
            <label className="flex items-start gap-2">
              <input type="radio" checked={mode === 'unlink'} onChange={() => setMode('unlink')} className="mt-0.5 accent-brand-600" />
              <span><b>Just remove “{label}” from these parts.</b> They keep their other categories; a part with no other category is left with none.</span>
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" checked={mode === 'move'} onChange={() => setMode('move')} className="mt-0.5 accent-brand-600" />
              <span><b>Move them to another category:</b></span>
            </label>
            {mode === 'move' && (
              <div className="ml-6 flex flex-wrap gap-2">
                <select value={toCat} onChange={(e) => (setToCat(e.target.value), setToSub(''))} className={`${inputClass} w-56!`} aria-label="Move to category">
                  <option value="">Pick a category</option>
                  {categories.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                </select>
                <select value={toSub} onChange={(e) => setToSub(e.target.value)} disabled={!toCat} className={`${inputClass} w-56!`} aria-label="Move to subcategory">
                  <option value="">No subcategory</option>
                  {subs.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
                </select>
                {toCat && isTarget(toCat, toSub) && <span className="self-center text-xs text-red-600">That is the category being removed</span>}
              </div>
            )}
          </div>
        </>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => onDone(false)} disabled={remove.isPending}>Cancel</Button>
        <Button variant="danger" onClick={() => remove.mutate()} disabled={usage.isLoading || moveInvalid} loading={remove.isPending}>
          {rows.length && mode === 'move' ? 'Move parts and remove' : 'Remove'}
        </Button>
      </div>
    </div>
  );
}
