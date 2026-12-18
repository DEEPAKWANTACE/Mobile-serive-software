import { useState, type Ref } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, Smartphone } from 'lucide-react';
import type { Paginated, PartFitDto, PartLookupDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { inputClass } from '@/components/ui/Field';
import { api } from '@/lib/api-client';
import { toQueryString } from '@/lib/crud';
import { formatCurrency } from '@/lib/format';

/** A part on the job sheet: what the customer is quoted. Stock is shown, never changed. */
export type QuotedPick = {
  partId: string;
  code: string;
  name: string;
  color: string | null;
  unitPrice: number;
  quantity: number;
  stock: number | null;
  fits?: PartFitDto[];
};

type CompatiblePartInfo = {
  code: string;
  name: string;
  color: string | null;
  fits: PartFitDto[];
};

export const quotedTotal = (picks: { unitPrice: number; quantity: number }[]) =>
  Math.round(picks.reduce((sum, p) => sum + p.unitPrice * p.quantity, 0) * 100) / 100;

export function StockBadge({ qty, reorderLevel = 0 }: { qty: number | null; reorderLevel?: number }) {
  if (qty === null) return <span className="text-xs text-slate-400">—</span>;
  const tone = qty > reorderLevel ? 'bg-emerald-50 text-emerald-700' : qty > 0 ? 'bg-amber-50 text-amber-700' : 'bg-rose-50 text-rose-700';
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{qty > 0 ? `${qty} in stock` : 'Out of stock'}</span>;
}

const partLabel = (p: { name: string; color: string | null }) => `${p.name}${p.color ? ` · ${p.color}` : ''}`;

function groupFitsByBrand(fits: PartFitDto[]) {
  const groups = new Map<string, { brandId: string; brandName: string; anyModel: boolean; models: { id: string; name: string }[] }>();
  for (const f of fits) {
    let g = groups.get(f.brand.id);
    if (!g) {
      g = { brandId: f.brand.id, brandName: f.brand.name, anyModel: false, models: [] };
      groups.set(f.brand.id, g);
    }
    if (!f.model) {
      g.anyModel = true;
    } else if (!g.models.some((m) => m.id === f.model!.id)) {
      g.models.push(f.model);
    }
  }
  return [...groups.values()];
}

function CompatibleModelsButton({ fits, onClick }: { fits: PartFitDto[]; onClick: () => void }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }}
      title="View compatible models"
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium whitespace-nowrap text-slate-700 transition-all duration-150 hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 active:scale-[0.97]"
    >
      <Smartphone className="size-3.5 text-slate-500" aria-hidden />
      <span>Compatible models{fits.length ? ` (${fits.length})` : ''}</span>
    </button>
  );
}

function CompatibleModelsModal({
  part,
  currentModelId,
  onClose,
}: {
  part: CompatiblePartInfo | null;
  currentModelId?: string | null;
  onClose: () => void;
}) {
  const groups = part ? groupFitsByBrand(part.fits) : [];
  return (
    <Modal open={!!part} onClose={onClose} title="Compatible models" size="md">
      {part && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3">
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-700">{part.code}</span>
            <span className="font-medium text-slate-900">{partLabel(part)}</span>
          </div>
          {!groups.length ? (
            <p className="rounded-md bg-slate-50 px-3 py-3 text-sm text-slate-600">
              Fits <span className="font-medium text-slate-800">any phone</span> — no specific brand or model was selected when this part was created.
            </p>
          ) : (
            <div className="space-y-3">
              {groups.map((g) => (
                <div key={g.brandId} className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-800">{g.brandName}</span>
                    {g.models.length > 0 && (
                      <span className="text-xs text-slate-500">
                        {g.models.length} model{g.models.length === 1 ? '' : 's'}
                        {g.anyModel ? ' + any model' : ''}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {g.anyModel && (
                      <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                        Any model of {g.brandName}
                      </span>
                    )}
                    {g.models.map((m) => {
                      const isCurrent = !!currentModelId && m.id === currentModelId;
                      return (
                        <span
                          key={m.id}
                          className={`rounded-full border px-2.5 py-0.5 text-xs ${
                            isCurrent
                              ? 'border-brand-300 bg-brand-50 font-semibold text-brand-700'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          {m.name}
                          {isCurrent ? ' (Selected)' : ''}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="flex justify-end pt-1">
            <Button variant="secondary" size="sm" onClick={onClose}>Close</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/**
 * Parts of the chosen model with code, stock and customer rate; tap "Add" to put one on the job sheet.
 * Without a model (manual device), type to search every part.
 */
export function QuotedPartsEditor({
  modelId,
  modelLabel,
  branchId,
  value,
  onChange,
}: {
  modelId: string | null;
  modelLabel?: string;
  /** Branch whose stock is shown ('' = the user's own branch). */
  branchId: string;
  value: QuotedPick[];
  onChange: (next: QuotedPick[]) => void;
}) {
  const [search, setSearch] = useState('');
  const [viewingPart, setViewingPart] = useState<CompatiblePartInfo | null>(null);
  const term = search.trim();
  const parts = useQuery({
    queryKey: ['parts', 'cco-stock', 'job', modelId, branchId, term],
    queryFn: () =>
      api.get<Paginated<PartLookupDto>>(`/parts/cco-stock?${toQueryString({
        pageSize: 100,
        branchId: branchId || undefined,
        deviceModelId: term ? undefined : (modelId ?? undefined),
        search: term || undefined,
      })}`),
    enabled: !!modelId || term.length > 0,
  });
  const rows = parts.data?.items ?? [];
  const picked = new Map(value.map((p) => [p.partId, p]));

  const add = (p: PartLookupDto) => {
    const cur = picked.get(p.id);
    if (cur) return onChange(value.map((v) => (v.partId === p.id ? { ...v, quantity: Math.min(20, v.quantity + 1) } : v)));
    onChange([...value, { partId: p.id, code: p.code, name: p.name, color: p.color, unitPrice: p.sellingPrice, quantity: 1, stock: p.stock, fits: p.fits }]);
  };
  const setQty = (partId: string, quantity: number) =>
    onChange(quantity < 1 ? value.filter((v) => v.partId !== partId) : value.map((v) => (v.partId === partId ? { ...v, quantity: Math.min(20, quantity) } : v)));

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={modelId ? `Search other parts (code or name) — showing ${modelLabel ?? 'this model'}` : 'Type a part code or name'}
          aria-label="Search parts"
          className={`${inputClass} pl-8!`}
        />
      </div>

      {!modelId && !term ? (
        <p className="text-sm text-slate-500">Choose the model above to see its parts, or search by code or name.</p>
      ) : parts.isLoading ? (
        <p className="text-sm text-slate-500">Loading parts…</p>
      ) : !rows.length ? (
        <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-500">
          {term ? `No part matches “${term}”.` : `No parts are listed for ${modelLabel ?? 'this model'} yet. The storekeeper can add them under Parts Catalogue.`}
        </p>
      ) : (
        <div className="max-h-72 overflow-auto rounded-md border border-slate-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-3 py-1.5 font-medium">Code</th>
                <th className="px-3 py-1.5 font-medium">Part name</th>
                <th className="px-3 py-1.5 text-right font-medium">Stock</th>
                <th className="px-3 py-1.5 text-right font-medium">Price</th>
                <th className="px-3 py-1.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((p) => {
                const inList = picked.get(p.id);
                return (
                  <tr key={p.id} className={inList ? 'bg-brand-50/60' : ''}>
                    <td className="px-3 py-1.5 font-mono text-xs font-semibold whitespace-nowrap">{p.code}</td>
                    <td className="px-3 py-1.5">
                      <div>{partLabel(p)}</div>
                      {(p.category || p.subcategory) && <span className="block text-xs text-slate-500">{[p.category, p.subcategory].filter(Boolean).join(' › ')}</span>}
                      <div className="mt-1">
                        <CompatibleModelsButton fits={p.fits} onClick={() => setViewingPart(p)} />
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-right"><StockBadge qty={p.stock} reorderLevel={p.reorderLevel} /></td>
                    <td className="px-3 py-1.5 text-right font-medium whitespace-nowrap">{formatCurrency(p.sellingPrice)}</td>
                    <td className="px-3 py-1.5 text-right">
                      <button
                        type="button"
                        onClick={() => add(p)}
                        className="rounded-md bg-brand-600 px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-white hover:bg-brand-700"
                      >
                        {inList ? `+1 (${inList.quantity})` : 'Add'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {value.length > 0 && <QuotedPartsList picks={value} onQty={setQty} currentModelId={modelId} />}
      <CompatibleModelsModal part={viewingPart} currentModelId={modelId} onClose={() => setViewingPart(null)} />
    </div>
  );
}

/**
 * Compact picker for the job sheet form, styled like the Brand / Model fields: type a code or name, or open the
 * list of the chosen model's parts; each pick is added below with quantity controls. Optional.
 */
export function QuotedPartsPicker({ modelId, branchId, value, onChange, inputRef }: {
  modelId: string | null;
  /** Focus it to open the parts list (e.g. right after a model is picked). */
  inputRef?: Ref<HTMLInputElement>;
  /** Branch whose stock is shown ('' = the user's own branch). */
  branchId: string;
  value: QuotedPick[];
  onChange: (next: QuotedPick[]) => void;
}) {
  const [search, setSearch] = useState('');
  const [viewingPart, setViewingPart] = useState<CompatiblePartInfo | null>(null);
  const term = search.trim();
  const parts = useQuery({
    queryKey: ['parts', 'cco-stock', 'job-picker', modelId, branchId, term],
    queryFn: () =>
      api.get<Paginated<PartLookupDto>>(`/parts/cco-stock?${toQueryString({
        pageSize: 100,
        branchId: branchId || undefined,
        deviceModelId: term ? undefined : (modelId ?? undefined),
        search: term || undefined,
      })}`),
    enabled: !!modelId || term.length > 0,
  });
  const rows = parts.data?.items ?? [];

  // Ticking adds the part (qty 1); unticking takes it off. Parts ticked under another search stay ticked.
  const pickIds = (ids: string[]) => {
    const keep = value.filter((v) => ids.includes(v.partId));
    const added = ids
      .filter((id) => !value.some((v) => v.partId === id))
      .map((id) => rows.find((r) => r.id === id))
      .filter((p): p is PartLookupDto => !!p)
      .map((p) => ({ partId: p.id, code: p.code, name: p.name, color: p.color, unitPrice: p.sellingPrice, quantity: 1, stock: p.stock, fits: p.fits }));
    onChange([...keep, ...added]);
  };
  const setQty = (partId: string, quantity: number) =>
    onChange(quantity < 1 ? value.filter((v) => v.partId !== partId) : value.map((v) => (v.partId === partId ? { ...v, quantity: Math.min(20, quantity) } : v)));
  const total = quotedTotal(value);

  return (
    <div className="space-y-2">
      <MultiSelect
        value={value.map((v) => v.partId)}
        onChange={pickIds}
        onSearchChange={setSearch}
        inputRef={inputRef}
        holdOpen={!!viewingPart}
        placeholder={modelId ? 'Tick parts of this model, or type code / name' : 'Type a part code or name'}
        summary={(n) => `${n} part${n === 1 ? '' : 's'} · ${formatCurrency(total)}`}
        emptyText={parts.isLoading ? 'Loading parts…' : !modelId && !term ? 'Type a part code or name' : 'No part found'}
        options={rows.map((p) => ({
          value: p.id,
          label: `${p.code} · ${partLabel(p)}`,
          badge: <StockBadge qty={p.stock} reorderLevel={p.reorderLevel} />,
          action: <CompatibleModelsButton fits={p.fits} onClick={() => setViewingPart(p)} />,
          hint: formatCurrency(p.sellingPrice),
        }))}
        footer={
          value.length > 0 ? (
            <div className="flex items-center justify-between font-semibold">
              <span>{value.length} part{value.length === 1 ? '' : 's'} ticked</span>
              <span className="tabular-nums">Total {formatCurrency(total)}</span>
            </div>
          ) : null
        }
      />
      {value.length > 0 && <QuotedPartsList picks={value} onQty={setQty} currentModelId={modelId} />}
      <CompatibleModelsModal part={viewingPart} currentModelId={modelId} onClose={() => setViewingPart(null)} />
    </div>
  );
}

/**
 * The parts on the job sheet with quantity controls (or read-only when `onQty` is omitted).
 * `onUse`: a "Use" button per part (take it from stock and put it on the bill).
 */
export function QuotedPartsList({ picks, onQty, onUse, usingId, currentModelId }: {
  picks: QuotedPick[];
  onQty?: (partId: string, quantity: number) => void;
  onUse?: (pick: QuotedPick) => void;
  usingId?: string | null;
  currentModelId?: string | null;
}) {
  const [viewingPart, setViewingPart] = useState<CompatiblePartInfo | null>(null);
  return (
    <div>
      <div className="mb-1.5 text-sm font-medium text-slate-700">Parts on this job sheet</div>
      <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
        {picks.map((p) => (
          <li key={p.partId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="min-w-0">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold">{p.code}</span> {partLabel(p)}
              </span>
              <StockBadge qty={p.stock} />
              {p.fits && (
                <CompatibleModelsButton
                  fits={p.fits}
                  onClick={() => setViewingPart({ code: p.code, name: p.name, color: p.color, fits: p.fits ?? [] })}
                />
              )}
            </span>
            <span className="flex items-center gap-2">
              {onQty ? (
                <span className="inline-flex items-center rounded-md border border-slate-200">
                  <button type="button" onClick={() => onQty(p.partId, p.quantity - 1)} aria-label={`One less ${p.code}`} className="px-2 py-0.5 text-slate-600 hover:bg-slate-100">−</button>
                  <span className="min-w-6 text-center tabular-nums">{p.quantity}</span>
                  <button type="button" onClick={() => onQty(p.partId, p.quantity + 1)} aria-label={`One more ${p.code}`} className="px-2 py-0.5 text-slate-600 hover:bg-slate-100">+</button>
                </span>
              ) : (
                <span className="text-slate-500">× {p.quantity}</span>
              )}
              <span className="w-24 text-right font-medium">{formatCurrency(p.unitPrice * p.quantity)}</span>
              {onUse && (
                <button
                  type="button"
                  onClick={() => onUse(p)}
                  disabled={!!usingId}
                  title="Take from stock and add to the bill"
                  className="rounded-md bg-brand-600 px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {usingId === p.partId ? 'Using…' : 'Use'}
                </button>
              )}
              {onQty && (
                <button type="button" onClick={() => onQty(p.partId, 0)} aria-label={`Remove ${p.code}`} className="rounded px-1.5 text-slate-400 hover:bg-slate-100 hover:text-red-600">✕</button>
              )}
            </span>
          </li>
        ))}
        <li className="flex justify-between bg-slate-50 px-3 py-2 font-semibold">
          <span>Parts total</span>
          <span>{formatCurrency(quotedTotal(picks))}</span>
        </li>
      </ul>
      <CompatibleModelsModal part={viewingPart} currentModelId={currentModelId} onClose={() => setViewingPart(null)} />
    </div>
  );
}
