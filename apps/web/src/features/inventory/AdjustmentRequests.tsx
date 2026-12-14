import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck } from 'lucide-react';
import { toast } from 'sonner';
import { ADJUSTMENT_REASON_LABELS, type StockAdjustmentRequestDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { api } from '@/lib/api-client';
import { toQueryString } from '@/lib/crud';

const STATUS = {
  PENDING: ['Waiting', 'bg-amber-50 text-amber-700'],
  APPROVED: ['Approved', 'bg-emerald-50 text-emerald-700'],
  REJECTED: ['Rejected', 'bg-rose-50 text-rose-700'],
} as const;

/** Button with the number waiting; opens the branch's stock adjustment requests, where they are approved or rejected. */
export function AdjustmentRequests({ branchId, canApprove }: { branchId: string; canApprove: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const reqs = useQuery({
    queryKey: ['inventory', 'adjustment-requests', branchId],
    queryFn: () => api.get<StockAdjustmentRequestDto[]>(`/inventory/adjustment-requests?${toQueryString({ branchId: branchId || undefined })}`),
  });
  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'APPROVED' | 'REJECTED' }) => api.post(`/inventory/adjustment-requests/${id}/decide`, { decision }),
    onSuccess: (_r, v) => {
      toast.success(v.decision === 'APPROVED' ? 'Adjustment approved and stock updated' : 'Adjustment rejected');
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(e.message),
  });
  const rows = reqs.data ?? [];
  const waiting = rows.filter((r) => r.status === 'PENDING').length;
  if (!rows.length) return null;
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)} aria-haspopup="dialog" className="h-10 px-3! whitespace-nowrap max-sm:flex-1">
        <ClipboardCheck className="size-4" aria-hidden /> Adjustments
        {waiting > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white" title={`${waiting} waiting for approval`}>{waiting}</span>}
      </Button>
      <Drawer open={open} onClose={() => setOpen(false)} title="Stock adjustment requests">
        <p className="mb-3 text-sm text-slate-500">Stock changes only after a request is approved.</p>
        <ul className="divide-y divide-slate-200">
          {[...rows].sort((a, b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING')).map((r) => {
            const [label, tone] = STATUS[r.status];
            const deciding = decide.isPending && decide.variables.id === r.id ? decide.variables.decision : null;
            return (
              <li key={r.id} className="py-3 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 font-medium break-words"><span className="mr-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold">{r.part.code}</span>{r.part.name}</p>
                  <span className={`shrink-0 text-base font-semibold tabular-nums ${r.quantity > 0 ? 'text-emerald-700' : 'text-rose-600'}`}>{r.quantity > 0 ? `+${r.quantity}` : r.quantity}</span>
                </div>
                <p className="mt-1 text-slate-600">{ADJUSTMENT_REASON_LABELS[r.reason]}{r.note && `: ${r.note}`}</p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-500"><span className={`mr-1.5 inline-flex rounded-full px-2 py-0.5 font-medium ${tone}`}>{label}</span>by {r.requestedBy}</span>
                  {canApprove && r.status === 'PENDING' && (
                    <span className="flex gap-2">
                      <Button size="sm" variant="secondary" loading={deciding === 'REJECTED'} disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, decision: 'REJECTED' })}>Reject</Button>
                      <Button size="sm" loading={deciding === 'APPROVED'} disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, decision: 'APPROVED' })}>Approve</Button>
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Drawer>
    </>
  );
}
