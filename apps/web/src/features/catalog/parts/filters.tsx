import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { inputClass } from '@/components/ui/Field';

/** Search field that reports after typing stops, and follows `value` when the search is cleared elsewhere. */
export function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  const sent = useRef(value);
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setText(value);
  }, [value]);
  const report = useRef(onChange);
  report.current = onChange;
  useEffect(() => {
    const next = text.trim();
    if (next === sent.current) return;
    const t = setTimeout(() => {
      sent.current = next;
      report.current(next);
    }, 250);
    return () => clearTimeout(t);
  }, [text]);
  return (
    <label className="relative min-w-0 flex-1">
      <span className="sr-only">Search parts</span>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
      <input
        type="search"
        value={text}
        maxLength={100}
        onChange={(e) => setText(e.target.value)}
        title="Name, code, colour, category, brand or model"
        enterKeyHint="search"
        placeholder="Search parts…"
        className={`${inputClass} h-10 pl-9! max-md:text-base!`}
      />
    </label>
  );
}

export function FilterField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium text-slate-700">{label}</p>
      {children}
    </div>
  );
}

const RANGES: [string, string, string][] = [['Under ₹200', '', '200'], ['₹200 – 500', '200', '500'], ['₹500 – 1,000', '500', '1000'], ['₹1,000+', '1000', '']];

/** Lowest and highest customer rate: typed (applied on Enter or on leaving the field) or picked from common ranges. */
export function RateRange({ min, max, onChange }: { min: string; max: string; onChange: (min: string, max: string) => void }) {
  const [lo, setLo] = useState(min);
  const [hi, setHi] = useState(max);
  const clean = (v: string) => (/^\d+(\.\d+)?$/.test(v.trim()) ? v.trim() : '');
  const apply = () => {
    if (clean(lo) !== min || clean(hi) !== max) onChange(clean(lo), clean(hi));
  };
  const input = (label: string, value: string, set: (v: string) => void) => (
    <input
      value={value}
      onChange={(e) => set(e.target.value)}
      onBlur={apply}
      onKeyDown={(e) => e.key === 'Enter' && apply()}
      inputMode="decimal"
      placeholder={`${label} ₹`}
      aria-label={`${label} customer rate`}
      className={`${inputClass} max-md:text-base!`}
    />
  );
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        {input('Min', lo, setLo)}
        {input('Max', hi, setHi)}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {RANGES.map(([label, a, b]) => {
          const on = min === a && max === b;
          return (
            <button
              key={label}
              type="button"
              aria-pressed={on}
              // Keeps the focus where it is, so a half-typed number is not applied first.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => (on ? onChange('', '') : onChange(a, b))}
              className={`rounded-full border px-3 py-1.5 text-xs transition active:scale-95 ${on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 hover:border-slate-400'}`}
            >
              {label}
            </button>
          );
        })}
      </div>
    </>
  );
}

/** ‹ 1 … 4 5 6 … 12 › ; phones show "5 / 12" between the arrows. */
export function PageNumbers({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }) {
  const near = [...new Set([1, page - 1, page, page + 1, pages])].filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b);
  const step = (to: number, label: string, icon: ReactNode) => (
    <button
      type="button"
      disabled={to < 1 || to > pages}
      onClick={() => onChange(to)}
      aria-label={label}
      title={label}
      className="grid size-10 place-items-center rounded-full border border-slate-300 transition hover:bg-slate-100 active:scale-90 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {icon}
    </button>
  );
  return (
    <nav aria-label="Pages" className="flex items-center gap-1.5 text-sm tabular-nums">
      {step(page - 1, 'Previous page', <ChevronLeft className="size-5" aria-hidden />)}
      <span className="px-2 md:hidden">{page} / {pages}</span>
      {near.map((p, i) => (
        <span key={p} className="hidden items-center gap-1.5 md:flex">
          {i > 0 && p - near[i - 1]! > 1 && <span className="px-1 text-slate-400">…</span>}
          <button
            type="button"
            aria-current={p === page ? 'page' : undefined}
            onClick={() => p !== page && onChange(p)}
            className={`h-9 min-w-9 rounded-full px-2 transition ${p === page ? 'bg-brand-600 font-semibold text-white' : 'hover:bg-slate-100'}`}
          >
            {p}
          </button>
        </span>
      ))}
      {step(page + 1, 'Next page', <ChevronRight className="size-5" aria-hidden />)}
    </nav>
  );
}
