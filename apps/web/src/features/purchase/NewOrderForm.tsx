import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Minus, Plus, TrendingDown, X } from 'lucide-react';
import { toast } from 'sonner';
import type { BranchDto, Paginated, PoPartSearchRowDto, PurchaseOrderDto, StockRowDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Field, inputClass } from '@/components/ui/Field';
import { useAuth } from '@/features/auth/auth-context';
import { SearchBox } from '@/features/catalog/parts/filters';
import { api, ApiError } from '@/lib/api-client';
import { toQueryString, useOptions } from '@/lib/crud';
import { formatCurrency } from '@/lib/format';

type Picked = { partId: string; code: string; name: string; inStock: number; rate: number; quantity: string };
const withColour = (name: string, color: string | null) => `${name}${color ? ` (${color})` : ''}`;
const Code = ({ children }: { children: string }) => <span className="mr-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold">{children}</span>;

/** A branch picks the parts it wants; "Add low-stock parts" fills in everything at or below its alert level. */
export function NewOrderForm({ onDone, autoLow = false }: { onDone: () => void; autoLow?: boolean }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const own = user?.branch?.id ?? '';
  const [chosenBranch, setChosenBranch] = useState('');
  const branchId = own || chosenBranch;
  const { items: branches } = useOptions<BranchDto>('branches', {}, { enabled: !own });
  const [search, setSearch] = useState('');
  const [lines, setLines] = useState<Picked[]>([]);
  const [note, setNote] = useState('');

  const found = useQuery({
    queryKey: ['purchase-orders', 'parts', branchId, search],
    queryFn: () => api.get<PoPartSearchRowDto[]>(`/purchase-orders/parts?${toQueryString({ branchId: own ? undefined : branchId, search })}`),
    enabled: !!branchId && search.length > 0,
  });
  const addLow = useMutation({
    mutationFn: () => api.get<Paginated<StockRowDto>>(`/inventory/stock?${toQueryString({ branchId, lowOnly: true, page: 1, pageSize: 200 })}`),
    // Suggest enough to reach twice the alert level; the quantity can be changed.
    onSuccess: (res) => {
      const fresh = res.items.filter((r) => !lines.some((l) => l.partId === r.part.id));
      if (!fresh.length) return toast.info(res.items.length ? 'Every low-stock part is already in the order' : 'No part is at or below its alert level');
      setLines((cur) => [
        ...cur,
        ...fresh.map((r) => ({
          partId: r.part.id,
          code: r.part.code,
          name: withColour(r.part.name, r.part.color),
          inStock: r.quantity,
          rate: r.part.branchSalePrice ?? r.part.costPrice ?? 0,
          quantity: String(Math.max(1, r.part.reorderLevel * 2 - r.quantity)),
        })),
      ]);
    },
    onError: (e) => toast.error(e.message),
  });
  // Arrived from the dashboard's "Order now": fill in the low-stock parts straight away.
  const prefilled = useRef(false);
  useEffect(() => {
    if (!autoLow || !branchId || prefilled.current) return;
    prefilled.current = true;
    addLow.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLow, branchId]);

  const save = useMutation({
    mutationFn: (send: boolean) => api.post<PurchaseOrderDto>('/purchase-orders', { branchId: own ? undefined : branchId, note: note.trim() || undefined, send, lines: lines.map((l) => ({ partId: l.partId, quantity: Number(l.quantity) })) }),
    onSuccess: (po) => {
      toast.success(po.status === 'DRAFT' ? `${po.poNumber} saved as draft` : `${po.poNumber} sent to the Central Store`);
      void queryClient.invalidateQueries();
      onDone();
    },
    onError: (e) => toast.error(e instanceof ApiError ? (Object.values((e.details as Record<string, string[]>) ?? {})[0]?.[0] ?? e.message) : e.message),
  });
  const bad = (l: Picked) => !Number.isInteger(Number(l.quantity)) || Number(l.quantity) < 1;
  const valid = !!branchId && lines.length > 0 && !lines.some(bad);
  const pieces = lines.reduce((s, l) => s + (bad(l) ? 0 : Number(l.quantity)), 0);
  const worth = lines.reduce((s, l) => s + (bad(l) ? 0 : Number(l.quantity) * l.rate), 0);
  const setQuantity = (id: string, quantity: string) => setLines((all) => all.map((x) => (x.partId === id ? { ...x, quantity } : x)));

  return (
    <div className="space-y-4">
      {!own && (
        <Field label="Branch ordering" required>
          <select value={chosenBranch} onChange={(e) => (setChosenBranch(e.target.value), setLines([]))} className={inputClass}>
            <option value="">Select branch</option>
            {branches.filter((b) => b.type !== 'CENTRAL_STORE').map((b) => <option key={b.id} value={b.id}>{b.name} ({b.code})</option>)}
          </select>
        </Field>
      )}
      {!branchId ? (
        <p className="text-sm text-slate-500">Select a branch to add parts.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-w-0 flex-1 basis-56"><SearchBox value={search} onChange={setSearch} /></div>
            <Button variant="secondary" className="h-10 px-3! whitespace-nowrap max-sm:w-full" loading={addLow.isPending} onClick={() => addLow.mutate()}><TrendingDown className="size-4" aria-hidden /> Add low-stock parts</Button>
          </div>
          {search && (
            <ul className="max-h-60 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 text-sm">
              {found.isLoading && <li className="px-3 py-3 text-slate-500">Loading…</li>}
              {found.data?.map((r) => {
                const added = lines.some((l) => l.partId === r.partId);
                return (
                  <li key={r.partId} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="min-w-0 break-words">
                      <Code>{r.code}</Code>{withColour(r.name, r.color)}
                      <span className="block text-xs text-slate-500">
                        {[`${r.brand ?? ''} ${r.model ?? ''}`.trim(), `you have ${r.branchQty}`].filter(Boolean).join(' · ')} · <span className={r.warehouseQty ? '' : 'font-medium text-amber-700'}>Central Store has {r.warehouseQty}</span>
                      </span>
                    </span>
                    <Button size="sm" variant="secondary" disabled={added} onClick={() => setLines((c) => [...c, { partId: r.partId, code: r.code, name: withColour(r.name, r.color), inStock: r.branchQty, rate: r.rate, quantity: '1' }])}>{added ? 'Added' : 'Add'}</Button>
                  </li>
                );
              })}
              {found.data && !found.data.length && <li className="px-3 py-3 text-slate-500">No part matches</li>}
            </ul>
          )}
          {lines.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">Search a part above, or add everything that is low.</p>
          ) : (
            <div className="rounded-lg border border-slate-200">
              <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto text-sm">
                {lines.map((l) => (
                  <li key={l.partId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2">
                    <span className="min-w-0 flex-1 basis-44 break-words"><Code>{l.code}</Code>{l.name}<span className="block text-xs text-slate-500">{l.inStock} in stock{l.rate > 0 && ` · ${formatCurrency(l.rate)} each`}</span></span>
                    <span className="flex shrink-0 items-center gap-1 max-sm:ml-auto">
                      <button type="button" aria-label={`One less ${l.code}`} disabled={!(Number(l.quantity) > 1)} onClick={() => setQuantity(l.partId, String(Number(l.quantity) - 1))} className="grid size-9 place-items-center rounded-md border border-slate-300 transition hover:bg-slate-100 active:scale-90 disabled:opacity-40"><Minus className="size-4" aria-hidden /></button>
                      <input value={l.quantity} onChange={(e) => setQuantity(l.partId, e.target.value)} inputMode="numeric" aria-label={`Quantity of ${l.code}`} aria-invalid={bad(l) || undefined} className={`${inputClass} h-9 w-16! px-1! py-0! text-center tabular-nums max-md:text-base!`} />
                      <button type="button" aria-label={`One more ${l.code}`} onClick={() => setQuantity(l.partId, String((Number(l.quantity) || 0) + 1))} className="grid size-9 place-items-center rounded-md border border-slate-300 transition hover:bg-slate-100 active:scale-90"><Plus className="size-4" aria-hidden /></button>
                      <button type="button" aria-label={`Remove ${l.code}`} title="Remove" onClick={() => setLines((all) => all.filter((x) => x.partId !== l.partId))} className="grid size-9 place-items-center rounded-full text-slate-400 transition hover:bg-red-50 hover:text-red-600 active:scale-90"><X className="size-4" aria-hidden /></button>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="flex flex-wrap justify-between gap-2 border-t border-slate-200 px-3 py-2 text-sm font-medium"><span>{lines.length} part{lines.length === 1 ? '' : 's'} · {pieces} pcs</span><span>{formatCurrency(worth)}</span></p>
            </div>
          )}
          <Field label="Note to the Central Store">
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={inputClass} placeholder="e.g. Urgent" />
          </Field>
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onDone} disabled={save.isPending}>Cancel</Button>
        <Button variant="secondary" disabled={!valid || save.isPending} loading={save.isPending && save.variables === false} onClick={() => save.mutate(false)}>Save draft</Button>
        <Button disabled={!valid || save.isPending} loading={save.isPending && save.variables === true} onClick={() => save.mutate(true)}>Send to Central Store</Button>
      </div>
    </div>
  );
}
