import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  EXPENSE_VOID_ROLES,
  PAYMENT_MODE_LABELS,
  PAYMENT_MODES,
  ROLES,
  type DayBookDto,
  type ExpenseDto,
  type PaymentMode,
} from '@msm/shared';
import { QuickDateRange } from '@/components/ui/QuickDateRange';
import { Button } from '@/components/ui/Button';
import { SplitPayment, singleMode, splitToBody } from '@/components/ui/SplitPayment';
import { IconAction } from '@/components/ui/IconAction';
import { Card } from '@/components/ui/Card';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, inputClass } from '@/components/ui/Field';
import { FilterBar } from '@/components/ui/Filters';
import { FormActions } from '@/components/ui/FormActions';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { useServiceList } from '@/features/masters/useServiceList';
import { useAuth } from '@/features/auth/auth-context';
import { StatCard } from '@/features/dashboard/StatCard';
import { api, ApiError } from '@/lib/api-client';
import { toQueryString } from '@/lib/crud';
import { formatCurrency, formatDate, formatDateTime, todayIso } from '@/lib/format';
import { BranchScopePicker } from './BranchScopePicker';
import { ArrowDownLeft, Ban, Banknote, Check, Download, FileText, Landmark, ReceiptText, Scale, Undo2, Wallet } from 'lucide-react';
import { downloadXlsx } from '@/lib/xlsx';
import type { DayClosingStatusDto } from '@msm/shared';
import { openPrintWindow, writeTable } from '@/lib/print-table';

const rupeeFmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const rupees = (n: number) => rupeeFmt.format(Math.round(n));

/** How many of the latest records the short view shows. */
const RECENT = 5;

/** Sections opened from the cards at the top. */
const VIEWS = {
  received: 'Received',
  refunds: 'Refunds',
  expenses: 'Expenses',
  net: 'Net – full history',
  cash: 'Cash in hand',
  online: 'Online balance',
} as const;
type View = keyof typeof VIEWS;

export function DayBookPage() {
  const { user } = useAuth();
  const canVoid = !!user && EXPENSE_VOID_ROLES.includes(user.role);
  const canApprove = user?.role === ROLES.BRANCH_MANAGER || user?.role === ROLES.SUPER_ADMIN;
  const queryClient = useQueryClient();
  const approve = useMutation({
    mutationFn: (id: string) => api.post(`/accounts/expenses/${id}/approve`, {}),
    onSuccess: () => {
      toast.success('Expense approved');
      void queryClient.invalidateQueries({ queryKey: ['accounts'] });
    },
    onError: (e) => toast.error(e.message),
  });
  const canOpenJobs = user?.role !== ROLES.ACCOUNTS;
  // CCO only sees today and yesterday — no older records.
  const isCco = user?.role === ROLES.CCO;
  // The open section lives in the URL, so it survives a refresh or coming back from a job.
  const [urlParams, setUrlParams] = useSearchParams();
  // Dashboard "View details" links open the day book on the period the dashboard showed.
  const linkedDate = (key: string) => {
    const value = urlParams.get(key);
    return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : todayIso();
  };
  const [from, setFrom] = useState(() => linkedDate('from'));
  const [to, setTo] = useState(() => linkedDate('to'));
  const [branchId, setBranchId] = useState(() => urlParams.get('branchId') ?? '');
  const [adding, setAdding] = useState(false);
  const [voiding, setVoiding] = useState<ExpenseDto | null>(null);
  const requested = urlParams.get('view');
  const view = requested && Object.hasOwn(VIEWS, requested) ? (requested as View) : null;
  const [modeFilter, setModeFilter] = useState<PaymentMode | ''>('');
  const [search, setSearch] = useState('');
  const openView = (next: View | null) => {
    setModeFilter('');
    setSearch('');
    setUrlParams(next ? { view: next } : {}, { replace: true });
  };
  const card = (key: View) => ({ onClick: () => openView(view === key ? null : key), active: view === key });

  const params = { from, to, branchId };
  const { data, isLoading, error } = useQuery({
    queryKey: ['accounts', 'day-book', params],
    queryFn: () => api.get<DayBookDto>(`/accounts/day-book?${toQueryString(params)}`),
  });

  const exportRows = (d: DayBookDto) => {
    const rows: (string | number)[][] = [
      ...d.payments.map((p) => [formatDateTime(p.createdAt), p.kind === 'REFUND' ? 'Refund' : p.kind === 'ADVANCE' ? 'Advance' : 'Payment', p.job.jobNumber, p.job.customer, PAYMENT_MODE_LABELS[p.mode], p.kind === 'REFUND' ? -p.amount : p.amount, p.receivedBy]),
      ...d.expenseItems.filter((e) => !e.voided).map((e) => [formatDate(e.expenseDate), `Expense: ${e.category}`, '', e.description, PAYMENT_MODE_LABELS[e.mode], -e.amount, `${e.createdBy.name}${e.approved ? ` (approved ${e.approved.by})` : ''}`]),
    ];
    return rows;
  };
  const exportHeaders = ['Date / time', 'Type', 'Job', 'Customer / description', 'Mode', 'Amount', 'By'];
  const exportXlsx = () => data && void downloadXlsx(`day_book_${from}_${to}.xlsx`, exportHeaders, exportRows(data), 'Day Book');
  const exportPdf = () => {
    if (!data) return;
    const win = openPrintWindow();
    if (!win) return toast.error('Allow pop-ups to download the PDF');
    const sub = `${formatDate(from)} to ${formatDate(to)} · Opening cash ${rupees(data.openingCash)} · Received ${rupees(data.received.total)} · Expenses ${rupees(data.expenses.total)} · Refunds ${rupees(data.refunds.total)} · Closing cash ${rupees(data.closingCash)} · Online ${rupees(data.onlineBalance)} · Outstanding due ${rupees(data.outstandingDue)}`;
    writeTable(win, { title: 'Day Book', subtitle: sub, headers: exportHeaders, rows: exportRows(data), landscape: true });
  };

  const quick = (f: string, t: string) => {
    setFrom(f);
    setTo(t);
  };

  const paymentColumns: Column<DayBookDto['payments'][number]>[] = [
    { header: 'Time', cell: (p) => <span className="whitespace-nowrap text-slate-600">{formatDateTime(p.createdAt)}</span> },
    {
      header: 'Job',
      cell: (p) =>
        canOpenJobs ? (
          <Link to={`/jobs/${p.job.id}`} className="font-mono text-brand-600 hover:underline">
            {p.job.jobNumber}
          </Link>
        ) : (
          <span className="font-mono">{p.job.jobNumber}</span>
        ),
    },
    { header: 'Customer', cell: (p) => p.job.customer },
    { header: 'Type', cell: (p) => (p.kind === 'ADVANCE' ? 'Advance' : p.kind === 'FINAL' ? 'Payment' : 'Refund') },
    { header: 'Mode', cell: (p) => `${PAYMENT_MODE_LABELS[p.mode]}${p.reference ? ` (${p.reference})` : ''}` },
    {
      header: 'Amount',
      className: 'text-right',
      cell: (p) => (
        <span className={`font-medium ${p.kind === 'REFUND' ? 'text-orange-700' : 'text-emerald-700'}`}>
          {p.kind === 'REFUND' ? '− ' : ''}
          {formatCurrency(p.amount)}
        </span>
      ),
    },
    { header: 'By', cell: (p) => p.receivedBy },
  ];

  const expenseColumns: Column<ExpenseDto>[] = [
    { header: 'Date', cell: (e) => formatDate(e.expenseDate) },
    { header: 'Category', cell: (e) => e.category },
    {
      header: 'Description',
      cell: (e) => (
        <span className={e.voided ? 'text-slate-400 line-through' : ''}>
          {e.description}
          {e.voided && <span className="ml-2 text-xs no-underline">(voided by {e.voided.by}: {e.voided.reason})</span>}
        </span>
      ),
    },
    { header: 'Mode', cell: (e) => PAYMENT_MODE_LABELS[e.mode] },
    { header: 'Amount', className: 'text-right', cell: (e) => <span className={e.voided ? 'text-slate-400' : 'font-medium'}>{formatCurrency(e.amount)}</span> },
    { header: 'Added by', cell: (e) => e.createdBy.name },
    {
      header: 'Approved by',
      cell: (e) =>
        e.approved ? (
          <span className="text-sm text-emerald-700">{e.approved.by}</span>
        ) : canApprove && !e.voided ? (
          <IconAction icon={Check} tone="success" label="Approve expense" loading={approve.isPending && approve.variables === e.id} onClick={() => approve.mutate(e.id)} />
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    {
      header: '',
      className: 'text-right',
      cell: (e) =>
        canVoid && !e.voided && (
          <IconAction icon={Ban} tone="danger" label="Void expense" onClick={() => setVoiding(e)} />
        ),
    },
  ];

  // Filters for an opened section. Cash and online are limited to their own payment modes.
  const term = search.trim().toLowerCase();
  const matches = (...values: string[]) => !term || values.some((v) => v.toLowerCase().includes(term));
  const modeOk = (mode: PaymentMode) =>
    (view !== 'cash' || mode === 'CASH') && (view !== 'online' || mode !== 'CASH') && (!modeFilter || mode === modeFilter);
  const shownPayments = (data?.payments ?? []).filter(
    (p) =>
      (view !== 'received' || p.kind !== 'REFUND') &&
      (view !== 'refunds' || p.kind === 'REFUND') &&
      modeOk(p.mode) &&
      matches(p.job.jobNumber, p.job.customer, p.receivedBy, p.reference ?? ''),
  );
  const shownExpenses = (data?.expenseItems ?? []).filter((e) => modeOk(e.mode) && matches(e.category, e.description, e.createdBy.name));

  return (
    <div className="space-y-5">
      <PageHeader title="Day Book" description="Money received, refunds and office expenses" actions={<>
        <Button variant="secondary" size="sm" disabled={!data} onClick={exportXlsx}><Download className="size-4" /> Excel</Button>
        <Button variant="secondary" size="sm" disabled={!data} onClick={exportPdf}><FileText className="size-4" /> PDF</Button>
        <Button onClick={() => setAdding(true)}>Add expense</Button>
      </>} />
      <FilterBar>
        <BranchScopePicker value={branchId} onChange={setBranchId} />
        {isCco ? (
          <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-sm">
            {([['Today', todayIso()], ['Yesterday', todayIso(-1)]] as const).map(([label, day]) => (
              <button
                key={label}
                type="button"
                onClick={() => quick(day, day)}
                className={`rounded px-3 py-1.5 ${from === day && to === day ? 'bg-brand-600 text-white' : 'text-slate-700 hover:bg-slate-50'}`}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <>
            <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="From" className={`${inputClass} w-40!`} />
            <span className="text-slate-500">to</span>
            <input type="date" value={to} min={from} max={todayIso()} onChange={(e) => setTo(e.target.value)} aria-label="To" className={`${inputClass} w-40!`} />
            <QuickDateRange onSelect={quick} allowAll={false} label={false} />
          </>
        )}
      </FilterBar>

      {(user?.role === ROLES.BRANCH_MANAGER || (user?.role === ROLES.SUPER_ADMIN && !!branchId)) && from === to && <DayClosingCard date={from} branchId={branchId} />}
      {error && <p className="text-sm text-red-600">{error.message}</p>}
      {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
      {data && (
        <>
          {/* Same compact cards as the dashboard: whole rupees, icon badge, 2 / 3 / 4 per row. */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            <StatCard label="Received" value={rupees(data.received.total)} tone="good" icon={ArrowDownLeft} {...card('received')} />
            <StatCard label="Refunds" value={rupees(data.refunds.total)} tone="warning" icon={Undo2} {...card('refunds')} />
            <StatCard label="Expenses" value={rupees(data.expenses.total)} icon={ReceiptText} {...card('expenses')} />
            <StatCard label="Net" value={rupees(data.net)} tone="brand" icon={Scale} {...card('net')} />
            <StatCard label="Cash in hand" value={rupees(data.cashInHand)} tone="info" icon={Wallet} hint={`${data.deliveredCount} delivered`} {...card('cash')} />
            <StatCard label="Opening cash" value={rupees(data.openingCash)} icon={Banknote} hint="Before this period" />
            <StatCard label="Closing cash" value={rupees(data.closingCash)} tone="info" icon={Wallet} hint="Opening + cash in hand" />
            <StatCard label="Online balance" value={rupees(data.onlineBalance)} icon={Landmark} hint="UPI + card, net" {...card('online')} />
            <StatCard label="Total available" value={rupees(data.totalAvailable)} tone="good" icon={Scale} hint="Cash + online" />
            <StatCard label="Customer due" value={rupees(data.outstandingDue)} tone="warning" icon={ReceiptText} hint="Ready phones, unpaid" />
          </div>

          {view === null ? (
            <>
              <p className="text-sm text-slate-500">Showing the latest {RECENT} records. Click a card above to open its full list.</p>
              <Card
                title="Recent payments"
                actions={data.payments.length > RECENT && <Button variant="link" onClick={() => openView('net')}>View all {data.payments.length}</Button>}
              >
                <DataTable columns={paymentColumns} rows={data.payments.slice(-RECENT).reverse()} rowKey={(p) => p.id} emptyMessage="No payments in this period" />
              </Card>
              <Card
                title="Recent expenses"
                actions={data.expenseItems.length > RECENT && <Button variant="link" onClick={() => openView('expenses')}>View all {data.expenseItems.length}</Button>}
              >
                <DataTable columns={expenseColumns} rows={data.expenseItems.slice(-RECENT).reverse()} rowKey={(e) => e.id} emptyMessage="No expenses in this period" />
              </Card>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="mr-auto text-base font-semibold text-slate-900">{VIEWS[view]}</h2>
                <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search records" placeholder="Search job, customer, description, staff…" className={`${inputClass} w-72!`} />
                {view !== 'cash' && (
                  <select value={modeFilter} onChange={(e) => setModeFilter(e.target.value as PaymentMode | '')} aria-label="Payment mode" className={`${inputClass} w-40!`}>
                    <option value="">All modes</option>
                    {PAYMENT_MODES.filter((m) => view !== 'online' || m !== 'CASH').map((m) => (
                      <option key={m} value={m}>{PAYMENT_MODE_LABELS[m]}</option>
                    ))}
                  </select>
                )}
                <Button variant="secondary" size="sm" onClick={() => openView(null)}>Back to short view</Button>
              </div>

              {view === 'net' && (
                <Card title={`By payment mode · ${data.deliveredCount} phone${data.deliveredCount === 1 ? '' : 's'} delivered (invoiced ${formatCurrency(data.invoicedTotal)})`}>
                  <table className="w-full text-sm">
                    <thead className="text-left text-slate-500">
                      <tr>
                        <th className="py-1.5 font-medium"></th>
                        {PAYMENT_MODES.map((m) => (
                          <th key={m} className="py-1.5 text-right font-medium">{PAYMENT_MODE_LABELS[m]}</th>
                        ))}
                        <th className="py-1.5 text-right font-medium">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {([['Received', data.received], ['Refunds', data.refunds], ['Expenses', data.expenses]] as const).map(([label, t]) => (
                        <tr key={label}>
                          <td className="py-1.5">{label}</td>
                          {PAYMENT_MODES.map((m) => (
                            <td key={m} className="py-1.5 text-right">{formatCurrency(t[m])}</td>
                          ))}
                          <td className="py-1.5 text-right font-medium">{formatCurrency(t.total)}</td>
                        </tr>
                      ))}
                      <tr className="font-semibold">
                        <td className="py-1.5">Net</td>
                        {PAYMENT_MODES.map((m) => (
                          <td key={m} className="py-1.5 text-right">{formatCurrency(data.received[m] - data.refunds[m] - data.expenses[m])}</td>
                        ))}
                        <td className="py-1.5 text-right">{formatCurrency(data.net)}</td>
                      </tr>
                    </tbody>
                  </table>
                </Card>
              )}

              {view === 'expenses' && data.expenseByCategory.length > 0 && (
                <Card title="Expenses by category">
                  <table className="w-full text-sm">
                    <tbody className="divide-y divide-slate-100">
                      {data.expenseByCategory.map((c) => (
                        <tr key={c.category}>
                          <td className="py-1.5">{c.category}</td>
                          <td className="py-1.5 text-right font-medium">{formatCurrency(c.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              )}

              {view !== 'expenses' && (
                <Card title={`${view === 'refunds' ? 'Refunds' : 'Payments'} (${shownPayments.length})`}>
                  <DataTable columns={paymentColumns} rows={shownPayments} rowKey={(p) => p.id} emptyMessage="No matching records in this period" />
                </Card>
              )}
              {view !== 'received' && view !== 'refunds' && (
                <Card title={`Expenses (${shownExpenses.length})`}>
                  <DataTable columns={expenseColumns} rows={shownExpenses} rowKey={(e) => e.id} emptyMessage="No matching expenses in this period" />
                </Card>
              )}
            </>
          )}
        </>
      )}

      <Modal open={adding} onClose={() => setAdding(false)} title="Add expense" size="sm">
        {adding && <ExpenseForm branchId={branchId} onDone={() => setAdding(false)} />}
      </Modal>
      <Modal open={!!voiding} onClose={() => setVoiding(null)} title="Void expense" size="sm">
        {voiding && <VoidForm expense={voiding} onDone={() => setVoiding(null)} />}
      </Modal>
    </div>
  );
}

const CUSTOM = '__custom__';

function ExpenseForm({ branchId, onDone }: { branchId: string; onDone: () => void }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ category: '', description: '', amount: '', expenseDate: todayIso() });
  const [pay, setPay] = useState(() => singleMode<PaymentMode>('CASH'));
  const [custom, setCustom] = useState(false);
  const categories = useServiceList('EXPENSE');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: () => api.post('/accounts/expenses', { ...form, ...splitToBody(pay, Number(form.amount) || 0), branchId: user?.branch ? undefined : branchId || null }),
    onSuccess: () => {
      toast.success('Expense added');
      void queryClient.invalidateQueries({ queryKey: ['accounts'] });
      onDone();
    },
    onError: (err) => {
      const d = err instanceof ApiError ? (err.details as Record<string, string[]> | undefined) : undefined;
      if (d) setErrors(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v?.[0]])));
      else toast.error(err.message);
    },
  });

  return (
    <form onSubmit={(e) => (e.preventDefault(), save.mutate())} className="space-y-4">
      {!user?.branch && !branchId && <p className="text-sm text-amber-700">Select a branch at the top of the page first.</p>}
      <Field label="Category" required error={errors.category}>
        <select value={custom ? CUSTOM : form.category} onChange={(e) => { const isCustom = e.target.value === CUSTOM; setCustom(isCustom); setForm((f) => ({ ...f, category: isCustom ? '' : e.target.value })); }} className={inputClass}>
          <option value="">Select category</option>
          {categories.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
          <option value={CUSTOM}>Custom category…</option>
        </select>
        {custom && (
          <input value={form.category} onChange={set('category')} autoFocus className={`${inputClass} mt-2`} placeholder="Type the new category" />
        )}
      </Field>
      <Field label="Description" required error={errors.description}>
        <input value={form.description} onChange={set('description')} className={inputClass} placeholder="e.g. Tea for staff" />
      </Field>
      <Field label="Amount (₹)" required error={errors.amount}>
        <input value={form.amount} onChange={set('amount')} inputMode="decimal" className={inputClass} />
      </Field>
      <SplitPayment rows={pay} onChange={setPay} total={Number(form.amount) || 0} label="Paid by" />
      <Field label="Date" error={errors.expenseDate}>
        <input type="date" value={form.expenseDate} max={todayIso()} onChange={set('expenseDate')} className={inputClass} />
      </Field>
      <FormActions onCancel={onDone} loading={save.isPending} submitLabel="Add expense" />
    </form>
  );
}

function VoidForm({ expense, onDone }: { expense: ExpenseDto; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => api.post(`/accounts/expenses/${expense.id}/void`, { reason }),
    onSuccess: () => {
      toast.success('Expense voided');
      void queryClient.invalidateQueries({ queryKey: ['accounts'] });
      onDone();
    },
    onError: (err) => toast.error(err.message),
  });
  return (
    <form onSubmit={(e) => (e.preventDefault(), save.mutate())} className="space-y-4">
      <p className="text-sm text-slate-600">
        {expense.description} · {formatCurrency(expense.amount)}
      </p>
      <Field label="Reason" required>
        <input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus className={inputClass} placeholder="e.g. Entered twice" />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>Back</Button>
        <Button type="submit" variant="danger" disabled={reason.trim().length < 3} loading={save.isPending}>Void expense</Button>
      </div>
    </form>
  );
}

/** Close the business day: compare the cash the system expects with the cash actually counted. */
function DayClosingCard({ date, branchId }: { date: string; branchId: string }) {
  const queryClient = useQueryClient();
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const q = useQuery({
    queryKey: ['manager', 'day-closing', date, branchId],
    queryFn: () => api.get<DayClosingStatusDto>(`/manager/day-closing?${toQueryString({ date, branchId })}`),
  });
  const close = useMutation({
    mutationFn: () => api.post('/manager/day-closing', { date, branchId: branchId || undefined, countedCash: counted === '' ? null : Number(counted), note: note.trim() || undefined }),
    onSuccess: () => {
      toast.success('Day closed');
      void queryClient.invalidateQueries({ queryKey: ['manager'] });
    },
    onError: (e) => toast.error(e.message),
  });
  const d = q.data;
  if (!d) return null;
  if (d.closing) {
    const c = d.closing;
    return (
      <Card title={`Day closed — ${formatDate(date)}`}>
        <p className="text-sm">
          Expected cash {formatCurrency(c.expectedCash)}
          {c.countedCash != null && <> · counted {formatCurrency(c.countedCash)} · <b className={c.variance ? 'text-red-600' : 'text-emerald-700'}>{c.variance ? `difference ${formatCurrency(c.variance)}` : 'matches'}</b></>}
          {c.note && <> · “{c.note}”</>}
          <span className="block text-xs text-slate-500">Closed by {c.closedBy} on {formatDateTime(c.closedAt)}</span>
        </p>
      </Card>
    );
  }
  return (
    <Card title={`Close the day — ${formatDate(date)}`}>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => (e.preventDefault(), close.mutate())}>
        <div className="text-sm">Expected cash in drawer<div className="text-lg font-semibold">{formatCurrency(d.expectedCash)}</div></div>
        <label className="text-sm">Counted cash (₹)<input value={counted} onChange={(e) => setCounted(e.target.value)} inputMode="decimal" className={`${inputClass} mt-1 w-36!`} /></label>
        <label className="text-sm">Note<input value={note} onChange={(e) => setNote(e.target.value)} className={`${inputClass} mt-1 w-64!`} placeholder="optional" /></label>
        <Button type="submit" loading={close.isPending}>Close day</Button>
      </form>
    </Card>
  );
}
