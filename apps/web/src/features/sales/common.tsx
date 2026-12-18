import { useState, type ReactNode } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { SALES_MONEY_MODES, SALES_PAY_MODE_LABELS, SALES_REFUND_MODES, tracksImei, type SalesCategory, type SalesCategoryDto, type SalesSettingsDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { inputClass } from '@/components/ui/Field';
import { SuggestInput, type Suggestion } from '@/components/ui/SuggestInput';
import { QuickDateRange } from '@/components/ui/QuickDateRange';
import { api, ApiError } from '@/lib/api-client';
import { toQueryString } from '@/lib/crud';

type Params = Record<string, string | number | boolean | undefined | null>;

/** Reads from the Sales API. Every key starts with "sales", so one change refreshes all Sales screens and no Service screen. */
export function useSales<T>(path: string, params: Params = {}, options: { enabled?: boolean } = {}) {
  const qs = toQueryString(params);
  return useQuery({ queryKey: ['sales', path, qs], queryFn: () => api.get<T>(`/sales/${path}${qs ? `?${qs}` : ''}`), placeholderData: keepPreviousData, enabled: options.enabled });
}

export type Errors = Record<string, string | undefined>;
/** Field errors from the server; anything without a field on screen is shown as a toast. */
export function useSalesSave<TInput = void, TResult = unknown>(run: (input: TInput) => Promise<TResult>, { success, onDone, fields = [] }: {
  success?: string | ((result: TResult) => string);
  onDone?: (result: TResult) => void;
  /** Fields that show their own error. */
  fields?: string[];
} = {}) {
  const queryClient = useQueryClient();
  const [errors, setErrors] = useState<Errors>({});
  const mutation = useMutation({
    mutationFn: run,
    onMutate: () => setErrors({}),
    onSuccess: (result) => {
      if (success) toast.success(typeof success === 'function' ? success(result) : success);
      void queryClient.invalidateQueries({ queryKey: ['sales'] });
      onDone?.(result);
    },
    onError: (err) => {
      const details = err instanceof ApiError && err.details && typeof err.details === 'object' ? Object.entries(err.details as Record<string, string[] | undefined>) : [];
      const next: Errors = Object.fromEntries(details.map(([k, v]) => [k, v?.[0]]));
      setErrors(next);
      const rest = details.filter(([k]) => !fields.includes(k)).map(([, v]) => v?.[0]).filter(Boolean);
      if (!details.length) toast.error(err.message);
      else if (rest.length) toast.error(rest.join('. '));
    },
  });
  return { save: mutation.mutate, saving: mutation.isPending, errors, setErrors };
}

export const useSalesSettings = (branchId?: string) => useSales<SalesSettingsDto>('settings', { branchId });

/** Product categories from Sales Masters: `active` for choosing, `nameOf` for showing any of them. */
export function useSalesCategories() {
  const { data, isLoading } = useSales<SalesCategoryDto[]>('categories');
  const all = data ?? [];
  const active = all.filter((c) => c.isActive);
  return { all, active, options: active.map((c) => ({ value: c.key, label: c.name })), nameOf: (key: SalesCategory) => all.find((c) => c.key === key)?.name ?? '', isLoading };
}

export const moneyModes = SALES_MONEY_MODES.map((m) => ({ value: m, label: SALES_PAY_MODE_LABELS[m] }));
export const refundModes = SALES_REFUND_MODES.map((m) => ({ value: m, label: m === 'EMI' ? 'Finance company' : SALES_PAY_MODE_LABELS[m] }));

export function DateRange({ from, to, onChange, quick = true }: { from: string; to: string; onChange: (from: string, to: string) => void; quick?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input type="date" value={from} max={to || undefined} onChange={(e) => onChange(e.target.value, to)} aria-label="From date" className={`${inputClass} w-40!`} />
      <span className="text-sm text-slate-500">to</span>
      <input type="date" value={to} min={from || undefined} onChange={(e) => onChange(from, e.target.value)} aria-label="To date" className={`${inputClass} w-40!`} />
      {quick && <QuickDateRange label={false} allowAll={false} onSelect={onChange} />}
    </div>
  );
}

const tones = {
  green: 'bg-emerald-50 text-emerald-700',
  amber: 'bg-amber-50 text-amber-800',
  red: 'bg-red-50 text-red-700',
  blue: 'bg-brand-50 text-brand-700',
  grey: 'bg-slate-100 text-slate-600',
};
export const Badge = ({ tone = 'grey', children }: { tone?: keyof typeof tones; children: ReactNode }) => (
  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${tones[tone]}`}>{children}</span>
);
export const StockCount = ({ stock, low }: { stock: number; low: number }) => <Badge tone={stock === 0 ? 'red' : stock <= low ? 'amber' : 'green'}>{stock === 0 ? 'Out of stock' : `${stock} in stock`}</Badge>;

/** Segmented tabs for switching views. */
export function Tabs<T extends string>({ value, onChange, options, label, wrap }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; label: string; wrap?: boolean }) {
  return (
    <div role="tablist" aria-label={label} className={`flex max-w-full gap-1 rounded-lg bg-slate-100 p-1 ${wrap ? 'flex-wrap' : 'overflow-x-auto'}`}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={`rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors duration-150 ${o.value === value ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={`flex items-start gap-3 text-sm ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span aria-hidden className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500 peer-focus-visible:ring-offset-1 ${checked ? 'bg-brand-600' : 'bg-slate-400'}`}>
        <span className={`absolute top-0.5 left-0.5 size-4 rounded-full shadow transition-transform duration-150 ${checked ? 'translate-x-4' : ''}`} style={{ backgroundColor: '#fff' }} />
      </span>
      <span>
        <span className="font-medium text-slate-800">{label}</span>
        {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      </span>
    </label>
  );
}

/** Asks for a reason before something is undone. */
export function ReasonForm({ text, confirmLabel, saving, error, onConfirm, onClose, children, disabled, reasons }: {
  text: ReactNode; confirmLabel: string; saving: boolean; error?: string; onConfirm: (reason: string) => void; onClose: () => void; children?: ReactNode; disabled?: boolean;
  /** Offered in a dropdown; another reason can still be typed. */
  reasons?: Suggestion[];
}) {
  const [reason, setReason] = useState('');
  return (
    <form onSubmit={(e) => (e.preventDefault(), onConfirm(reason))} className="space-y-4">
      <div className="text-sm text-slate-600">{text}</div>
      {children}
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-slate-700">Reason <span className="text-red-500">*</span></span>
        {reasons ? <SuggestInput value={reason} onChange={setReason} options={reasons} placeholder="Choose or type" /> : <input value={reason} onChange={(e) => setReason(e.target.value)} data-autofocus maxLength={200} className={inputClass} />}
        {error && <span data-field-error className="mt-1 block text-xs text-red-600">{error}</span>}
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Back</Button>
        <Button type="submit" variant="danger" loading={saving} disabled={disabled || reason.trim().length < 3}>{confirmLabel}</Button>
      </div>
    </form>
  );
}

export const FieldError = ({ children }: { children?: ReactNode }) => (children ? <p data-field-error className="mt-1 text-xs text-red-600">{children}</p> : null);

/** "Vivo Y20 · Black" style second line of a product. */
export const productInfo = (p: { brand?: string | null; model?: string | null; color?: string | null; subcategory?: { name: string } | null }) => [p.subcategory?.name, p.brand, p.model, p.color].filter(Boolean).join(' · ');
export const isPhone = (p: { category: SalesCategory }) => tracksImei(p.category);
export const NeedBranch = () => <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">Select a branch above to continue.</p>;
