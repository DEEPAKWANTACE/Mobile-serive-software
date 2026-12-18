import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ROLES, type JobDto, type JobStatus } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { FormActions } from '@/components/ui/FormActions';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/features/auth/auth-context';
import { api } from '@/lib/api-client';
import { QuotedPartsEditor, QuotedPartsList, type QuotedPick } from './QuotedPartsEditor';

/** Mirrors the API: the quoted parts can change until delivery. */
const EDITABLE_STATUSES: readonly JobStatus[] = [
  'RECEIVED', 'ASSIGNED', 'AWAITING_APPROVAL', 'IN_REPAIR', 'SPARE_PENDING', 'REPAIRED', 'TESTING', 'READY_FOR_DELIVERY', 'CUSTOMER_REJECTED',
];

const picksOf = (job: JobDto): QuotedPick[] =>
  job.quotedParts.map((p) => ({ partId: p.partId, code: p.code, name: p.name, color: p.color, unitPrice: p.unitPrice, quantity: p.quantity, stock: p.stock, fits: p.fits }));

/** Parts picked for the phone's model on the job sheet, with code, live stock and price. Shown to every role. */
export function QuotedPartsCard({ job }: { job: JobDto }) {
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const isCounter = [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO].some((r) => r === user?.role)
    && (!user?.branch || user.branch.id === job.branch.id || user.branch.id === job.currentBranch.id);
  const isAssignedEngineer = user?.role === ROLES.ENGINEER && job.assignedEngineer?.id === user.id;
  const open = EDITABLE_STATUSES.includes(job.status) && !job.invoice;
  const canEdit = (isCounter || isAssignedEngineer) && open;
  // Using a part takes stock: the job's engineer, CCO or Branch Manager (as for "Add part from stock").
  const canUse = open && (isAssignedEngineer || (isCounter && (user?.role === ROLES.CCO || user?.role === ROLES.BRANCH_MANAGER)));
  const queryClient = useQueryClient();
  const use = useMutation({
    mutationFn: (pick: QuotedPick) => {
      const row = job.quotedParts.find((q) => q.partId === pick.partId)!;
      return api.post(`/jobs/${job.id}/quoted-parts/${row.id}/use`);
    },
    onSuccess: (_r, pick) => {
      toast.success(`${pick.code} used — stock reduced and added to the bill`);
      void queryClient.invalidateQueries();
    },
    onError: (err) => toast.error(err.message),
  });
  if (!job.quotedParts.length && !canEdit) return null;

  return (
    <Card
      title="Spare parts on job sheet"
      subtitle={canUse ? 'Tap Use when the part is fitted: stock goes down and it is added to the bill / invoice' : 'Picked for this model · stock shown is at the branch that has the phone'}
      actions={canEdit && <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>{job.quotedParts.length ? 'Change parts' : '+ Add parts'}</Button>}
    >
      {job.quotedParts.length ? (
        <QuotedPartsList
          picks={picksOf(job)}
          onUse={canUse ? (p) => use.mutate(p) : undefined}
          usingId={use.isPending ? (use.variables?.partId ?? null) : null}
          currentModelId={job.manualModel ? null : (job.model?.id ?? null)}
        />
      ) : (
        <p className="text-sm text-slate-500">No parts were picked on the job sheet.</p>
      )}
      <Modal open={editing} onClose={() => setEditing(false)} title="Spare parts on job sheet" size="lg">
        {editing && <EditQuotedParts job={job} onDone={() => setEditing(false)} />}
      </Modal>
    </Card>
  );
}

function EditQuotedParts({ job, onDone }: { job: JobDto; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [picks, setPicks] = useState<QuotedPick[]>(() => picksOf(job));
  const save = useMutation({
    mutationFn: () => api.put(`/jobs/${job.id}/quoted-parts`, { parts: picks.map((p) => ({ partId: p.partId, quantity: p.quantity })) }),
    onSuccess: () => {
      toast.success('Parts updated');
      void queryClient.invalidateQueries();
      onDone();
    },
    onError: (err) => toast.error(err.message),
  });
  const model = job.manualModel ? null : job.model;
  return (
    <form onSubmit={(e) => (e.preventDefault(), save.mutate())} className="space-y-4">
      <QuotedPartsEditor
        modelId={model?.id ?? null}
        modelLabel={[job.brand?.name, model?.name].filter(Boolean).join(' ')}
        branchId={job.currentBranch.id}
        value={picks}
        onChange={setPicks}
      />
      <p className="text-xs text-slate-500">A part already on the job keeps the price it was quoted at. Stock does not change here; parts really used are added under Repair work.</p>
      <FormActions onCancel={onDone} loading={save.isPending} submitLabel="Save parts" />
    </form>
  );
}
