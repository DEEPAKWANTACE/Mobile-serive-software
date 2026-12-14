import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { linkLabel, type PartLookupDto } from '@msm/shared';
import { StockBadge } from '@/features/jobs/QuotedPartsEditor';
import { formatCurrency } from '@/lib/format';
import { phonesOf, RATES, type RateKey } from './PartRow';

const unique = (list: string[]) => [...new Set(list)];

/** "₹250", or "₹200 – ₹250" when the colours differ. */
export function range(parts: PartLookupDto[], key: RateKey) {
  const values = parts.flatMap((p) => (p[key] === null ? [] : [p[key]]));
  if (!values.length) return '—';
  const low = Math.min(...values);
  const high = Math.max(...values);
  return low === high ? formatCurrency(low) : `${formatCurrency(low)} – ${formatCurrency(high)}`;
}

/**
 * One part kept in several colours, shown as a single row: its colours, total stock and rates. Opening it lists each
 * colour (`children`), which is a part of its own with its own code, stock and rates.
 */
export function ColourGroup({ parts, manages, open, onToggle, tickable, ticked, onTick, className, cells, children }: {
  parts: PartLookupDto[];
  manages: boolean;
  open: boolean;
  onToggle: () => void;
  /** How many of the colours can be ticked, and how many are. */
  tickable: number;
  ticked: number;
  onTick: () => void;
  /** Row layout of another page, with its own cells after the stock (default: the rates). */
  className?: string;
  cells?: ReactNode;
  children: ReactNode;
}) {
  const name = parts[0]!.name;
  const phones = unique(parts.flatMap((p) => phonesOf(p).split(' · '))).join(' · ');
  const categories = unique(parts.flatMap((p) => p.categories.map(linkLabel))).join(', ');
  const stocked = parts[0]!.stock !== null;
  const out = parts.filter((p) => (p.stock ?? 0) <= 0).length;
  const low = parts.filter((p) => (p.stock ?? 0) > 0 && p.stock! <= p.reorderLevel).length;
  return (
    <>
      <div className={`pl-row ${className ?? (manages ? '' : 'pl-view')}`} data-checked={ticked > 0 || undefined}>
        {manages && (
          <div className="self-center [grid-area:chk]">
            {tickable > 0 && (
              <input
                type="checkbox"
                checked={ticked === tickable}
                ref={(el) => {
                  if (el) el.indeterminate = ticked > 0 && ticked < tickable;
                }}
                onChange={onTick}
                aria-label={`Select every colour of ${name}`}
                className="block size-5 cursor-pointer accent-brand-600"
              />
            )}
          </div>
        )}
        <button type="button" onClick={onToggle} aria-expanded={open} title={open ? 'Hide the colours' : 'Show each colour'} className="min-w-0 text-left [grid-area:prod]">
          <span className="flex items-start gap-1.5">
            <ChevronRight className={`mt-0.5 size-5 shrink-0 text-brand-600 transition-transform duration-150 ${open ? 'rotate-90' : ''}`} aria-hidden />
            <span className="min-w-0">
              <span className="line-clamp-2 font-medium break-words text-slate-900">{name}</span>
              <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-medium text-brand-700">{parts.length} {parts.every((p) => p.color) ? 'colours' : 'types'}</span>
                {parts.map((p) => (
                  <span key={p.id} className={`rounded-full bg-slate-100 px-2 py-0.5 text-slate-700 ${p.stock !== null && p.stock <= 0 ? 'opacity-60' : ''}`}>
                    {p.color ?? `Code ${p.code}`}{p.stock !== null && <b className="ml-1 tabular-nums">{p.stock}</b>}
                  </span>
                ))}
              </span>
              <span className="pl-narrow mt-1 text-xs text-slate-500"><span className="line-clamp-2">{[phones, categories].filter(Boolean).join(' · ')}</span></span>
            </span>
          </span>
        </button>
        <div className="pl-wide min-w-0 text-sm [grid-area:cat]">
          <p className="line-clamp-2 break-words" title={phones}>{phones}</p>
          {categories && <p className="line-clamp-2 text-xs text-slate-500" title={categories}>{categories}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 [grid-area:stock]">
          {stocked && <StockBadge qty={parts.reduce((s, p) => s + Math.max(0, p.stock ?? 0), 0)} />}
          {stocked && out > 0 && out < parts.length && <span className="text-xs whitespace-nowrap text-rose-700">{out} out of stock</span>}
          {stocked && low > 0 && <span className="text-xs whitespace-nowrap text-amber-700">{low} low</span>}
        </div>
        {cells ?? (
        <div className="min-w-0 [grid-area:price]">
          {manages ? (
            <div className="grid grid-cols-3 gap-2 text-sm">
              {RATES.map(([key, label]) => (
                <p key={key}>
                  <span className="block text-xs text-slate-500">{label}</span>
                  <span className={key === 'sellingPrice' ? 'font-semibold text-brand-700' : ''}>{range(parts, key)}</span>
                </p>
              ))}
            </div>
          ) : (
            <p className="text-right font-semibold text-brand-700">{range(parts, 'sellingPrice')}</p>
          )}
        </div>
        )}
        {/* Keeps the rates in line with the rows that have buttons here. */}
        {manages && !cells && <div className="pl-act min-w-8" />}
      </div>
      {open && <div className="pl-group">{children}</div>}
    </>
  );
}
