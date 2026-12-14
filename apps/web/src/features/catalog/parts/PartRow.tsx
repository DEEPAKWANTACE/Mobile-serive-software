import { useState } from 'react';
import { toast } from 'sonner';
import { PackagePlus, Pencil, SlidersHorizontal } from 'lucide-react';
import { linkLabel, type PartLookupDto } from '@msm/shared';
import { StatusToggle } from '@/components/StatusToggle';
import { inputClass } from '@/components/ui/Field';
import { IconAction } from '@/components/ui/IconAction';
import { StockBadge } from '@/features/jobs/QuotedPartsEditor';
import { useSave } from '@/lib/crud';
import { formatCurrency } from '@/lib/format';
import { DeletePartButton, HidePartButton } from './rowActions';

export const phonesOf = (p: PartLookupDto) => (p.fits.length ? p.fits.map((f) => `${f.brand.name} ${f.model?.name ?? '(any model)'}`).join(' · ') : 'Any phone');

/** One part of the catalogue list: a card on phones, two lines on tablets, one line when there is room (`.pl` in index.css). */
export function PartRow({ part: p, manages, canEdit, canHide, hiddenView, inGroup, checked, onCheck, onEdit, onStockIn, onAdjust, adjustLabel }: {
  part: PartLookupDto;
  /** Keeps the parts list: sees every rate and the row's buttons. Others get a plain look-up row. */
  manages: boolean;
  canEdit: boolean;
  /** Shared part that this branch may delete from its own lists. */
  canHide: boolean;
  hiddenView: boolean;
  /** Listed under its part as one of the colours: the colour is the title. */
  inGroup?: boolean;
  checked: boolean;
  onCheck: () => void;
  onEdit: () => void;
  onStockIn?: () => void;
  onAdjust?: () => void;
  adjustLabel: string;
}) {
  const name = partName(p);
  return (
    <div className={`pl-row ${manages ? '' : 'pl-view'}`} data-checked={checked || undefined}>
      {manages && (
        <div className="self-center [grid-area:chk]">
          {(canEdit || canHide) && <input type="checkbox" checked={checked} onChange={onCheck} aria-label={`Select ${name}`} className="block size-5 cursor-pointer accent-brand-600" />}
        </div>
      )}
      <PartCells part={p} inGroup={inGroup} flagNoCategory={manages} onOpen={canEdit ? onEdit : undefined} openLabel="Edit part" />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 [grid-area:stock]">
        <StockBadge qty={p.stock} reorderLevel={p.reorderLevel} />
        {manages && p.stock !== null && <span className="text-xs whitespace-nowrap text-slate-500">Alert at {p.reorderLevel}</span>}
        {manages && (
          <span className="flex items-center gap-1 max-sm:ml-auto">
            {onStockIn && <IconAction icon={PackagePlus} label="Stock in" onClick={onStockIn} />}
            {onAdjust && <IconAction icon={SlidersHorizontal} label={adjustLabel} onClick={onAdjust} />}
            {canEdit && <StatusToggle resource="parts" id={p.id} name={name} isActive={p.isActive} />}
          </span>
        )}
      </div>
      <div className="min-w-0 [grid-area:price]">
        {!manages ? (
          <p className="text-right font-semibold whitespace-nowrap text-brand-700">{formatCurrency(p.sellingPrice)}</p>
        ) : canEdit ? (
          <RatesEditor key={`${p.costPrice}|${p.branchSalePrice}|${p.sellingPrice}`} part={p} />
        ) : (
          <div className="grid grid-cols-3 gap-2 text-sm">
            {RATES.map(([key, label]) => (
              <p key={key}>
                <span className="block text-xs text-slate-500">{label}</span>
                <span className={key === 'sellingPrice' ? 'font-semibold text-brand-700' : ''}>{p[key] === null ? '—' : formatCurrency(p[key])}</span>
              </p>
            ))}
          </div>
        )}
      </div>
      {manages && (
        <div className="pl-act">
          {canEdit && <IconAction icon={Pencil} label="Edit part" onClick={onEdit} />}
          {canEdit && <DeletePartButton id={p.id} name={name} />}
          {canHide && <HidePartButton id={p.id} name={name} hidden={hiddenView} />}
        </div>
      )}
    </div>
  );
}

/** "7 Y20 BACK PANEL (Black)", for button labels and messages. */
export const partName = (p: PartLookupDto) => `${p.code} ${p.name}${p.color ? ` (${p.color})` : ''}`;

/** The cells every parts list starts with: name, code, colour and warranty, then the phones and categories. */
export function PartCells({ part: p, inGroup, flagNoCategory, onOpen, openLabel }: {
  part: PartLookupDto;
  inGroup?: boolean;
  flagNoCategory?: boolean;
  /** Makes the name a button. */
  onOpen?: () => void;
  openLabel?: string;
}) {
  const categories = p.categories.map(linkLabel).join(', ');
  const phones = phonesOf(p);
  const title = <span className="line-clamp-2 font-medium break-words text-slate-900">{inGroup ? (p.color ?? 'No colour') : p.name}</span>;
  return (
    <>
      <div className="min-w-0 [grid-area:prod]">
        {onOpen ? <button type="button" onClick={onOpen} title={openLabel} className="block max-w-full text-left underline-offset-4 hover:underline">{title}</button> : title}
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="max-w-full rounded bg-slate-100 px-1.5 py-0.5 font-mono font-semibold break-all text-slate-700">{p.code}</span>
          {p.color && !inGroup && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">{p.color}</span>}
          {p.warranty && <span className="rounded-full bg-emerald-50 px-2 py-0.5 whitespace-nowrap text-emerald-700">{p.warranty === 'No warranty' ? p.warranty : `${p.warranty} warranty`}</span>}
        </div>
        <p className="pl-narrow mt-1 text-xs text-slate-500"><span className="line-clamp-2">{[phones, categories].filter(Boolean).join(' · ')}</span></p>
      </div>
      <div className="pl-wide min-w-0 text-sm [grid-area:cat]">
        <p className="line-clamp-2 break-words" title={phones}>{phones}</p>
        {categories ? <p className="line-clamp-2 text-xs text-slate-500" title={categories}>{categories}</p> : flagNoCategory && <p className="text-xs text-amber-700">No category</p>}
      </div>
    </>
  );
}

export type RateKey = 'costPrice' | 'branchSalePrice' | 'sellingPrice';
export const RATES: [RateKey, string][] = [['costPrice', 'Purchase ₹'], ['branchSalePrice', 'Branch ₹'], ['sellingPrice', 'Customer ₹']];
const text = (v: number | null) => (v === null ? '' : String(v));

/** The three rates of one part, changed right in the list. Give it a key made of the saved rates. */
function RatesEditor({ part }: { part: PartLookupDto }) {
  const save = useSave<Partial<Record<RateKey, string>>>('parts');
  const [v, setV] = useState<Record<RateKey, string>>({ costPrice: text(part.costPrice), branchSalePrice: text(part.branchSalePrice), sellingPrice: text(part.sellingPrice) });
  const changed = RATES.map(([k]) => k).filter((k) => v[k].trim() !== text(part[k]));
  const bad = (k: RateKey) => (v[k].trim() === '' ? k === 'sellingPrice' : !/^\d+(\.\d{1,2})?$/.test(v[k].trim()));
  const canSave = changed.length > 0 && !RATES.some(([k]) => bad(k)) && !save.isPending;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSave) return;
        save.mutate(
          { id: part.id, data: Object.fromEntries(changed.map((k) => [k, v[k].trim()])) },
          { onSuccess: () => toast.success(`${part.code}: rates saved`), onError: (err) => toast.error(err.message) },
        );
      }}
      className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2"
    >
      {RATES.map(([k, label]) => (
        <label key={k} className="block min-w-0">
          <span className="mb-1 block truncate text-xs text-slate-500">{label}</span>
          <input
            value={v[k]}
            onChange={(e) => setV({ ...v, [k]: e.target.value })}
            inputMode="decimal"
            placeholder="—"
            aria-label={`${label.replace(' ₹', '')} rate of ${part.code} ${part.name}`}
            aria-invalid={bad(k) || undefined}
            className={`${inputClass} h-10 px-2! py-0! tabular-nums max-md:text-base!`}
          />
        </label>
      ))}
      <button
        disabled={!canSave}
        aria-label={`Save rates of ${part.code} ${part.name}`}
        className={`h-10 w-14 rounded-md text-sm font-medium transition-all duration-150 active:scale-[0.97] ${canSave ? 'bg-brand-600 text-white hover:bg-brand-700' : 'cursor-not-allowed border border-slate-200 text-slate-400'}`}
      >
        {save.isPending ? '…' : 'Save'}
      </button>
    </form>
  );
}
