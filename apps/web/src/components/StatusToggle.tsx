import { useState } from 'react';
import { toast } from 'sonner';
import { useSave } from '@/lib/crud';
import { ConfirmDialog } from './ui/ConfirmDialog';

type Props = {
  resource: string;
  id: string;
  name: string;
  isActive: boolean;
  /** Extra consequence shown when deactivating. */
  warning?: string;
  /** Button / dialog wording for switching off, e.g. "Delete (deactivate)". */
  offLabel?: string;
};

/** On/off switch for Active, with a confirmation (switching off asks first). Records are never hard-deleted. */
export function StatusToggle({ resource, id, name, isActive, warning, offLabel = 'Deactivate' }: Props) {
  const [open, setOpen] = useState(false);
  const save = useSave<{ isActive: boolean }>(resource);

  const confirm = () =>
    save.mutate(
      { id, data: { isActive: !isActive } },
      {
        onSuccess: () => {
          toast.success(`${name} ${isActive ? 'deactivated' : 'activated'}`);
          setOpen(false);
        },
        onError: (err) => toast.error(err.message),
      },
    );

  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={isActive}
        aria-label={`${name}: ${isActive ? 'active' : 'inactive'}`}
        title={isActive ? `Active · click to ${offLabel.toLowerCase()}` : 'Inactive · click to activate'}
        onClick={() => setOpen(true)}
        disabled={save.isPending}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 active:scale-95 disabled:opacity-60 ${isActive ? 'bg-emerald-500' : 'bg-slate-300'}`}
      >
        <span className={`inline-block size-4 rounded-full bg-white shadow transition-transform duration-200 ${isActive ? 'translate-x-4.5' : 'translate-x-0.5'}`} />
      </button>
      <ConfirmDialog
        open={open}
        title={`${isActive ? offLabel : 'Activate'} ${name}?`}
        message={isActive ? `${name} will be hidden from selection lists. ${warning ?? ''}` : `${name} will be available again.`}
        confirmLabel={isActive ? offLabel : 'Activate'}
        danger={isActive}
        loading={save.isPending}
        onConfirm={confirm}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
