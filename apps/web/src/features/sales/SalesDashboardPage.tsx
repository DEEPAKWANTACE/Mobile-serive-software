import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Boxes, HandCoins, ReceiptIndianRupee, TrendingUp, Truck, type LucideIcon } from 'lucide-react';
import { SALES_BILLING_ROLES, SALES_MONEY_ROLES, SALES_PAY_MODE_LABELS, SALES_PAY_MODES, type SalesDashboardDto } from '@msm/shared';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { useAuth } from '@/features/auth/auth-context';
import { useStoreBranch } from '@/features/inventory/useStoreBranch';
import { formatCurrency } from '@/lib/format';
import { useSales } from './common';

const bills = (n: number) => `${n} ${n === 1 ? 'bill' : 'bills'}`;

/** Today and this month in the Sales department. */
export function SalesDashboardPage() {
  const { user } = useAuth();
  const { branchId, picker } = useStoreBranch();
  const { data, isLoading } = useSales<SalesDashboardDto>('dashboard', { branchId });
  const money = !!user && SALES_MONEY_ROLES.includes(user.role);
  const receives = !!user && SALES_BILLING_ROLES.includes(user.role);
  return (
    <div>
      <PageHeader title="Sales Dashboard" description="Sales & Trading department" actions={picker} />
      {isLoading && <p className="p-10 text-center text-sm text-slate-500">Loading…</p>}
      {data && (
        <div className="space-y-4">
          {data.incoming > 0 && receives && (
            <Link to="/sales/transfers" className="flex items-center gap-3 rounded-lg bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900 transition hover:brightness-95">
              <Truck className="size-5" /> {data.incoming} stock {data.incoming === 1 ? 'delivery is' : 'deliveries are'} waiting to be received
            </Link>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {money && <Tile icon={ReceiptIndianRupee} label="Sales today" value={formatCurrency(data.today.sales)} to="/sales/reports?report=daily">{bills(data.today.bills)}{data.today.returns > 0 && ` · ${formatCurrency(data.today.returns)} returned`}</Tile>}
            {money && <Tile icon={TrendingUp} label="Net sales this month" value={formatCurrency(data.month.sales)} to="/sales/reports?report=date">{bills(data.month.bills)}{data.month.profit !== null && ` · Gross profit ${formatCurrency(data.month.profit)}`}</Tile>}
            {money && <Tile icon={HandCoins} label="Balance due" value={formatCurrency(data.due.amount)} to="/sales/invoices">{bills(data.due.bills)}</Tile>}
            <Tile icon={Boxes} label="Stock" value={`${data.stock.pieces} pieces`} to="/sales/stock">{data.stock.low} low or out · {formatCurrency(data.stock.costValue ?? data.stock.saleValue)} {data.stock.costValue !== null ? 'at cost' : 'at selling rate'}</Tile>
          </div>
          {money && (
            <Card title="Collected today" subtitle="Received less refunded">
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                {SALES_PAY_MODES.map((m) => <div key={m}><dt className="text-xs text-slate-500">{SALES_PAY_MODE_LABELS[m]}</dt><dd className="text-lg font-semibold">{formatCurrency(data.today.collected[m])}</dd></div>)}
              </dl>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

function Tile({ icon: Icon, label, value, to, children }: { icon: LucideIcon; label: string; value: string; to: string; children: ReactNode }) {
  return (
    <Link to={to} className="theme-panel block rounded-xl bg-white p-4 ring-1 ring-slate-200/80 transition hover:ring-brand-500">
      <div className="flex items-center gap-2 text-sm text-slate-600"><Icon className="size-4" aria-hidden /> {label}</div>
      <div className="mt-2 text-2xl font-semibold">{value}</div>
      <div className="mt-1 text-xs text-slate-500">{children}</div>
    </Link>
  );
}
