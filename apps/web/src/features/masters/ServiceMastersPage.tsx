import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Eye, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react';
import { byDuration, SERVICE_LIST_TYPES, type ServiceListItemDto, type ServiceListType } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, inputClass } from '@/components/ui/Field';
import { FilterBar, SearchInput } from '@/components/ui/Filters';
import { FormActions } from '@/components/ui/FormActions';
import { IconAction, IconActions } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { EmbeddedPage, PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { BrandsPage } from '@/features/catalog/BrandsPage';
import { FaultCategoriesPage } from '@/features/catalog/FaultCategoriesPage';
import { FaultsPage } from '@/features/catalog/FaultsPage';
import { ModelsPage } from '@/features/catalog/ModelsPage';
import { PartCategoriesPage } from '@/features/catalog/PartCategoriesPage';
import { Tabs } from '@/features/sales/common';
import { DiagnosisFindingsPage } from '@/features/settings/DiagnosisFindingsPage';
import { AccessoryOptionsCard, RejectionReasonsCard } from '@/features/settings/ShopSettingsPage';
import { api, ApiError } from '@/lib/api-client';
import { CitiesPage } from './CitiesPage';
import { StatesPage } from './StatesPage';
import { serviceListsKey, useServiceLists } from './useServiceList';

const list = (type: ServiceListType) => ({ label: SERVICE_LIST_TYPES[type].label, page: () => <ServiceList key={type} type={type} /> });
const TABS: Record<string, { label: string; page: () => ReactNode }> = {
  brands: { label: 'Brands', page: () => <BrandsPage /> },
  models: { label: 'Models', page: () => <ModelsPage /> },
  faultCategories: { label: 'Fault categories', page: () => <FaultCategoriesPage /> },
  faults: { label: 'Faults / problems', page: () => <FaultsPage /> },
  findings: { label: 'Diagnosis findings', page: () => <DiagnosisFindingsPage /> },
  partCategories: { label: 'Part categories', page: () => <PartCategoriesPage /> },
  accessories: { label: 'Accessories received', page: () => <AccessoryOptionsCard /> },
  rejection: { label: 'Rejection reasons', page: () => <RejectionReasonsCard /> },
  expense: list('EXPENSE'),
  repairWarranty: list('REPAIR_WARRANTY'),
  partWarranty: list('PART_WARRANTY'),
  cities: { label: 'Cities', page: () => <CitiesPage /> },
  states: { label: 'States', page: () => <StatesPage /> },
};

/** Every list behind the Service dropdowns, in one place (like Sales Masters). */
export function ServiceMastersPage() {
  const [tab, setTab] = useState('brands');
  return (
    <div>
      <PageHeader title="Service Masters" description="The lists behind the dropdowns in Service. Saved jobs and bills never change." />
      <div className="mb-4"><Tabs wrap label="List" value={tab} onChange={setTab} options={Object.entries(TABS).map(([value, { label }]) => ({ value, label }))} /></div>
      <EmbeddedPage>{TABS[tab]!.page()}</EmbeddedPage>
    </div>
  );
}

/** Runs a change, then refreshes the list everywhere it is used. */
function useListSave<T>(run: (input: T) => Promise<unknown>, success: string, onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      toast.success(success);
      void queryClient.invalidateQueries({ queryKey: serviceListsKey });
      onDone?.();
    },
    onError: (e) => !(e instanceof ApiError && e.details) && toast.error(e.message),
  });
}

function ServiceList({ type }: { type: ServiceListType }) {
  const { data, isLoading } = useServiceLists();
  const { label, one, hint } = SERVICE_LIST_TYPES[type];
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<ServiceListItemDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ServiceListItemDto | null>(null);
  const show = useListSave((o: ServiceListItemDto) => api.patch(`/settings/lists/${o.id}`, { isActive: !o.isActive }), 'Saved');
  const remove = useListSave((id: string) => api.delete(`/settings/lists/${id}`), 'Deleted', () => setDeleting(null));
  const rows = data?.filter((o) => o.type === type && o.name.toLowerCase().includes(search.trim().toLowerCase()));
  if (type !== 'EXPENSE') rows?.sort((a, b) => byDuration(a.name, b.name));
  const columns: Column<ServiceListItemDto>[] = [
    { header: 'Name', cell: (o) => <span className="font-medium">{o.name}</span> },
    { header: 'Status', cell: (o) => <StatusBadge active={o.isActive} /> },
    {
      header: 'Actions', className: 'text-right', cell: (o) => (
        <IconActions>
          <IconAction icon={Pencil} label={`Edit ${o.name}`} onClick={() => setEditing(o)} />
          <IconAction icon={o.isActive ? EyeOff : Eye} label={o.isActive ? 'Hide from the dropdown' : 'Show in the dropdown'} onClick={() => show.mutate(o)} />
          <IconAction icon={Trash2} tone="danger" label={`Delete ${o.name}`} onClick={() => setDeleting(o)} />
        </IconActions>
      ),
    },
  ];
  return (
    <>
      <FilterBar>
        <SearchInput onSearch={setSearch} placeholder={`Search ${label.toLowerCase()}`} />
        <span className="text-sm text-slate-500">Used in: {hint}</span>
        <Button className="ml-auto" onClick={() => setEditing('new')}><Plus className="size-4" /> Add {one}</Button>
      </FilterBar>
      <DataTable columns={columns} rows={rows} rowKey={(o) => o.id} isLoading={isLoading} emptyMessage={search ? 'Nothing found' : `No ${label.toLowerCase()} yet`} />
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? `Add ${one}` : `Edit ${one}`} size="sm">
        {editing && <ItemForm type={type} row={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
      </Modal>
      <ConfirmDialog open={!!deleting} title={`Delete ${deleting?.name ?? ''}?`} message="It leaves the dropdown. Saved records are not changed." confirmLabel="Delete" danger loading={remove.isPending} onConfirm={() => remove.mutate(deleting!.id)} onClose={() => setDeleting(null)} />
    </>
  );
}

function ItemForm({ type, row, onDone }: { type: ServiceListType; row?: ServiceListItemDto; onDone: () => void }) {
  const [name, setName] = useState(row?.name ?? '');
  const save = useListSave((v: string) => (row ? api.patch(`/settings/lists/${row.id}`, { name: v }) : api.post('/settings/lists', { type, name: v })), 'Saved', onDone);
  const error = save.error instanceof ApiError ? (save.error.details as Record<string, string[]> | undefined)?.name?.[0] : undefined;
  return (
    <form onSubmit={(e) => (e.preventDefault(), save.mutate(name))} className="space-y-4">
      <Field label="Name" required error={error} hint={type === 'EXPENSE' ? undefined : 'e.g. 45 days, 9 months, 2 years'}><input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} data-autofocus className={inputClass} /></Field>
      <FormActions onCancel={onDone} loading={save.isPending} submitLabel={row ? 'Save' : 'Add'} />
    </form>
  );
}
