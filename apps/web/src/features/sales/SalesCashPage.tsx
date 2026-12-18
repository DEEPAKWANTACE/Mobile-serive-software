import { useState } from 'react';
import { Link } from 'react-router';
import { Lock, Plus, Trash2 } from 'lucide-react';
import { ROLES, roundMoney, SALES_EXPENSE_CATEGORIES, SALES_MONEY_MODES, SALES_PAY_MODE_LABELS, SALES_PAY_MODES, type SalesCashBookDto } from '@msm/shared';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { ExportButtons } from '@/components/ui/ExportButtons';
import { Field, inputClass } from '@/components/ui/Field';
import { FormActions } from '@/components/ui/FormActions';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { singleMode, SplitPayment, splitToPayments } from '@/components/ui/SplitPayment';
import { SuggestInput } from '@/components/ui/SuggestInput';
import { useAuth } from '@/features/auth/auth-context';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { api } from '@/lib/api-client';
import { formatCurrency, formatDate, formatDateTime, todayIso } from '@/lib/format';
import { Badge, DateRange, moneyModes, ReasonForm, useSales, useSalesSave } from './common';

type Entry = SalesCashBookDto['entries'][number];
const KIND = { RECEIPT: ['Received', 'green'], REFUND: ['Refund', 'amber'], EXPENSE: ['Expense', 'red'], SUPPLIER: ['Supplier', 'red'] } as const;

/** Money of the Sales department only: receipts, refunds, expenses and the daily cash count. */
export function SalesCashPage() {
  const { user } = useAuth();
  const { branchId, picker } = useStoreBranch();
  const [range, setRange] = useState({ from: todayIso(), to: todayIso() });
  const { data, isLoading } = useSales<SalesCashBookDto>('cash-book', { ...range, branchId });
  const [open, setOpen] = useState<'expense' | 'close' | Entry | null>(null);
  const close = () => setOpen(null);
  const canVoid = user?.role === ROLES.SUPER_ADMIN || user?.role === ROLES.BRANCH_MANAGER || user?.role === ROLES.ACCOUNTS;
  const remove = useSalesSave((reason: string) => api.post(`/sales/expenses/${(open as Entry).id}/void`, { reason }), { success: 'Expense removed', onDone: close, fields: ['reason'] });

  const columns: Column<Entry>[] = [
    { header: 'Time', cell: (e) => <span className="whitespace-nowrap">{formatDateTime(e.at)}</span> },
    { header: 'Type', cell: (e) => <Badge tone={e.voided ? 'grey' : KIND[e.kind][1]}>{e.voided ? 'Removed' : KIND[e.kind][0]}</Badge> },
    { header: 'Details', cell: (e) => <>{e.invoiceId ? <Link to={`/sales/invoices/${e.invoiceId}`} className="text-brand-700 hover:underline">{e.text}</Link> : e.text}{(e.voided ?? e.reference) && <div className="text-xs text-slate-500">{e.voided ?? e.reference}</div>}</> },
    { header: 'Mode', cell: (e) => SALES_PAY_MODE_LABELS[e.mode] },
    { header: 'Amount', className: 'text-right', cell: (e) => <span className={e.voided ? 'text-slate-400 line-through' : e.kind === 'RECEIPT' ? 'text-emerald-700' : 'text-red-700'}>{e.kind === 'RECEIPT' ? '' : '− '}{formatCurrency(e.amount)}</span> },
    { header: 'By', cell: (e) => e.by },
    ...(canVoid ? [{ header: 'Actions', className: 'text-right', cell: (e: Entry) => e.kind === 'EXPENSE' && !e.voided && <IconAction icon={Trash2} tone="danger" label="Remove expense" onClick={() => setOpen(e)} /> }] : []),
  ];
  const oneDay = range.from === range.to;
  return (
    <div>
      <PageHeader
        title="Sales Cash Book"
        description="Separate from the Service day book"
        actions={<div className="flex flex-wrap gap-2">{picker}{data?.canClose && <Button variant="secondary" onClick={() => setOpen('close')}><Lock className="size-4" /> {data.closing ? 'Close day again' : 'Close day'}</Button>}{!!branchId && <Button onClick={() => setOpen('expense')}><Plus className="size-4" /> Add expense</Button>}</div>}
      />
      <div className="mb-4"><DateRange {...range} onChange={(from, to) => from && to && setRange({ from, to })} /></div>
      {isLoading && <p className="p-6 text-center text-sm text-slate-500">Loading…</p>}
      {data && (
        <>
          {data.closing && (
            <p className={`mb-4 rounded-md px-3 py-2 text-sm ${data.closing.difference === 0 ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'}`}>
              Day closed by {data.closing.by}, {formatDateTime(data.closing.at)}. Counted {formatCurrency(data.closing.countedCash)}, expected {formatCurrency(data.closing.expectedCash)}
              {data.closing.difference !== 0 && `: ${formatCurrency(Math.abs(data.closing.difference))} ${data.closing.difference < 0 ? 'short' : 'extra'}`}{data.closing.note && ` · ${data.closing.note}`}
            </p>
          )}
          <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
            <Card title="Cash in drawer">
              <dl className="space-y-1.5 text-sm">
                <Row label="Opening cash" value={data.openingCash} />
                <Row label="+ Cash received" value={data.received.CASH} />
                <Row label="− Cash refunds" value={data.refunds.CASH} />
                <Row label="− Cash expenses" value={data.expenses.CASH} />
                {data.supplierPayments.CASH > 0 && <Row label="− Paid to suppliers" value={data.supplierPayments.CASH} />}
                <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold"><dt>Closing cash</dt><dd>{formatCurrency(data.closingCash)}</dd></div>
              </dl>
            </Card>
            <Card title="By payment mode">
              <div className="-m-2 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-right text-xs text-slate-500"><th className="p-2 text-left font-medium">Mode</th><th className="p-2 font-medium">Received</th><th className="p-2 font-medium">Refunded</th><th className="p-2 font-medium">Expenses</th><th className="p-2 font-medium">Suppliers</th><th className="p-2 font-medium">Net</th></tr></thead>
                  <tbody>
                    {[...SALES_PAY_MODES, 'total' as const].map((m) => (
                      <tr key={m} className={`border-t border-slate-100 text-right ${m === 'total' ? 'font-semibold' : ''}`}>
                        <td className="p-2 text-left whitespace-nowrap">{m === 'total' ? 'Total' : SALES_PAY_MODE_LABELS[m]}</td>
                        <td className="p-2">{formatCurrency(data.received[m])}</td><td className="p-2">{formatCurrency(data.refunds[m])}</td><td className="p-2">{formatCurrency(data.expenses[m])}</td><td className="p-2">{formatCurrency(data.supplierPayments[m])}</td>
                        <td className="p-2">{formatCurrency(roundMoney(data.received[m] - data.refunds[m] - data.expenses[m] - data.supplierPayments[m]))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
          <div className="mb-3 flex justify-end">
            <ExportButtons title="Sales Cash Book" subtitle={`${formatDate(range.from)} to ${formatDate(range.to)}`} headers={['Time', 'Type', 'Details', 'Reference', 'Mode', 'Amount', 'By']} rows={data.entries.filter((e) => !e.voided).map((e) => [formatDateTime(e.at), KIND[e.kind][0], e.text, e.reference, SALES_PAY_MODE_LABELS[e.mode], e.kind === 'RECEIPT' ? e.amount : -e.amount, e.by])} />
          </div>
          <DataTable columns={columns} rows={data.entries} rowKey={(e) => e.id} emptyMessage="No money in or out in this period" />
        </>
      )}
      <Modal open={open === 'expense'} onClose={close} title="Add Sales expense">{open === 'expense' && <ExpenseForm branchId={branchId} date={oneDay ? range.from : todayIso()} onDone={close} />}</Modal>
      <Modal open={open === 'close'} onClose={close} title={`Close ${formatDate(range.from)}`} size="sm">{open === 'close' && data && <ClosingForm book={data} branchId={branchId} onDone={close} />}</Modal>
      <Modal open={!!open && typeof open === 'object'} onClose={close} title="Remove expense?" size="sm">
        {!!open && typeof open === 'object' && <ReasonForm text={`${open.text} · ${formatCurrency(open.amount)}`} confirmLabel="Remove" saving={remove.saving} error={remove.errors.reason} onConfirm={remove.save} onClose={close} />}
      </Modal>
    </div>
  );
}

const Row = ({ label, value }: { label: string; value: number }) => <div className="flex justify-between"><dt className="text-slate-600">{label}</dt><dd>{formatCurrency(value)}</dd></div>;

function ExpenseForm({ branchId, date, onDone }: { branchId: string; date: string; onDone: () => void }) {
  const [v, setV] = useState({ category: '', description: '', amount: '', expenseDate: date });
  const [rows, setRows] = useState(() => singleMode<(typeof SALES_MONEY_MODES)[number]>('CASH'));
  const total = Number(v.amount) || 0;
  const { save, saving, errors } = useSalesSave(() => api.post('/sales/expenses', { branchId, category: v.category, description: v.description, expenseDate: v.expenseDate, payments: splitToPayments(rows, total) }), { success: 'Expense added', onDone, fields: ['category', 'description', 'expenseDate', 'payments'] });
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <Field label="Category" required error={errors.category}><SuggestInput value={v.category} onChange={(category) => setV({ ...v, category })} options={SALES_EXPENSE_CATEGORIES.map((value) => ({ value }))} placeholder="Choose or type" /></Field>
      <Field label="Description" required error={errors.description}><input value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} maxLength={200} className={inputClass} /></Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Amount (₹)" required error={errors.payments}><input value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} inputMode="decimal" className={inputClass} /></Field>
        <Field label="Date" error={errors.expenseDate}><input type="date" value={v.expenseDate} max={todayIso()} onChange={(e) => setV({ ...v, expenseDate: e.target.value })} className={inputClass} /></Field>
      </div>
      <SplitPayment rows={rows} onChange={setRows} total={total} modes={moneyModes} label="Paid by" />
      <FormActions onCancel={onDone} loading={saving} submitLabel="Add expense" />
    </form>
  );
}

function ClosingForm({ book, branchId, onDone }: { book: SalesCashBookDto; branchId: string; onDone: () => void }) {
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const difference = roundMoney((Number(counted) || 0) - book.closingCash);
  const { save, saving, errors } = useSalesSave(() => api.post('/sales/day-closing', { branchId, date: book.from, countedCash: counted, note }), { success: 'Day closed', onDone, fields: ['countedCash', 'note'] });
  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="space-y-4">
      <p className="text-sm text-slate-600">Cash that should be in the Sales drawer: <b>{formatCurrency(book.closingCash)}</b></p>
      <Field label="Cash counted (₹)" required error={errors.countedCash}><input value={counted} onChange={(e) => setCounted(e.target.value)} inputMode="decimal" data-autofocus className={inputClass} /></Field>
      {counted !== '' && <p className={`text-sm font-medium ${difference === 0 ? 'text-emerald-700' : 'text-orange-700'}`}>{difference === 0 ? 'Matches' : `${formatCurrency(Math.abs(difference))} ${difference < 0 ? 'short' : 'extra'}`}</p>}
      <Field label="Note" error={errors.note}><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={inputClass} /></Field>
      {counted !== '' ? <FormActions onCancel={onDone} loading={saving} submitLabel="Close day" /> : <div className="flex justify-end"><Button variant="secondary" onClick={onDone}>Cancel</Button></div>}
    </form>
  );
}
