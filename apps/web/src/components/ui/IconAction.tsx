import type { ComponentType } from 'react';

const tones = {
  default: 'text-slate-500 hover:bg-brand-50 hover:text-brand-700',
  danger: 'text-slate-500 hover:bg-red-50 hover:text-red-600',
  success: 'text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700',
} as const;

/**
 * Round icon button for row actions (edit, delete, adjust …): the label shows as a tooltip and is read by screen
 * readers. Hover tints it, a press shrinks it a little, and `loading` spins.
 */
export function IconAction({ icon: Icon, label, onClick, tone = 'default', loading = false, disabled = false }: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  onClick: () => void;
  tone?: keyof typeof tones;
  loading?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled || loading}
      className={`inline-grid size-8 shrink-0 place-items-center rounded-full transition-all duration-150 active:scale-90 disabled:cursor-not-allowed disabled:opacity-50 ${tones[tone]}`}
    >
      {loading ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Icon className="size-4" />}
    </button>
  );
}

/** Row of icon actions, right-aligned. */
export function IconActions({ children }: { children: React.ReactNode }) {
  return <div className="flex items-center justify-end gap-0.5 whitespace-nowrap">{children}</div>;
}
