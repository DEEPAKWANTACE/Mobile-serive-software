import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { LogOut, Menu, Plus, Search, Smartphone, X } from 'lucide-react';
import { ROLE_LABELS, ROLES } from '@msm/shared';
import { useAuth } from '@/features/auth/auth-context';
import { useShopSettings } from '@/features/settings/useShopSettings';
import { FindJobModal } from '@/features/jobs/FindJobModal';
import { useSalesAccess } from '@/features/sales/access';
import { departmentOf } from './navigation';
import { SidebarPanels } from './SidebarPanels';
import { ReminderCenter } from '@/features/reminders/ReminderCenter';
import { ThemePicker } from '@/features/theme/ThemePicker';
import { useNewOrderAlert } from '@/features/purchase/useNewOrderAlert';

export function AppLayout() {
  const { user, logout } = useAuth();
  const { data: shop } = useShopSettings();
  const { can } = useSalesAccess();
  const newOrders = useNewOrderAlert();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [findJobOpen, setFindJobOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const appName = shop?.shopName ?? 'Mobile Service Management';
  const jobTab = new URLSearchParams(location.search).get('tab');
  const inSales = departmentOf(location.pathname) === 'sales';
  const isJobMasterList = location.pathname === '/jobs' && (!jobTab || jobTab === 'show');

  // Close the mobile menu on navigation; keep the browser tab titled with the shop name.
  useEffect(() => setMenuOpen(false), [location.pathname, location.search]);
  // The app shell owns the scroll container, so reset it when opening another page.
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [location.pathname]);
  useEffect(() => {
    document.title = appName;
  }, [appName]);
  if (!user) return null;

  const sidebar = (
    <>
      <div className="app-chrome flex h-16 shrink-0 items-center gap-2.5 border-b border-slate-200 px-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-600 text-white">
          <Smartphone className="size-5" />
        </span>
        <span className="min-w-0 truncate leading-tight font-semibold text-slate-900">{appName}</span>
        <button type="button" onClick={() => setMenuOpen(false)} aria-label="Close menu" className="ml-auto rounded p-1 text-slate-500 hover:bg-slate-100 lg:hidden">
          <X className="size-5" />
        </button>
      </div>
      <SidebarPanels role={user.role} newOrders={newOrders} />
    </>
  );

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {/* Desktop sidebar */}
      <aside className="app-sidebar hidden min-h-0 w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex print:hidden">{sidebar}</aside>

      {/* Mobile / tablet drawer */}
      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden print:hidden">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setMenuOpen(false)} aria-hidden />
          <aside className="app-sidebar relative flex h-full w-72 max-w-[85%] flex-col bg-white shadow-xl">{sidebar}</aside>
        </div>
      )}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="app-chrome flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6 print:hidden">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={() => setMenuOpen(true)} aria-label="Open menu" className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden">
              <Menu className="size-5" />
            </button>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-slate-900 lg:hidden">{appName}</div>
              <div className="flex min-w-0 items-center gap-2 text-xs text-slate-500 sm:text-sm">
                {inSales && <span className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">Sales &amp; Trading</span>}
                <span className="truncate">{user.branch ? `${user.branch.name} (${user.branch.code})` : 'All branches'}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-4">
            {inSales && can.has('billing') && location.pathname !== '/sales/billing' && (
              <Link
                to="/sales/billing"
                className="inline-flex items-center gap-1.5 rounded-md bg-brand-600 px-2.5 py-1.5 text-xs font-medium text-white shadow-xs transition hover:bg-brand-700 sm:text-sm"
                title="Make a new sales bill"
              >
                <Plus className="size-4" />
                <span className="hidden sm:inline">New sales bill</span>
              </Link>
            )}
            {!inSales && user.role === ROLES.CCO && (
              <Link
                to="/jobs/new"
                className="inline-flex items-center gap-1.5 rounded-md bg-brand-600 px-2.5 py-1.5 text-xs font-medium text-white shadow-xs transition hover:bg-brand-700 sm:text-sm"
                title="Create a new job sheet"
              >
                <Plus className="size-4" />
                <span className="hidden sm:inline">New job sheet</span>
              </Link>
            )}
            <ThemePicker />
            {user.role !== ROLES.SALES_OPERATOR && <ReminderCenter />}
            {!inSales && ([ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO] as const).some((r) => r === user.role) && (
              <button
                type="button"
                onClick={() => setFindJobOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-100 transition shadow-xs"
                title="Search job by mobile number or job number"
              >
                <Search className="size-4 text-slate-500" />
                <span className="hidden sm:inline">Find a job</span>
              </button>
            )}
            <div className="hidden text-right text-sm sm:block">
              <div className="font-medium">{user.name}</div>
              <div className="text-slate-500">{ROLE_LABELS[user.role]}</div>
            </div>
            <button
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50"
            >
              <LogOut className="size-4" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </header>
        <FindJobModal open={findJobOpen} onClose={() => setFindJobOpen(false)} />
        <main ref={mainRef} className={`app-canvas flex min-h-0 flex-1 flex-col overscroll-contain print:overflow-visible ${isJobMasterList ? 'overflow-hidden' : 'overflow-y-auto'}`}>
          <div className={`${isJobMasterList ? 'min-h-0 flex-1' : 'grow shrink-0'} p-3 sm:p-5 print:p-0`}>
            <Suspense fallback={<p className="p-4 text-sm text-slate-500">Loading…</p>}>
              <Outlet />
            </Suspense>
          </div>
          <footer className={`app-chrome shrink-0 border-t border-slate-200 bg-white px-6 py-3 text-center text-xs text-slate-500 print:hidden ${isJobMasterList ? 'hidden' : ''}`}>
            © {new Date().getFullYear()} {appName} · {inSales ? 'Sales & Trading' : 'Repair management system'}
          </footer>
        </main>
      </div>
    </div>
  );
}
