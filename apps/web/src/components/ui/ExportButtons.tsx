import { useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { toast } from 'sonner';
import { todayIso } from '@/lib/format';
import { openPrintWindow, writeTable, type PdfCell, type PdfTableSpec } from '@/lib/print-table';
import { downloadXlsx } from '@/lib/xlsx';
import { Button } from './Button';

export type ExportCell = PdfCell;
const slug = (t: string) => t.replace(/\W+/g, '_').toLowerCase();

/** Excel and PDF download of the table on screen. */
export function ExportButtons({ title, subtitle, headers, rows }: { title: string; subtitle: string; headers: string[]; rows: ExportCell[][] }) {
  const pdf = () => {
    const win = openPrintWindow();
    if (!win) return toast.error('Allow pop-ups to download the PDF');
    writeTable(win, { title, subtitle, headers, rows, landscape: headers.length > 6 });
  };
  return (
    <div className="flex gap-2">
      <Button type="button" variant="secondary" size="sm" disabled={!rows.length} onClick={() => void downloadXlsx(`${slug(title)}_${todayIso()}.xlsx`, headers, rows, title)}>
        <Download className="size-4" /> Excel
      </Button>
      <Button type="button" variant="secondary" size="sm" disabled={!rows.length} onClick={pdf}>
        <FileText className="size-4" /> PDF
      </Button>
    </div>
  );
}

/** Fetches all rows on click (opening the print window synchronously to satisfy popup blockers) and renders a PDF table. */
export function PdfExportButton({
  label = 'Download PDF',
  size = 'sm',
  className = '',
  disabled,
  load,
}: {
  label?: string;
  size?: 'sm' | 'md';
  className?: string;
  disabled?: boolean;
  load: () => Promise<PdfTableSpec | null>;
}) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return;
    const win = openPrintWindow();
    if (!win) return toast.error('Allow pop-ups to download the PDF');
    setBusy(true);
    try {
      const spec = await load();
      if (!spec || !spec.rows.length) {
        win.close();
        toast.info('Nothing to export');
        return;
      }
      writeTable(win, spec);
    } catch (err) {
      win.close();
      toast.error(err instanceof Error ? err.message : 'Could not build the PDF');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button type="button" variant="secondary" size={size} loading={busy} disabled={disabled} onClick={() => void run()} className={`whitespace-nowrap ${className}`}>
      <FileText className="size-4" aria-hidden /> {busy ? 'Preparing…' : label}
    </Button>
  );
}
