import { useState } from 'react';
import { PackageCheck, Send, Trash2, Undo2 } from 'lucide-react';
import { SALES_ADJUST_ROLES, type BranchDto, type Paginated, type SalesProductDto, type SalesProductPage, type SalesTransferDto, type SalesUnitDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Combobox } from '@/components/ui/Combobox';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Field, inputClass } from '@/components/ui/Field';
import { FilterBar, SearchInput } from '@/components/ui/Filters';
import { FormActions } from '@/components/ui/FormActions';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { useAuth } from '@/features/auth/auth-context';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { api } from '@/lib/api-client';
import { useOptions } from '@/lib/crud';
import { formatDateTime } from '@/lib/format';
import { Badge, DateRange, isPhone, Tabs, useSales, useSalesSave } from './common';

const STATUS = [{ value: '', label: 'All' }, { value: 'SENT', label: 'On the way' }, { value: 'RECEIVED', label: 'Received' }, { value: 'CANCELLED', label: 'Called back' }] as const;

/** Sales stock on its way between the Main Store and the branches. */
export function SalesTransfersPage() {
  const { user } = useAuth();
  const { branchId, picker, viewingOther, branchName } = useStoreBranch();
  const canSend = !!user && SALES_ADJUST_ROLES.includes(user.role) && !!branchId && !viewingOther;
  const [f, setF] = useState({ search: '', status: '' as (typeof STATUS)[number]['value'], from: '', to: '', page: 1 });
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, page: 1, ...patch }));
  const { data, isLoading } = useSales<Paginated<SalesTransferDto>>('transfers', { ...f, branchId });
  const [sending, setSending] = useState(false);
  const [asking, setAsking] = useState<{ kind: 'receive' | 'cancel'; t: SalesTransferDto } | null>(null);
  const act = useSalesSave(() => api.post(`/sales/transfers/${asking!.t.id}/${asking!.kind}`), { success: () => (asking!.kind === 'receive' ? 'Stock received' : 'Stock called back'), onDone: () => setAsking(null) });
  const pieces = (t: SalesTransferDto) => t.lines.reduce((s, l) => s + l.quantity, 0);

  return (
    <div>
      <PageHeader
        title="Send / Receive Stock"
        description="Sales stock between the Main Store and the branches"
        actions={<div className="flex flex-wrap gap-2">{picker}{canSend && <Button onClick={() => setSending(true)}><Send className="size-4" /> Send stock</Button>}</div>}
      />
      <FilterBar>
        <Tabs label="Status" value={f.status} onChange={(status) => set({ status })} options={[...STATUS]} />
        <SearchInput onSearch={(search) => search !== f.search && set({ search })} placeholder="Number, product or IMEI" />
        <DateRange from={f.from} to={f.to} onChange={(from, to) => set({ from, to })} quick={false} />
      </FilterBar>
      {isLoading && <p className="p-6 text-center text-sm text-slate-500">Loading…</p>}
      {data?.items.length === 0 && <p className="theme-panel rounded-lg bg-white p-10 text-center text-sm text-slate-500 ring-1 ring-slate-200">No stock sent yet</p>}
      <div className="space-y-3">
        {data?.items.map((t) => (
          <section key={t.id} className="theme-panel rounded-lg bg-white p-4 text-sm ring-1 ring-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <b>{t.transferNumber}</b>
                <span>{t.from.name} → {t.to.name}</span>
                <Badge tone={t.status === 'SENT' ? 'amber' : t.status === 'RECEIVED' ? 'green' : 'grey'}>{STATUS.find((s) => s.value === t.status)!.label}</Badge>
              </div>
              <div className="flex gap-2">
                {t.canCancel && <Button size="sm" variant="secondary" onClick={() => setAsking({ kind: 'cancel', t })}><Undo2 className="size-3.5" /> Call back</Button>}
                {t.canReceive && <Button size="sm" onClick={() => setAsking({ kind: 'receive', t })}><PackageCheck className="size-3.5" /> Receive</Button>}
              </div>
            </div>
            <ul className="mt-2 space-y-1">
              {t.lines.map((l) => (
                <li key={l.code}>{l.quantity} × {l.name} <span className="font-mono text-xs text-slate-500">{l.code}</span>{l.imeis.length > 0 && <span className="block font-mono text-xs break-words text-slate-500">{l.imeis.join(', ')}</span>}</li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-slate-500">
              Sent by {t.sentBy}, {formatDateTime(t.sentAt)}{t.receivedAt && ` · ${t.status === 'RECEIVED' ? 'Received' : 'Called back'} by ${t.receivedBy}, ${formatDateTime(t.receivedAt)}`}{t.note && ` · ${t.note}`}
            </p>
          </section>
        ))}
      </div>
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={(page) => set({ page })} />}
      <Modal open={sending} onClose={() => setSending(false)} title={`Send stock${branchName ? ` from ${branchName}` : ''}`} size="lg">{sending && <SendForm branchId={branchId} onDone={() => setSending(false)} />}</Modal>
      <ConfirmDialog
        open={!!asking}
        title={asking?.kind === 'receive' ? `Receive ${asking.t.transferNumber}?` : `Call back ${asking?.t.transferNumber ?? ''}?`}
        message={asking ? (asking.kind === 'receive' ? `Count the goods first. All ${pieces(asking.t)} pieces are added to the stock of ${asking.t.to.name}.` : `All ${pieces(asking.t)} pieces go back into the stock of ${asking.t.from.name}.`) : ''}
        confirmLabel={asking?.kind === 'receive' ? 'Receive' : 'Call back'}
        danger={asking?.kind === 'cancel'}
        loading={act.saving}
        onConfirm={() => act.save()}
        onClose={() => setAsking(null)}
      />
    </div>
  );
}

type Line = { product: SalesProductDto; quantity: string; unitIds: string[] };

function SendForm({ branchId, onDone }: { branchId: string; onDone: () => void }) {
  const { items: branches } = useOptions<BranchDto>('branches');
  const { data: products } = useSales<SalesProductPage>('products', { branchId, stock: 'IN', isActive: true, pageSize: 5000 });
  const [toBranchId, setTo] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const update = (id: string, patch: Partial<Line>) => setLines((l) => l.map((x) => (x.product.id === id ? { ...x, ...patch } : x)));
  const countOf = (l: Line) => (isPhone(l.product) ? l.unitIds.length : Number(l.quantity) || 0);
  const { save, saving, errors } = useSalesSave(
    () => api.post('/sales/transfers', { fromBranchId: branchId, toBranchId, note, lines: lines.map((l) => ({ productId: l.product.id, quantity: countOf(l), unitIds: l.unitIds })) }),
    { success: 'Stock sent. It is added at the branch when they receive it', onDone, fields: ['toBranchId', 'lines'] },
  );
  const bad = lines.find((l) => !countOf(l) || countOf(l) > l.product.stock);
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Send to" required error={errors.toBranchId}><Combobox value={toBranchId} onChange={setTo} placeholder="Select branch" options={branches.filter((b) => b.id !== branchId).map((b) => ({ value: b.id, label: `${b.name} (${b.code})` }))} /></Field>
        <Field label="Note"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={inputClass} /></Field>
      </div>
      <Field label="Products" required error={errors.lines}>
        <Combobox
          value="" advanceOnEnter={false} placeholder="Type a part code or name to add it" emptyText="Nothing in stock matches"
          onChange={(id) => { const p = products?.items.find((x) => x.id === id); if (p && !lines.some((l) => l.product.id === id)) setLines((l) => [...l, { product: p, quantity: '1', unitIds: [] }]); }}
          options={(products?.items ?? []).map((p) => ({ value: p.id, label: `${p.code} · ${p.name}`, hint: `${p.stock} in stock` }))}
        />
      </Field>
      <ul className="space-y-3">
        {lines.map((l) => (
          <li key={l.product.id} className="flex flex-wrap items-center gap-3 rounded-md border border-slate-200 p-3 text-sm">
            <div className="min-w-40 flex-1"><span className="font-medium">{l.product.name}</span><span className="block text-xs text-slate-500">{l.product.code} · {l.product.stock} in stock</span></div>
            {isPhone(l.product) ? <PhonePicker productId={l.product.id} branchId={branchId} value={l.unitIds} onChange={(unitIds) => update(l.product.id, { unitIds })} /> : <input value={l.quantity} onChange={(e) => update(l.product.id, { quantity: e.target.value.replace(/\D/g, '') })} inputMode="numeric" aria-label={`Quantity of ${l.product.name}`} aria-invalid={countOf(l) > l.product.stock || undefined} className={`${inputClass} w-24!`} />}
            <IconAction icon={Trash2} tone="danger" label="Remove" onClick={() => setLines((x) => x.filter((y) => y.product.id !== l.product.id))} />
          </li>
        ))}
      </ul>
      {bad && <p className="text-xs text-red-600">{!countOf(bad) ? `Select how many of ${bad.product.name} to send` : `Only ${bad.product.stock} of ${bad.product.name} in stock`}</p>}
      {lines.length > 0 && !bad && toBranchId ? <FormActions onCancel={onDone} loading={saving} submitLabel={`Send ${lines.reduce((s, l) => s + countOf(l), 0)} pieces`} /> : <div className="flex justify-end"><Button variant="secondary" onClick={onDone}>Cancel</Button></div>}
    </form>
  );
}

function PhonePicker({ productId, branchId, value, onChange }: { productId: string; branchId: string; value: string[]; onChange: (ids: string[]) => void }) {
  const { data } = useSales<SalesUnitDto[]>('units', { productId, branchId, status: 'IN_STOCK' });
  return <MultiSelect className="w-64" value={value} onChange={onChange} placeholder="Select IMEIs" emptyText="No phones" summary={(n) => `${n} phones`} options={(data ?? []).map((u) => ({ value: u.id, label: [u.imei1, u.imei2].filter(Boolean).join(' / ') }))} />;
}
