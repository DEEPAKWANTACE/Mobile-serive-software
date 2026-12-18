import { useState } from 'react';
import { BookOpen, IndianRupee, Pencil, Plus } from 'lucide-react';
import { SALES_MONEY_MODES, SALES_STOCK_ROLES, type SalesSupplierDto, type SalesSupplierLedgerDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Drawer } from '@/components/ui/Drawer';
import { Field, inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { IconAction, IconActions } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { singleMode, SplitPayment, splitToPayments } from '@/components/ui/SplitPayment';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuth } from '@/features/auth/auth-context';
import { api } from '@/lib/api-client';
import { formatCurrency, formatDateTime } from '@/lib/format';
import { Badge, moneyModes, Switch, useSales, useSalesSave } from './common';

type Open = { kind: 'edit' | 'pay' | 'ledger'; supplier: SalesSupplierDto } | { kind: 'new' } | null;

/** Suppliers of the Sales department and what is still to be paid to each. */
export function SalesSuppliersPage() {
  const { user } = useAuth();
  const manages = !!user && SALES_STOCK_ROLES.includes(user.role);
  const { data, isLoading } = useSales<SalesSupplierDto[]>('suppliers');
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const owed = (data ?? []).reduce((s, x) => s + Math.max(0, x.balance), 0);
  const columns: Column<SalesSupplierDto>[] = [
    { header: 'Supplier', cell: (s) => <><span className="font-medium">{s.name}</span>{!s.isActive && <> <StatusBadge active={false} /></>}<div className="text-xs text-slate-500">{[s.phone, s.gstin].filter(Boolean).join(' · ')}</div></> },
    { header: 'Purchased', className: 'text-right', cell: (s) => formatCurrency(s.purchased) },
    { header: 'Paid', className: 'text-right', cell: (s) => formatCurrency(s.paid) },
    { header: 'Balance', className: 'text-right', cell: (s) => (s.balance > 0 ? <Badge tone="amber">To pay {formatCurrency(s.balance)}</Badge> : s.balance < 0 ? <Badge tone="blue">Advance {formatCurrency(-s.balance)}</Badge> : <Badge tone="green">Settled</Badge>) },
    {
      header: 'Actions', className: 'text-right',
      cell: (s) => (
        <IconActions>
          {manages && <IconAction icon={IndianRupee} label="Pay supplier" onClick={() => setOpen({ kind: 'pay', supplier: s })} />}
          <IconAction icon={BookOpen} label="Account history" onClick={() => setOpen({ kind: 'ledger', supplier: s })} />
          {manages && <IconAction icon={Pencil} label="Edit" onClick={() => setOpen({ kind: 'edit', supplier: s })} />}
        </IconActions>
      ),
    },
  ];
  return (
    <div>
      <PageHeader title="Suppliers" description={`Sales & Trading suppliers · ${formatCurrency(owed)} to pay`} actions={manages && <Button onClick={() => setOpen({ kind: 'new' })}><Plus className="size-4" /> Add supplier</Button>} />
      <DataTable columns={columns} rows={data} rowKey={(s) => s.id} isLoading={isLoading} emptyMessage="No suppliers yet" />
      <Modal open={open?.kind === 'new' || open?.kind === 'edit'} onClose={close} title={open?.kind === 'edit' ? 'Edit supplier' : 'Add supplier'}>{(open?.kind === 'new' || open?.kind === 'edit') && <SupplierForm supplier={open.kind === 'edit' ? open.supplier : undefined} onDone={close} />}</Modal>
      <Modal open={open?.kind === 'pay'} onClose={close} title={open?.kind === 'pay' ? `Pay ${open.supplier.name}` : ''}>{open?.kind === 'pay' && <PayForm supplier={open.supplier} onDone={close} />}</Modal>
      <Drawer open={open?.kind === 'ledger'} onClose={close} title={open?.kind === 'ledger' ? open.supplier.name : ''}>{open?.kind === 'ledger' && <Ledger id={open.supplier.id} />}</Drawer>
    </div>
  );
}

export function SupplierForm({ supplier, onDone }: { supplier?: SalesSupplierDto; onDone: (id?: string) => void }) {
  const [v, setV] = useState({ name: supplier?.name ?? '', phone: supplier?.phone ?? '', gstin: supplier?.gstin ?? '', address: supplier?.address ?? '', isActive: supplier?.isActive ?? true });
  const { save, saving, errors } = useSalesSave(
    () => { const { isActive, ...rest } = v; return supplier ? api.patch<undefined>(`/sales/suppliers/${supplier.id}`, { ...rest, isActive }) : api.post<{ id: string }>('/sales/suppliers', rest); },
    { success: 'Supplier saved', onDone: (r) => onDone(r?.id), fields: ['name', 'phone', 'gstin', 'address'] },
  );
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <Field label="Name" required error={errors.name}><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={120} data-autofocus className={inputClass} /></Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Phone" error={errors.phone}><input value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} inputMode="tel" maxLength={20} className={inputClass} /></Field>
        <Field label="GSTIN" error={errors.gstin}><input value={v.gstin} onChange={(e) => setV({ ...v, gstin: e.target.value.toUpperCase() })} maxLength={15} className={`${inputClass} font-mono`} /></Field>
      </div>
      <Field label="Address" error={errors.address}><input value={v.address} onChange={(e) => setV({ ...v, address: e.target.value })} maxLength={300} className={inputClass} /></Field>
      {supplier && <Switch checked={v.isActive} onChange={(isActive) => setV({ ...v, isActive })} label="Active supplier" />}
      <FormActions onCancel={() => onDone()} loading={saving} />
    </form>
  );
}

function PayForm({ supplier, onDone }: { supplier: SalesSupplierDto; onDone: () => void }) {
  const [amount, setAmount] = useState(supplier.balance > 0 ? String(supplier.balance) : '');
  const [rows, setRows] = useState(() => singleMode<(typeof SALES_MONEY_MODES)[number]>('CASH'));
  const total = Number(amount) || 0;
  const { save, saving, errors } = useSalesSave(() => api.post(`/sales/suppliers/${supplier.id}/payments`, { payments: splitToPayments(rows, total) }), { success: 'Payment recorded', onDone, fields: ['payments'] });
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <p className="text-sm text-slate-600">{supplier.balance > 0 ? <>To pay: <b>{formatCurrency(supplier.balance)}</b></> : 'Nothing is due. A payment now is kept as an advance.'}</p>
      <Field label="Amount (₹)" required error={errors.payments}><input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" data-autofocus className={inputClass} /></Field>
      <SplitPayment rows={rows} onChange={setRows} total={total} modes={moneyModes} label="Paid by" />
      <FormActions onCancel={onDone} loading={saving} submitLabel="Save payment" />
    </form>
  );
}

function Ledger({ id }: { id: string }) {
  const { data, isLoading } = useSales<SalesSupplierLedgerDto>(`suppliers/${id}/ledger`);
  if (isLoading || !data) return <p className="text-sm text-slate-500">Loading…</p>;
  if (!data.entries.length) return <p className="text-sm text-slate-500">No purchases or payments yet.</p>;
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {data.entries.map((e) => (
        <li key={e.id} className="flex justify-between gap-3 py-2">
          <span>{e.text}<span className="block text-xs text-slate-500">{formatDateTime(e.at)} · {e.by}</span></span>
          <span className={`font-medium whitespace-nowrap ${e.kind === 'PAYMENT' ? 'text-emerald-700' : ''}`}>{e.kind === 'PAYMENT' ? '− ' : ''}{formatCurrency(e.amount)}</span>
        </li>
      ))}
    </ul>
  );
}
