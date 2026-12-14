import { useState } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { PoPartSearchRowDto, PurchaseOrderDto } from '@msm/shared';
import { FormActions } from '@/components/ui/FormActions';
import { SearchBox } from '@/features/catalog/parts/filters';
import { api, ApiError } from '@/lib/api-client';
import { toQueryString } from '@/lib/crud';
import type { Line } from './OrderRow';

/**
 * Picks the catalogue part for a line that was only typed on a job ("Og combo"). Starts with the parts of the job's
 * phone; the list holds the ordering branch's parts, with what the Central Store has of each.
 */
export function ChoosePartForm({ order, line, isBranch, onDone }: { order: Pick<PurchaseOrderDto, 'id' | 'poNumber' | 'branchId' | 'job'>; line: Line; isBranch: boolean; onDone: () => void }) {
  const queryClient = useQueryClient();
  const asked = line.typed ?? line.product;
  /** The phone, for a line not matched yet; a chosen part's own model otherwise. */
  const phone = line.model ?? '';
  const [search, setSearch] = useState((phone || asked).slice(0, 60));
  const [partId, setPartId] = useState(line.typed === undefined ? '' : line.partId);
  const [error, setError] = useState<string>();
  const found = useQuery({
    queryKey: ['purchase-orders', 'parts', order.branchId, search],
    queryFn: () => api.get<PoPartSearchRowDto[]>(`/purchase-orders/parts?${toQueryString({ branchId: order.branchId, search })}`),
    enabled: search.length > 0,
    placeholderData: keepPreviousData,
  });
  const rows = search ? (found.data ?? []) : [];
  const picked = rows.find((r) => r.partId === partId);
  const save = useMutation({
    mutationFn: () => api.post(`/purchase-orders/${order.id}/choose-part`, { linePartId: line.partId, partId }),
    onSuccess: () => {
      toast.success(picked ? `${order.poNumber} is now for ${picked.code} ${picked.name}` : 'Part chosen');
      void queryClient.invalidateQueries();
      onDone();
    },
    onError: (e) => setError(e instanceof ApiError ? (Object.values((e.details as Record<string, string[]>) ?? {})[0]?.[0] ?? e.message) : e.message),
  });
  const quick = [...new Set([phone, asked.slice(0, 60)].filter(Boolean))];

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!picked) return setError('Choose a part from the list');
        if (picked.partId === line.partId) return onDone();
        save.mutate();
      }}
    >
      <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
        Asked as <b>“{asked}”</b> × {line.quantity}
        {order.job && <> for job {order.job.jobNumber} ({order.job.device})</>}
      </p>
      <div>
        <div className="flex"><SearchBox value={search} onChange={(v) => setSearch(v.slice(0, 60))} /></div>
        {quick.length > 1 && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            Search for
            {quick.map((q) => (
              <button key={q} type="button" aria-pressed={search === q} onClick={() => setSearch(q)} className={`max-w-full truncate rounded-full border px-2.5 py-1 transition active:scale-95 ${search === q ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 hover:border-slate-400'}`}>{q}</button>
            ))}
          </div>
        )}
      </div>
      <div role="radiogroup" aria-label="Part" className={`max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 text-sm transition-opacity duration-150 ${found.isPlaceholderData ? 'opacity-60' : ''}`}>
        {rows.map((r) => (
          <label key={r.partId} className={`flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors ${partId === r.partId ? 'bg-brand-50' : 'hover:bg-slate-50'}`}>
            <input type="radio" name="part" checked={partId === r.partId} onChange={() => (setPartId(r.partId), setError(undefined))} className="mt-0.5 size-4 shrink-0 accent-brand-600" />
            <span className="min-w-0 break-words">
              <span className="mr-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold">{r.code}</span>
              <span className="font-medium">{r.name}{r.color && ` (${r.color})`}</span>
              <span className="block text-xs text-slate-500">
                {[`${r.brand ?? ''} ${r.model ?? ''}`.trim(), `branch has ${r.branchQty}`].filter(Boolean).join(' · ')} · <span className={r.warehouseQty ? 'font-medium text-emerald-700' : 'text-amber-700'}>Central Store has {r.warehouseQty}</span>
              </span>
            </span>
          </label>
        ))}
        {!rows.length && (
          <p className="px-3 py-5 text-center text-slate-500">
            {!search ? 'Type a part name, code or phone' : found.isLoading ? 'Loading…' : found.error ? found.error.message : (
              <>
                No part matches “{search}”.
                <span className="mt-1 block">{isBranch ? <>Not in your list yet? <Link to="/parts-catalogue" className="font-medium text-brand-600 hover:underline">Add it in the Parts Catalogue</Link>, then choose it here.</> : 'The branch may have to add it to its Parts Catalogue first.'}</span>
              </>
            )}
          </p>
        )}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <FormActions onCancel={onDone} loading={save.isPending} submitLabel="Use this part" />
    </form>
  );
}
