import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { Check } from 'lucide-react';
import type { ComboOption } from './Combobox';
import { inputClass } from './Field';
import { useFloatingList } from './floating';

type Props = {
  value: string[];
  onChange: (value: string[]) => void;
  options: ComboOption[];
  /** Shown when nothing is ticked, e.g. "All statuses". */
  placeholder?: string;
  disabled?: boolean;
  emptyText?: string;
  /** Server-side search: the typed text, as it changes. */
  onSearchChange?: (text: string) => void;
  inputRef?: Ref<HTMLInputElement>;
  /** Shown under the list, e.g. a running total. */
  footer?: ReactNode;
  /** Label for a closed field with several ticked (default "N selected"). */
  summary?: (count: number) => string;
  /** Keep the dropdown open and keep the search query while a child overlay (e.g. a modal) is open. */
  holdOpen?: boolean;
  className?: string;
};

function rank(label: string, q: string) {
  const l = label.toLowerCase();
  if (l.startsWith(q)) return 0;
  if (l.split(/[\s-]+/).some((w) => w.startsWith(q))) return 1;
  return l.includes(q) ? 2 : -1;
}

/**
 * Type-to-search list where several entries can be ticked. The list stays open while ticking; click a ticked entry
 * again to untick it. Keyboard: ↑ ↓, Enter or Space ticks, Esc closes.
 */
export function MultiSelect({ value, onChange, options, placeholder = 'All', disabled, emptyText = 'No matches', onSearchChange, inputRef, footer, summary, holdOpen = false, className = '' }: Props) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const floating = useFloatingList<HTMLDivElement>(wrapRef, open && !disabled, 320);
  const chosen = useMemo(() => new Set(value), [value]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || onSearchChange) return options;
    return options
      .map((o) => ({ o, r: rank(o.label, q) }))
      .filter((x) => x.r >= 0)
      .sort((a, b) => a.r - b.r || a.o.label.localeCompare(b.o.label, undefined, { numeric: true }))
      .map((x) => x.o);
  }, [options, query, onSearchChange]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (holdOpen) return;
      const t = e.target as Node;
      if (!wrapRef.current?.contains(t) && !floating.listRef.current?.contains(t)) {
        setOpen(false);
        if (query) (setQuery(''), onSearchChange?.(''));
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [floating.listRef, holdOpen, query, onSearchChange]);

  const toggle = (v: string) => onChange(chosen.has(v) ? value.filter((x) => x !== v) : [...value, v]);
  const allShown = filtered.length > 0 && filtered.every((o) => chosen.has(o.value));
  const toggleShown = () =>
    onChange(allShown ? value.filter((v) => !filtered.some((o) => o.value === v)) : [...new Set([...value, ...filtered.map((o) => o.value)])]);

  const closedLabel =
    value.length === 0 ? '' : value.length === 1 ? (options.find((o) => o.value === value[0])?.label ?? (summary ?? ((n) => `${n} selected`))(1)) : (summary ?? ((n) => `${n} selected`))(value.length);

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <input
        ref={inputRef}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-multiselectable
        disabled={disabled}
        value={open ? query : closedLabel}
        placeholder={open && value.length ? closedLabel : placeholder}
        onFocus={() => (setOpen(true), setActive(0))}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
          onSearchChange?.(e.target.value);
        }}
        onBlur={() => {
          if (!holdOpen && query) (setQuery(''), onSearchChange?.(''));
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(a + 1, filtered.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if ((e.key === 'Enter' || (e.key === ' ' && !query)) && open && filtered[active]) {
            e.preventDefault();
            toggle(filtered[active].value);
          } else if (e.key === 'Escape' || e.key === 'Tab') {
            setOpen(false);
          }
        }}
        className={`${inputClass} pr-12 ${value.length ? 'placeholder:text-slate-700' : ''}`}
      />
      {value.length > 0 && !disabled ? (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChange([])}
          title="Clear selection"
          className="absolute top-1/2 right-6 -translate-y-1/2 rounded px-1 text-xs text-slate-400 hover:text-red-600"
        >
          ✕
        </button>
      ) : null}
      <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-slate-400">▾</span>
      {open && !disabled && (
        <div
          ref={floating.listRef}
          {...floating.popoverProps}
          style={floating.style}
          onMouseDown={(e) => e.preventDefault()}
          className="app-popover flex flex-col rounded-md text-sm shadow-lg ring-1 ring-slate-200"
        >
          {filtered.length > 1 && (
            <div className="flex items-center justify-between border-b border-slate-100 px-3 py-1.5 text-xs">
              <button type="button" onClick={toggleShown} className="font-medium text-brand-700 hover:underline">
                {allShown ? 'Untick all' : query ? 'Tick all shown' : 'Tick all'}
              </button>
              {value.length > 0 && (
                <button type="button" onClick={() => onChange([])} className="text-slate-500 hover:text-red-600">
                  Clear ({value.length})
                </button>
              )}
            </div>
          )}
          <ul id={listId} role="listbox" aria-multiselectable className="min-h-0 flex-1 overflow-y-auto py-1">
            {filtered.length === 0 && <li className="px-3 py-2 text-slate-500">{emptyText}</li>}
            {filtered.map((o, i) => {
              const on = chosen.has(o.value);
              return (
                <li
                  key={o.value}
                  role="option"
                  aria-selected={on}
                  onClick={() => toggle(o.value)}
                  onMouseEnter={() => setActive(i)}
                  className={`flex cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2 transition-colors duration-150 ${i === active ? 'bg-brand-50 text-brand-700' : ''}`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className={`grid size-4 shrink-0 place-items-center rounded border transition-colors duration-150 ${on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white'}`}>
                      {on && <Check className="size-3" strokeWidth={3} />}
                    </span>
                    <span className={on ? 'font-medium' : ''}>{o.label}</span>
                    {o.badge}
                  </span>
                  {(o.action || o.hint) && (
                    <span className="ml-auto flex shrink-0 items-center gap-2">
                      {o.action}
                      {o.hint && <span className="text-xs text-slate-500">{o.hint}</span>}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {footer && <div className="border-t border-slate-100 bg-slate-50 px-3 py-2">{footer}</div>}
        </div>
      )}
    </div>
  );
}

/** Comma-separated query value ⇄ list, so pages can keep a filter as one string. */
export const splitList = (v: string) => (v ? v.split(',').filter(Boolean) : []);
export const joinList = (v: string[]) => v.join(',');
