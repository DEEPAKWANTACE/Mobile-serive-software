import { useState } from 'react';
import { Link } from 'react-router';
import { FileSpreadsheet, History, IndianRupee, PackagePlus, Pencil, Plus, Power, SlidersHorizontal } from 'lucide-react';
import {
  SALES_CONDITION_LABELS, SALES_CONDITIONS,
  type SalesCategory, type SalesProductDto, type SalesProductPage, type SalesSubcategoryDto, type SalesUnitDto,
} from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { ExportButtons } from '@/components/ui/ExportButtons';
import { Field, inputClass } from '@/components/ui/Field';
import { FilterBar, FilterSelect, SearchInput } from '@/components/ui/Filters';
import { FormActions } from '@/components/ui/FormActions';
import { IconAction, IconActions } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { SuggestInput } from '@/components/ui/SuggestInput';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuth } from '@/features/auth/auth-context';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { api } from '@/lib/api-client';
import { formatCurrency, formatDate } from '@/lib/format';
import { useSalesAccess, useSalesOptions } from './access';
import { Badge, FieldError, isPhone, productInfo, StockCount, Switch, Tabs, useSales, useSalesCategories, useSalesSave } from './common';
import { ImportStockForm } from './ImportStockForm';
import { PhonesInput, readPhones } from './PhonesInput';
import { ProductForm } from './ProductForm';

type Dialog = { kind: 'new' } | { kind: 'import' } | { kind: 'edit' | 'adjust' | 'opening'; product: SalesProductDto } | null;
const UNIT_STATUS = { IN_STOCK: ['In stock', 'green'], IN_TRANSIT: ['On the way', 'amber'], SOLD: ['Sold', 'blue'], REMOVED: ['Removed', 'grey'] } as const;

/** Sales products and their stock. Spare parts of the Service department are never shown here. */
export function SalesStockPage() {
  const { user } = useAuth();
  const { branchId, picker, isCentral, viewingOther, branchName } = useStoreBranch();
  const { can } = useSalesAccess();
  const manages = can.has('manageProducts');
  // The Main Store changes its own stock; the Super Admin picks a branch first.
  const adjusts = can.has('adjustStock') && !!branchId && !viewingOther;
  const [tab, setTab] = useState<'products' | 'phones' | 'subcategories'>('products');
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);
  const place = isCentral && !viewingOther ? 'Main Store' : branchName || (user?.branch?.name ?? 'all branches');

  return (
    <div>
      <PageHeader
        title="Products & Stock"
        description={`Sales & Trading stock of ${place}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {picker}
            {adjusts && <Button variant="secondary" onClick={() => setDialog({ kind: 'import' })}><FileSpreadsheet className="size-4" /> Opening stock (Excel)</Button>}
            {manages && <Button onClick={() => setDialog({ kind: 'new' })}><Plus className="size-4" /> Add product</Button>}
          </div>
        }
      />
      <div className="mb-4"><Tabs label="View" value={tab} onChange={setTab} options={[{ value: 'products', label: 'Products' }, { value: 'phones', label: 'Phones by IMEI' }, { value: 'subcategories', label: 'Subcategories' }]} /></div>
      {tab === 'products' && <Products branchId={branchId} place={place} manages={manages} adjusts={adjusts} open={setDialog} />}
      {tab === 'phones' && <Phones branchId={branchId} canPrice={can.has('adjustStock')} />}
      {tab === 'subcategories' && <Subcategories manages={manages} />}

      <Modal open={dialog?.kind === 'new' || dialog?.kind === 'edit'} onClose={close} title={dialog?.kind === 'edit' ? `Edit ${dialog.product.name}` : 'Add product'} size="lg">
        {(dialog?.kind === 'new' || dialog?.kind === 'edit') && <ProductForm product={dialog.kind === 'edit' ? dialog.product : undefined} onDone={close} onCancel={close} />}
      </Modal>
      <Modal open={dialog?.kind === 'import'} onClose={close} title={`Opening stock from Excel: ${place}`} size="lg">{dialog?.kind === 'import' && <ImportStockForm branchId={branchId} place={place} onDone={close} />}</Modal>
      <Modal open={dialog?.kind === 'adjust' || dialog?.kind === 'opening'} onClose={close} title={dialog?.kind === 'opening' ? 'Add opening stock' : 'Adjust stock'}>
        {(dialog?.kind === 'adjust' || dialog?.kind === 'opening') && <AdjustForm product={dialog.product} branchId={branchId} opening={dialog.kind === 'opening'} onDone={close} />}
      </Modal>
    </div>
  );
}

function Products({ branchId, place, manages, adjusts, open }: { branchId: string; place: string; manages: boolean; adjusts: boolean; open: (d: Dialog) => void }) {
  const categories = useSalesCategories();
  const [f, setF] = useState({ search: '', category: '', subcategoryId: '', condition: '', stock: '', isActive: 'true', page: 1 });
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, page: 1, ...patch }));
  const { data, isLoading } = useSales<SalesProductPage>('products', { ...f, branchId });
  const { data: subcategories } = useSales<SalesSubcategoryDto[]>('subcategories');
  const toggle = useSalesSave((p: SalesProductDto) => api.patch(`/sales/products/${p.id}`, { isActive: !p.isActive }), { success: 'Product updated' });
  const showCost = data?.totals.costValue != null;

  const columns: Column<SalesProductDto>[] = [
    { header: 'Part code', cell: (p) => <span className="font-mono text-xs font-semibold whitespace-nowrap">{p.code}</span> },
    { header: 'Product', cell: (p) => <><span className="font-medium">{p.name}</span> {p.condition === 'USED' && <Badge tone="blue">Second-hand</Badge>}{!p.isActive && <StatusBadge active={false} />}<div className="text-xs text-slate-500">{[categories.nameOf(p.category), productInfo(p)].filter(Boolean).join(' · ')}</div></> },
    { header: 'Stock', cell: (p) => <StockCount stock={p.stock} low={p.reorderLevel} /> },
    ...(showCost ? [{ header: 'Purchase rate', className: 'text-right', cell: (p: SalesProductDto) => (p.cost ? formatCurrency(p.cost) : '—') }] : []),
    { header: 'Selling rate', className: 'text-right', cell: (p) => <>{p.sellingPrice ? formatCurrency(p.sellingPrice) : '—'}<div className="text-xs text-slate-500">GST {p.gstRate}% {p.taxInclusive ? 'incl.' : 'extra'}</div></> },
    { header: 'Warranty', cell: (p) => p.warranty ?? '—' },
    {
      header: 'Actions',
      className: 'text-right',
      cell: (p) => (
        <IconActions>
          {adjusts && p.isActive && <IconAction icon={PackagePlus} label="Add opening stock" onClick={() => open({ kind: 'opening', product: p })} />}
          {adjusts && <IconAction icon={SlidersHorizontal} label="Adjust stock" onClick={() => open({ kind: 'adjust', product: p })} />}
          <Link to={`/sales/ledger?productId=${p.id}&name=${encodeURIComponent(p.name)}${branchId ? `&branchId=${branchId}` : ''}`} title="Stock history" aria-label={`Stock history of ${p.name}`} className="inline-grid size-8 place-items-center rounded-full text-slate-500 transition hover:bg-brand-50 hover:text-brand-700 active:scale-90"><History className="size-4" /></Link>
          {manages && <IconAction icon={Pencil} label="Edit product" onClick={() => open({ kind: 'edit', product: p })} />}
          {manages && <IconAction icon={Power} label={p.isActive ? 'Switch off' : 'Switch on'} tone={p.isActive ? 'danger' : 'success'} onClick={() => toggle.save(p)} />}
        </IconActions>
      ),
    },
  ];
  return (
    <>
      <FilterBar>
        <SearchInput onSearch={(search) => search !== f.search && set({ search })} placeholder="Part code, name, brand, model or IMEI" className="w-72!" />
        <FilterSelect value={f.category} onChange={(category) => set({ category, subcategoryId: '' })} placeholder="All categories" options={categories.options} />
        <FilterSelect value={f.subcategoryId} onChange={(subcategoryId) => set({ subcategoryId })} placeholder="All subcategories" options={(subcategories ?? []).filter((s) => !f.category || s.category === f.category).map((s) => ({ value: s.id, label: s.name }))} />
        <FilterSelect value={f.condition} onChange={(condition) => set({ condition })} placeholder="New and second-hand" options={SALES_CONDITIONS.map((c) => ({ value: c, label: SALES_CONDITION_LABELS[c] }))} />
        <FilterSelect value={f.stock} onChange={(stock) => set({ stock })} placeholder="Any stock" options={[{ value: 'IN', label: 'In stock' }, { value: 'LOW', label: 'Low or out' }, { value: 'OUT', label: 'Out of stock' }]} />
        {manages && <FilterSelect value={f.isActive} onChange={(isActive) => set({ isActive })} placeholder="On and off" options={[{ value: 'true', label: 'Switched on' }, { value: 'false', label: 'Switched off' }]} />}
      </FilterBar>
      {data && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
          <span>{data.total} products · <b>{data.totals.pieces}</b> pieces · {formatCurrency(data.totals.saleValue)} at selling rate{showCost && ` · ${formatCurrency(data.totals.costValue!)} at cost`}</span>
          <ExportButtons
            title="Sales Stock" subtitle={place}
            headers={['Part code', 'Product', 'Category', 'Subcategory', 'Brand', 'Model', 'Stock', 'Selling rate']}
            rows={data.items.map((p) => [p.code, p.name, categories.nameOf(p.category), p.subcategory?.name, p.brand, p.model, p.stock, p.sellingPrice])}
          />
        </div>
      )}
      <DataTable columns={columns} rows={data?.items} rowKey={(p) => p.id} isLoading={isLoading} emptyMessage="No products found" />
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={(page) => set({ page })} />}
    </>
  );
}

function AdjustForm({ product, branchId, opening, onDone }: { product: SalesProductDto; branchId: string; opening: boolean; onDone: () => void }) {
  const phone = isPhone(product);
  const [add, setAdd] = useState(opening);
  const [quantity, setQuantity] = useState('');
  const [phonesText, setPhonesText] = useState('');
  const [ticked, setTicked] = useState<string[]>([]);
  const [cost, setCost] = useState(product.cost ? String(product.cost) : '');
  const [reason, setReason] = useState(opening ? 'Opening stock' : '');
  const options = useSalesOptions();
  const { data: units } = useSales<SalesUnitDto[]>('units', { productId: product.id, branchId, status: 'IN_STOCK' }, { enabled: phone && !add });
  const { phones, problem } = readPhones(phonesText);
  const count = phone ? (add ? phones.length : ticked.length) : Number(quantity) || 0;
  const { save, saving, errors } = useSalesSave(
    () => api.post('/sales/stock/adjust', { branchId, productId: product.id, opening, quantity: add ? count : -count, phones: phone && add ? phones : [], unitIds: phone && !add ? ticked : [], unitCost: add ? cost || null : null, reason }),
    { success: 'Stock updated', onDone, fields: ['quantity', 'phones', 'unitIds', 'unitCost', 'reason'] },
  );
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <p className="text-sm text-slate-600"><b>{product.name}</b> ({product.code}) · {product.stock} in stock</p>
      {!opening && <Tabs label="Change" value={add ? 'add' : 'remove'} onChange={(v) => setAdd(v === 'add')} options={[{ value: 'remove', label: 'Remove pieces' }, { value: 'add', label: 'Add pieces' }]} />}
      {!phone && <Field label="Pieces" required error={errors.quantity}><input value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ''))} inputMode="numeric" data-autofocus className={inputClass} /></Field>}
      {phone && add && <><PhonesInput value={phonesText} onChange={setPhonesText} /><FieldError>{errors.phones}</FieldError></>}
      {phone && !add && (
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-slate-700">Phones to remove</legend>
          <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200 text-sm">
            {units?.length === 0 && <li className="p-3 text-slate-500">No phones in stock here.</li>}
            {units?.map((u) => (
              <li key={u.id}><label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-slate-50"><input type="checkbox" checked={ticked.includes(u.id)} onChange={() => setTicked((t) => (t.includes(u.id) ? t.filter((x) => x !== u.id) : [...t, u.id]))} className="size-4 accent-brand-600" /><span className="font-mono">{[u.imei1, u.imei2].filter(Boolean).join(' / ')}</span></label></li>
            ))}
          </ul>
          <FieldError>{errors.unitIds}</FieldError>
        </fieldset>
      )}
      {add && <Field label="Purchase rate per piece (₹, without GST)" required error={errors.unitCost}><input value={cost} onChange={(e) => setCost(e.target.value)} inputMode="decimal" className={inputClass} /></Field>}
      <Field label="Reason" required error={errors.reason}><SuggestInput value={reason} onChange={setReason} options={options('STOCK_REASON')} placeholder="Choose or type" /></Field>
      <FormActions onCancel={onDone} loading={saving} submitLabel={count && !problem ? `${add ? 'Add' : 'Remove'} ${count}` : 'Save'} />
    </form>
  );
}

function Phones({ branchId, canPrice }: { branchId: string; canPrice: boolean }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('IN_STOCK');
  const [pricing, setPricing] = useState<SalesUnitDto | null>(null);
  const { data, isLoading } = useSales<SalesUnitDto[]>('units', { branchId, search, status });
  const showCost = data?.some((u) => u.cost !== null);
  const columns: Column<SalesUnitDto>[] = [
    { header: 'IMEI', cell: (u) => <span className="font-mono text-xs">{u.imei1}{u.imei2 && <><br />{u.imei2}</>}</span> },
    { header: 'Phone', cell: (u) => <><span className="font-medium">{u.name}</span><div className="font-mono text-xs text-slate-500">{u.code}</div></> },
    { header: 'Branch', cell: (u) => u.branch.name },
    { header: 'Status', cell: (u) => <><Badge tone={UNIT_STATUS[u.status][1]}>{UNIT_STATUS[u.status][0]}</Badge>{u.sale && <div className="mt-0.5 text-xs"><Link to={`/sales/invoices/${u.sale.invoiceId}`} className="text-brand-700 hover:underline">{u.sale.invoiceNumber}</Link> · {u.sale.customer}</div>}</> },
    ...(showCost ? [{ header: 'Cost', className: 'text-right', cell: (u: SalesUnitDto) => formatCurrency(u.cost ?? 0) }] : []),
    { header: 'Selling rate', className: 'text-right', cell: (u) => <>{u.sellingPrice ? formatCurrency(u.sellingPrice) : <Badge tone="amber">Not set</Badge>}{u.ownPrice && <div className="text-xs text-slate-500">own rate</div>}</> },
    { header: 'Came in', cell: (u) => formatDate(u.createdAt) },
    ...(canPrice ? [{ header: 'Actions', className: 'text-right', cell: (u: SalesUnitDto) => u.status === 'IN_STOCK' && <IconActions><IconAction icon={IndianRupee} label="Set selling rate of this phone" onClick={() => setPricing(u)} /></IconActions> }] : []),
  ];
  return (
    <>
      <FilterBar>
        <SearchInput onSearch={setSearch} placeholder="IMEI, phone or part code" className="w-72!" />
        <FilterSelect value={status} onChange={setStatus} placeholder="Any status" options={Object.entries(UNIT_STATUS).map(([value, [label]]) => ({ value, label }))} />
      </FilterBar>
      <DataTable columns={columns} rows={data} rowKey={(u) => u.id} isLoading={isLoading} emptyMessage="No phones found" />
      {data?.length === 500 && <p className="mt-2 text-sm text-slate-500">Showing the newest 500 phones. Search to narrow the list.</p>}
      <Modal open={!!pricing} onClose={() => setPricing(null)} title="Selling rate of this phone" size="sm">{pricing && <PriceForm unit={pricing} onDone={() => setPricing(null)} />}</Modal>
    </>
  );
}

function PriceForm({ unit, onDone }: { unit: SalesUnitDto; onDone: () => void }) {
  const [price, setPrice] = useState(unit.sellingPrice ? String(unit.sellingPrice) : '');
  const { save, saving, errors } = useSalesSave(() => api.patch(`/sales/units/${unit.id}`, { sellingPrice: price ? Number(price) : null }), { success: 'Rate saved', onDone, fields: ['sellingPrice'] });
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <p className="text-sm text-slate-600">{unit.name} · <span className="font-mono">{unit.imei1}</span></p>
      <Field label="Selling rate (₹)" error={errors.sellingPrice} hint="Blank = the product’s normal rate"><input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" data-autofocus className={inputClass} /></Field>
      <FormActions onCancel={onDone} loading={saving} />
    </form>
  );
}

export function Subcategories({ manages }: { manages: boolean }) {
  const { data, isLoading } = useSales<SalesSubcategoryDto[]>('subcategories');
  const categories = useSalesCategories();
  const [editing, setEditing] = useState<SalesSubcategoryDto | 'new' | null>(null);
  const columns: Column<SalesSubcategoryDto>[] = [
    { header: 'Category', cell: (s) => categories.nameOf(s.category) },
    { header: 'Subcategory', cell: (s) => <span className="font-medium">{s.name}</span> },
    { header: 'Products', cell: (s) => s.productCount },
    { header: 'Status', cell: (s) => <StatusBadge active={s.isActive} /> },
    ...(manages ? [{ header: 'Actions', className: 'text-right', cell: (s: SalesSubcategoryDto) => <IconActions><IconAction icon={Pencil} label="Edit" onClick={() => setEditing(s)} /></IconActions> }] : []),
  ];
  return (
    <>
      {manages && <div className="mb-3 flex justify-end"><Button onClick={() => setEditing('new')}><Plus className="size-4" /> Add subcategory</Button></div>}
      <DataTable columns={columns} rows={data} rowKey={(s) => s.id} isLoading={isLoading} emptyMessage="No subcategories yet" />
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add subcategory' : 'Edit subcategory'} size="sm">{editing && <SubcategoryForm row={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}</Modal>
    </>
  );
}

function SubcategoryForm({ row, onDone }: { row?: SalesSubcategoryDto; onDone: () => void }) {
  const categories = useSalesCategories();
  const [v, setV] = useState({ category: row?.category ?? ('MOBILE' as SalesCategory), name: row?.name ?? '', isActive: row?.isActive ?? true });
  const { save, saving, errors } = useSalesSave(() => (row ? api.patch(`/sales/subcategories/${row.id}`, { name: v.name, isActive: v.isActive }) : api.post('/sales/subcategories', { category: v.category, name: v.name })), { success: 'Saved', onDone, fields: ['name', 'category'] });
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <Field label="Category">
        <select value={v.category} disabled={!!row} onChange={(e) => setV({ ...v, category: e.target.value as SalesCategory })} className={inputClass}>{categories.all.filter((c) => c.isActive || c.key === v.category).map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}</select>
      </Field>
      <Field label="Name" required error={errors.name}><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={60} data-autofocus className={inputClass} /></Field>
      {row && <Switch checked={v.isActive} onChange={(isActive) => setV({ ...v, isActive })} label="Can be chosen for products" />}
      <FormActions onCancel={onDone} loading={saving} />
    </form>
  );
}
