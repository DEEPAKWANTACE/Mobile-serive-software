import { useState } from 'react';
import { Eye, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react';
import { byDuration, SALES_OPTION_TYPES, type SalesOptionDto, type SalesOptionType } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, inputClass } from '@/components/ui/Field';
import { FilterBar, FilterSelect, SearchInput } from '@/components/ui/Filters';
import { FormActions } from '@/components/ui/FormActions';
import { IconAction, IconActions } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { api } from '@/lib/api-client';
import { useSalesAccess } from './access';
import { Categories } from './Categories';
import { Tabs, useSales, useSalesSave } from './common';
import { Subcategories } from './SalesStockPage';

type Tab = SalesOptionType | 'CATEGORY' | 'SUBCATEGORY';
const TYPES = Object.keys(SALES_OPTION_TYPES) as SalesOptionType[];
const TABS: { value: Tab; label: string }[] = [{ value: 'CATEGORY', label: 'Categories' }, { value: 'SUBCATEGORY', label: 'Subcategories' }, ...TYPES.map((value) => ({ value, label: SALES_OPTION_TYPES[value].label }))];

/** Every list behind the Sales dropdowns, in one place. */
export function SalesMastersPage() {
  const { can } = useSalesAccess();
  const [tab, setTab] = useState<Tab>('CATEGORY');
  return (
    <div>
      <PageHeader title="Sales Masters" description="The lists behind the dropdowns in Sales & Trading, shared by all branches. Saved bills never change." />
      <div className="mb-4"><Tabs wrap label="List" value={tab} onChange={setTab} options={TABS} /></div>
      {tab === 'CATEGORY' ? <Categories /> : tab === 'SUBCATEGORY' ? <Subcategories manages={can.has('manageProducts')} /> : <OptionList key={tab} type={tab} />}
    </div>
  );
}

function OptionList({ type }: { type: SalesOptionType }) {
  const { data, isLoading } = useSales<SalesOptionDto[]>('options');
  const { one, hint } = SALES_OPTION_TYPES[type];
  const isModel = type === 'MODEL';
  const [search, setSearch] = useState('');
  const [brand, setBrand] = useState('');
  const [editing, setEditing] = useState<SalesOptionDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<SalesOptionDto | null>(null);
  const show = useSalesSave((o: SalesOptionDto) => api.patch(`/sales/options/${o.id}`, { isActive: !o.isActive }), { success: 'Saved' });
  const remove = useSalesSave(() => api.delete(`/sales/options/${deleting!.id}`), { success: 'Deleted', onDone: () => setDeleting(null) });
  const brands = (data ?? []).filter((o) => o.type === 'BRAND').map((o) => o.name);
  const rows = (data ?? []).filter((o) => o.type === type && (!brand || o.parent === brand) && o.name.toLowerCase().includes(search.trim().toLowerCase()));
  if (type === 'WARRANTY') rows.sort((a, b) => byDuration(a.name, b.name));
  const counts = data?.some((o) => o.type === type && o.used !== null);

  const columns: Column<SalesOptionDto>[] = [
    ...(isModel ? [{ header: 'Brand', cell: (o: SalesOptionDto) => o.parent }] : []),
    { header: 'Name', cell: (o) => <span className="font-medium">{o.name}</span> },
    ...(counts ? [{ header: 'Products', cell: (o: SalesOptionDto) => o.used }] : []),
    { header: 'Status', cell: (o) => <StatusBadge active={o.isActive} /> },
    {
      header: 'Actions', className: 'text-right', cell: (o) => (
        <IconActions>
          <IconAction icon={Pencil} label={`Edit ${o.name}`} onClick={() => setEditing(o)} />
          <IconAction icon={o.isActive ? EyeOff : Eye} label={o.isActive ? 'Hide from the dropdown' : 'Show in the dropdown'} onClick={() => show.save(o)} />
          {!o.used && <IconAction icon={Trash2} tone="danger" label={`Delete ${o.name}`} onClick={() => setDeleting(o)} />}
        </IconActions>
      ),
    },
  ];
  return (
    <>
      <FilterBar>
        <SearchInput onSearch={setSearch} placeholder={`Search ${SALES_OPTION_TYPES[type].label.toLowerCase()}`} />
        {isModel && <FilterSelect value={brand} onChange={setBrand} placeholder="All brands" options={brands.map((value) => ({ value, label: value }))} />}
        <span className="text-sm text-slate-500">Used in: {hint}</span>
        <Button className="ml-auto" onClick={() => setEditing('new')}><Plus className="size-4" /> Add {one}</Button>
      </FilterBar>
      <DataTable columns={columns} rows={rows} rowKey={(o) => o.id} isLoading={isLoading} emptyMessage={search || brand ? 'Nothing found' : `No ${SALES_OPTION_TYPES[type].label.toLowerCase()} yet`} />
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? `Add ${one}` : `Edit ${one}`} size="sm">
        {editing && <OptionForm type={type} row={editing === 'new' ? undefined : editing} brands={brands} brand={brand} onDone={() => setEditing(null)} />}
      </Modal>
      <ConfirmDialog
        open={!!deleting}
        title={`Delete ${deleting?.name ?? ''}?`}
        message={type === 'BRAND' ? 'The brand and its models leave the dropdowns. Saved bills are not changed.' : 'It leaves the dropdown. Saved records are not changed.'}
        confirmLabel="Delete"
        danger
        loading={remove.saving}
        onConfirm={() => remove.save()}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

function OptionForm({ type, row, brands, brand, onDone }: { type: SalesOptionType; row?: SalesOptionDto; brands: string[]; brand: string; onDone: () => void }) {
  const [v, setV] = useState({ name: row?.name ?? '', parent: row?.parent ?? brand });
  const { save, saving, errors } = useSalesSave(
    () => (row ? api.patch<{ products: number }>(`/sales/options/${row.id}`, { name: v.name }) : api.post<{ products?: number }>('/sales/options', { type, ...v })),
    { success: (r) => (r?.products ? `Saved, and changed on ${r.products} product${r.products === 1 ? '' : 's'}` : 'Saved'), onDone, fields: ['name', 'parent'] },
  );
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      {type === 'MODEL' && (
        <Field label="Brand" required error={errors.parent}>
          <select value={v.parent} disabled={!!row} onChange={(e) => setV({ ...v, parent: e.target.value })} className={inputClass}>
            <option value="">Select brand</option>
            {brands.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </Field>
      )}
      <Field label="Name" required error={errors.name} hint={row?.used ? `Also changes on ${row.used} product${row.used === 1 ? '' : 's'}` : undefined}>
        <input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={60} data-autofocus className={inputClass} />
      </Field>
      <FormActions onCancel={onDone} loading={saving} submitLabel={row ? 'Save' : 'Add'} />
    </form>
  );
}
