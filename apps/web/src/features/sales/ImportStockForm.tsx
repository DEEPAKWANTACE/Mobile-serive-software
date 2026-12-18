import { useRef, useState } from 'react';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { toast } from 'sonner';
import type { SalesImportResult } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { api } from '@/lib/api-client';
import { downloadXlsx } from '@/lib/xlsx';
import { useSalesCategories, useSalesSave } from './common';

/** Heading in the sheet → field. The first spelling is the one in the sample file. */
const COLUMNS: [field: string, ...headings: string[]][] = [
  ['code', 'Part Code', 'Product Code', 'Code'], ['name', 'Product Name', 'Name'], ['category', 'Category'], ['subcategory', 'Subcategory', 'Sub Category'], ['brand', 'Brand'], ['model', 'Model'], ['color', 'Colour', 'Color'],
  ['condition', 'Condition'], ['hsnCode', 'HSN', 'HSN Code'], ['gstRate', 'GST %', 'GST'], ['purchaseRate', 'Purchase Rate', 'Cost'], ['sellingPrice', 'Selling Rate', 'Selling Price', 'Rate'], ['warranty', 'Warranty'],
  ['quantity', 'Quantity', 'Qty', 'Stock'], ['imei1', 'IMEI 1', 'IMEI'], ['imei2', 'IMEI 2'],
];
const NUMBERS = new Set(['gstRate', 'purchaseRate', 'sellingPrice', 'quantity']);
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9%]/g, '');
const FIELD_OF = new Map(COLUMNS.flatMap(([field, ...headings]) => headings.map((h) => [plain(h), field] as const)));

const SAMPLE = [
  ['VIVO-Y20', 'Vivo Y20 4/64', 'Mobile', 'Smartphone', 'Vivo', 'Y20', 'Blue', 'New', '8517', 18, 9500, 11999, '1 year', 1, '356938035643809', ''],
  ['VIVO-Y20', '', '', '', '', '', '', '', '', '', 9500, '', '', 1, '490154203237518', ''],
  ['CHG-20W', 'Fast charger 20W', 'Accessories', 'Chargers', 'Mi', '', 'White', 'New', '8504', 18, 250, 499, '6 months', 25, '', ''],
];

/** Excel keeps 15-digit IMEIs either as text or as a number; both give the same digits. */
const asText = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 2 }) : String(v ?? '').trim());

function toRow(field: string, value: unknown): unknown {
  const text = asText(value);
  if (!text) return undefined;
  if (NUMBERS.has(field)) return text.replace(/[₹,%\s]/g, '');
  if (field === 'condition') return /used|old|second/i.test(text) ? 'USED' : 'NEW';
  return text;
}

async function readSheet(file: File) {
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  const first = (await readXlsxFile(file))[0];
  const [head, ...body] = first?.data ?? [];
  const fields = (head ?? []).map((h) => FIELD_OF.get(plain(asText(h))));
  if (!fields.includes('code')) throw new Error('The first row must have the headings. “Part Code” was not found.');
  const rows = body.map((cells) => Object.fromEntries(cells.flatMap((c, i) => { const f = fields[i]; const v = f && toRow(f, c); return v === undefined || v === '' ? [] : [[f, v]]; })));
  // Empty lines at the end of a sheet are not rows.
  while (rows.length && !Object.keys(rows.at(-1)!).length) rows.pop();
  return rows;
}

/** Opening stock from Excel: checked first, every mistake listed with its row, and saved only when all rows are right. */
export function ImportStockForm({ branchId, place, onDone }: { branchId: string; place: string; onDone: () => void }) {
  const { options } = useSalesCategories();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; rows: Record<string, unknown>[] }>();
  const [check, setCheck] = useState<SalesImportResult>();
  const send = (rows: Record<string, unknown>[], dryRun: boolean) => api.post<SalesImportResult>('/sales/stock/import', { branchId, rows, dryRun });
  const checking = useSalesSave((rows: Record<string, unknown>[]) => send(rows, true), { onDone: setCheck });
  const saving = useSalesSave(() => send(file!.rows, false), { onDone: (r) => (r.saved ? (toast.success(`${r.pieces} pieces added to ${place}`), onDone()) : setCheck(r)) });

  const pick = async (f: File) => {
    setCheck(undefined);
    setFile(undefined);
    try {
      const rows = await readSheet(f);
      if (!rows.length) throw new Error('The file has no rows');
      setFile({ name: f.name, rows });
      checking.save(rows);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'This file could not be read');
    }
  };

  return (
    <div className="space-y-4 text-sm">
      <ol className="list-decimal space-y-1 pl-5 text-slate-600">
        <li>Download the sample and fill it. Keep the headings.</li>
        <li>Category: {options.map((o) => o.label).join(', ')}.</li>
        <li>Categories tracked by IMEI: one row per piece with its IMEI. Others: one row with the quantity.</li>
        <li>A new part code adds the product. A known one only adds stock.</li>
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => void downloadXlsx('sales_opening_stock.xlsx', COLUMNS.map((c) => c[1]!), SAMPLE, 'Stock')}><Download className="size-4" /> Sample file</Button>
        <Button loading={checking.saving} onClick={() => input.current?.click()}><Upload className="size-4" /> Choose Excel file</Button>
        <input ref={input} type="file" accept=".xlsx" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }} />
      </div>
      {file && (
        <div className="flex items-center gap-2 rounded-md bg-slate-50 px-3 py-2"><FileSpreadsheet className="size-4 text-emerald-700" /> {file.name} · {file.rows.length} rows</div>
      )}
      {check && (check.errors.length > 0 ? (
        <div className="rounded-md border border-red-200 p-3">
          <p className="font-medium text-red-700">{check.errors.length} row{check.errors.length === 1 ? ' has' : 's have'} a mistake. Nothing was saved. Correct the file and choose it again.</p>
          <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto text-slate-700">{check.errors.map((e, i) => <li key={i}><b>Row {e.row}:</b> {e.message}</li>)}</ul>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-emerald-50 p-3 text-emerald-900">
          <span>All rows are right: {check.pieces} pieces, {check.newProducts} new products. They will be added to <b>{place}</b>.</span>
          <Button loading={saving.saving} onClick={() => saving.save()}>Add this stock</Button>
        </div>
      ))}
    </div>
  );
}
