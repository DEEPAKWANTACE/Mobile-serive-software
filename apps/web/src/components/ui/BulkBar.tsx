import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api-client';
import { Button } from './Button';
import { ConfirmDialog } from './ConfirmDialog';

/** One action on the ticked rows. `run` is called once per row id; `onClick` replaces it (e.g. to open a dialog). */
export type BulkAction = {
  label: string;
  danger?: boolean;
  /** Ask first, with this message. */
  confirm?: string;
  run?: (id: string) => Promise<unknown>;
  onClick?: () => void;
};

/** Activate / Deactivate for a resource saved with PATCH /<resource>/:id { isActive }. */
export const activeActions = (resource: string, warning = 'They will be hidden from selection lists.'): BulkAction[] => [
  { label: 'Activate', run: (id) => api.patch(`/${resource}/${id}`, { isActive: true }) },
  { label: 'Deactivate', danger: true, confirm: warning, run: (id) => api.patch(`/${resource}/${id}`, { isActive: false }) },
];

/**
 * Runs an action row by row (a few at a time), then reports how many worked and the first reason one failed.
 * Rows that failed stay ticked so they can be looked at.
 */
export function useBulkRun({ selected, onSelectedChange, noun = 'item' }: {
  selected: Set<string>;
  onSelectedChange: (next: Set<string>) => void;
  noun?: string;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (label: string, action: (id: string) => Promise<unknown>) => {
    setBusy(label);
    const ids = [...selected];
    const failed: string[] = [];
    let reason = '';
    for (let i = 0; i < ids.length; i += 5) {
      const chunk = ids.slice(i, i + 5);
      const results = await Promise.allSettled(chunk.map((id) => action(id)));
      results.forEach((r, j) => {
        if (r.status === 'rejected') {
          failed.push(chunk[j]!);
          reason ||= r.reason instanceof Error ? r.reason.message : String(r.reason);
        }
      });
    }
    setBusy(null);
    const ok = ids.length - failed.length;
    if (ok) toast.success(`${label}: ${ok} ${noun}${ok === 1 ? '' : 's'} done`);
    if (failed.length) toast.error(`${failed.length} could not be changed: ${reason}`);
    onSelectedChange(new Set(failed));
    void queryClient.invalidateQueries();
  };
  return { busy, run };
}

/**
 * Bar shown above a table while rows are ticked: "N selected", the actions and Clear.
 */
export function BulkBar({ selected, onSelectedChange, actions, noun = 'item' }: {
  selected: Set<string>;
  onSelectedChange: (next: Set<string>) => void;
  actions: BulkAction[];
  noun?: string;
}) {
  const [asking, setAsking] = useState<BulkAction | null>(null);
  const { busy, run: runAll } = useBulkRun({ selected, onSelectedChange, noun });
  if (!selected.size) return null;
  const count = `${selected.size} ${noun}${selected.size === 1 ? '' : 's'}`;

  const run = async (action: BulkAction) => {
    if (!action.run) return;
    await runAll(action.label, action.run);
    setAsking(null);
  };

  const start = (action: BulkAction) => {
    if (action.onClick) return action.onClick();
    if (action.confirm || action.danger) return setAsking(action);
    void run(action);
  };

  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm ring-1 ring-brand-200">
      <span className="font-semibold text-brand-800">{count} selected</span>
      <span className="mx-1 h-4 w-px bg-brand-200" />
      {actions.map((a) => (
        <Button key={a.label} size="sm" variant={a.danger ? 'danger' : 'secondary'} loading={busy === a.label} disabled={!!busy} onClick={() => start(a)}>
          {a.label}
        </Button>
      ))}
      <Button size="sm" variant="link" disabled={!!busy} onClick={() => onSelectedChange(new Set())}>Clear</Button>
      <ConfirmDialog
        open={!!asking}
        title={`${asking?.label} ${count}?`}
        message={asking?.confirm ?? ''}
        confirmLabel={asking?.label ?? ''}
        danger={asking?.danger}
        loading={!!busy}
        onConfirm={() => asking && void run(asking)}
        onClose={() => !busy && setAsking(null)}
      />
    </div>
  );
}
