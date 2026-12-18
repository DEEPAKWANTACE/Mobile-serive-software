import { useState } from 'react';
import { Eye, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react';
import type { SalesCategoryDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { IconAction, IconActions } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { SuggestInput } from '@/components/ui/SuggestInput';
import { api } from '@/lib/api-client';
import { useSalesOptions } from './access';
import { Badge, useSalesCategories, useSalesSave } from './common';

/** Sales Masters: product categories, and whether their pieces are tracked by IMEI or counted. */
export function Categories() {
  const { all, isLoading } = useSalesCategories();
  const [editing, setEditing] = useState<SalesCategoryDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<SalesCategoryDto | null>(null);
  const show = useSalesSave((c: SalesCategoryDto) => api.patch(`/sales/categories/${c.key}`, { isActive: !c.isActive }), { success: 'Saved' });
  const remove = useSalesSave(() => api.delete(`/sales/categories/${deleting!.key}`), { success: 'Deleted', onDone: () => setDeleting(null) });
  const columns: Column<SalesCategoryDto>[] = [
    { header: 'Category', cell: (c) => <span className="font-medium">{c.name}</span> },
    { header: 'Stock kept', cell: (c) => (c.imei ? <Badge tone="blue">By IMEI</Badge> : <Badge>By quantity</Badge>) },
    { header: 'Products', cell: (c) => c.products },
    { header: 'Status', cell: (c) => <StatusBadge active={c.isActive} /> },
    {
      header: 'Actions', className: 'text-right', cell: (c) => (
        <IconActions>
          <IconAction icon={Pencil} label={`Rename ${c.name}`} onClick={() => setEditing(c)} />
          {c.key !== 'MOBILE' && <IconAction icon={c.isActive ? EyeOff : Eye} label={c.isActive ? 'Hide' : 'Show again'} onClick={() => show.save(c)} />}
          {c.canDelete && <IconAction icon={Trash2} tone="danger" label={`Delete ${c.name}`} onClick={() => setDeleting(c)} />}
        </IconActions>
      ),
    },
  ];
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-slate-500">Product types in billing, stock and reports. GST % of each is in Sales Settings.</span>
        <Button onClick={() => setEditing('new')}><Plus className="size-4" /> Add category</Button>
      </div>
      <DataTable columns={columns} rows={all} rowKey={(c) => c.key} isLoading={isLoading} emptyMessage="No categories yet" />
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add category' : 'Rename category'} size="sm">
        {editing && <CategoryForm row={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
      </Modal>
      <ConfirmDialog open={!!deleting} title={`Delete ${deleting?.name ?? ''}?`} message="It has no products, so nothing else changes." confirmLabel="Delete" danger loading={remove.saving} onConfirm={() => remove.save()} onClose={() => setDeleting(null)} />
    </>
  );
}

const KINDS = [
  { imei: false, label: 'Count by quantity', hint: 'Covers, chargers, speakers: only the number of pieces' },
  { imei: true, label: 'Track by IMEI', hint: 'Phones, tablets, SIM watches: every piece with its own 15-digit IMEI' },
];

function CategoryForm({ row, onDone }: { row?: SalesCategoryDto; onDone: () => void }) {
  const options = useSalesOptions();
  const [v, setV] = useState({ name: row?.name ?? '', imei: false, gstRate: '18', hsnCode: '', warranty: '' });
  const { save, saving, errors } = useSalesSave(
    () => (row ? api.patch(`/sales/categories/${row.key}`, { name: v.name }) : api.post('/sales/categories', v)),
    { success: row ? 'Saved' : 'Category added', onDone, fields: ['name', 'gstRate', 'hsnCode', 'warranty'] },
  );
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <Field label="Name" required error={errors.name}><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={40} data-autofocus placeholder="e.g. Tablets" className={inputClass} /></Field>
      {!row && (
        <>
          <fieldset className="space-y-2 text-sm">
            <legend className="mb-1 font-medium text-slate-700">How is its stock kept?</legend>
            {KINDS.map((k) => (
              <label key={k.label} className={`flex cursor-pointer items-start gap-2 rounded-lg border-2 p-3 transition ${v.imei === k.imei ? 'border-brand-600 bg-brand-50' : 'border-slate-200 hover:border-brand-300'}`}>
                <input type="radio" name="imei" checked={v.imei === k.imei} onChange={() => setV({ ...v, imei: k.imei })} className="mt-1 accent-brand-600" />
                <span><span className="font-medium">{k.label}</span><span className="block text-xs text-slate-500">{k.hint}</span></span>
              </label>
            ))}
            <p className="text-xs text-slate-500">This cannot be changed later.</p>
          </fieldset>
          <div className="grid grid-cols-2 gap-4">
            <Field label="GST %" required error={errors.gstRate}><input value={v.gstRate} onChange={(e) => setV({ ...v, gstRate: e.target.value })} inputMode="decimal" className={inputClass} /></Field>
            <Field label="HSN code" error={errors.hsnCode}><input value={v.hsnCode} onChange={(e) => setV({ ...v, hsnCode: e.target.value })} inputMode="numeric" maxLength={8} className={inputClass} /></Field>
          </div>
          <Field label="Warranty" error={errors.warranty} hint="Filled in for its new products"><SuggestInput value={v.warranty} onChange={(warranty) => setV({ ...v, warranty })} options={options('WARRANTY')} placeholder="None" /></Field>
        </>
      )}
      <FormActions onCancel={onDone} loading={saving} submitLabel={row ? 'Save' : 'Add category'} />
    </form>
  );
}
