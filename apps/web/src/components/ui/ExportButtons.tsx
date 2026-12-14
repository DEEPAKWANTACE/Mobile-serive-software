import { Download, FileText } from 'lucide-react';
import { toast } from 'sonner';
import { todayIso } from '@/lib/format';
import { openPrintWindow, writeTable } from '@/lib/print-table';
import { downloadXlsx } from '@/lib/xlsx';
import { Button } from './Button';

export type ExportCell = string | number | null | undefined;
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
