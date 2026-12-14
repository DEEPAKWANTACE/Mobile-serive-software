import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RotateCcw, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { IconAction } from '@/components/ui/IconAction';
import { api } from '@/lib/api-client';

/**
 * Branch staff can't change a shared part (it belongs to every branch), but can delete it for their own branch:
 * it disappears from this branch's lists only and can be restored under "Deleted here".
 */
export function HidePartButton({ id, name, hidden }: { id: string; name: string; hidden: boolean }) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: () => api.post(`/parts/${id}/${hidden ? 'unhide' : 'hide'}`, {}),
    onSuccess: () => {
      toast.success(hidden ? `${name} restored to this branch` : `${name} deleted from this branch`);
      setOpen(false);
      void queryClient.invalidateQueries();
    },
    onError: (err) => toast.error(err.message),
  });
  if (hidden) {
    return <IconAction icon={RotateCcw} tone="success" label="Restore to this branch" loading={toggle.isPending} onClick={() => toggle.mutate()} />;
  }
  return (
    <>
      <IconAction icon={Trash2} tone="danger" label="Delete from this branch (shared part)" onClick={() => setOpen(true)} />
      <ConfirmDialog
        open={open}
        title={`Delete ${name} from this branch?`}
        message="This is a shared part, so it is deleted for this branch only. Other branches keep it, and old jobs and stock records are not touched. You can restore it any time under “Deleted here”."
        confirmLabel="Delete from this branch"
        danger
        loading={toggle.isPending}
        onConfirm={() => toggle.mutate()}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

/** Deletes a part that was never used; the server refuses (and says why) if it has stock or history. */
export function DeletePartButton({ id, name }: { id: string; name: string }) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const del = useMutation({
    mutationFn: () => api.delete(`/parts/${id}`),
    onSuccess: () => {
      toast.success(`${name} deleted`);
      setOpen(false);
      void queryClient.invalidateQueries();
    },
    onError: (err) => toast.error(err.message),
  });
  return (
    <>
      <IconAction icon={Trash2} tone="danger" label="Delete part" onClick={() => setOpen(true)} />
      <ConfirmDialog
        open={open}
        title={`Delete ${name}?`}
        message="The part is removed for good. Parts with stock, stock history or use on jobs or bills cannot be deleted: deactivate those instead."
        confirmLabel="Delete"
        danger
        loading={del.isPending}
        onConfirm={() => del.mutate()}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
