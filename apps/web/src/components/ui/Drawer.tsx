import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** Panel that slides in from the right (filters, side lists). Native <dialog>: focus trap and Esc come from the browser. */
export function Drawer({ open, onClose, title, children, footer }: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Stays visible under the scrolling content. */
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={(e) => {
        // React bubbles the close of a dialog opened from inside the drawer: only our own counts.
        e.stopPropagation();
        if (e.target === ref.current) onClose();
      }}
      onMouseDown={(e) => e.target === ref.current && onClose()}
      className="m-0 ml-auto h-dvh max-h-none w-[min(92vw,26rem)] max-w-none overflow-hidden p-0 shadow-2xl transition-transform duration-200 ease-out backdrop:bg-slate-900/40 starting:open:translate-x-full motion-reduce:transition-none"
    >
      {open && (
        <div className="flex h-full min-h-0 flex-col">
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-lg font-semibold">{title}</h2>
            <button type="button" onClick={onClose} aria-label="Close" title="Close" className="grid size-9 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 active:scale-90">
              <X className="size-5" aria-hidden />
            </button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
          {footer && <footer className="flex shrink-0 items-center gap-3 border-t border-slate-200 px-5 py-3">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}
