import { lazy, type ComponentType, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';
import { ROLE_VALUES, ROLES, SALES_ROLES, type SalesPermission } from '@msm/shared';
import { AppLayout } from '@/components/layout/AppLayout';
import { LoginPage } from '@/features/auth/LoginPage';
import { useAuth } from '@/features/auth/auth-context';
import { RequireAuth } from '@/features/auth/RequireAuth';
import { SalesCan } from '@/features/sales/access';
import { NotFoundPage } from '@/pages/NotFoundPage';

// Each page is its own file, downloaded when first opened (and fetched in the background soon after sign-in),
// so the app starts with a much smaller download.
const RELOAD_KEY = 'mss-page-reload';
const pageLoaders: (() => Promise<unknown>)[] = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function page<M, K extends keyof M>(load: () => Promise<M>, name: K & string): M[K] extends ComponentType<any> ? ReturnType<typeof lazy<M[K]>> : never;
function page<M, K extends keyof M>(load: () => Promise<M>, name: K & string) {
  pageLoaders.push(load);
  return lazy(() =>
    load().then(
      (m) => {
        sessionStorage.removeItem(RELOAD_KEY);
        return { default: m[name] as ComponentType };
      },
      (err: unknown) => {
        // After a deploy, a tab opened earlier asks for page files that no longer exist: reload once to get the new ones.
        if (!sessionStorage.getItem(RELOAD_KEY)) {
          sessionStorage.setItem(RELOAD_KEY, '1');
          window.location.reload();
          return new Promise<never>(() => undefined);
        }
        throw err;
      },
    ),
  );
}
/** Download every page in the background once the browser is idle, so later clicks open at once. */
export function prefetchPages() {
  const run = () => pageLoaders.forEach((load) => void load().catch(() => undefined));
  if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 2000);
}

const DayBookPage = page(() => import('@/features/accounts/DayBookPage'), 'DayBookPage');
const CallingPage = page(() => import('@/features/calling/CallingPage'), 'CallingPage');
const L4TransfersPage = page(() => import('@/features/l4/L4TransfersPage'), 'L4TransfersPage');
const ReportsPage = page(() => import('@/features/reports/ReportsPage'), 'ReportsPage');
const BranchInsightsPage = page(() => import('@/features/manager/BranchInsightsPage'), 'BranchInsightsPage');
const RwrPage = page(() => import('@/features/manager/RwrPage'), 'RwrPage');
const ManagerPermissionsPage = page(() => import('@/features/manager/ManagerPermissionsPage'), 'ManagerPermissionsPage');
const PartCategoriesPage = page(() => import('@/features/catalog/PartCategoriesPage'), 'PartCategoriesPage');
const EngineerReportPage = page(() => import('@/features/reports/EngineerReportPage'), 'EngineerReportPage');
const EntriesPage = page(() => import('@/features/entries/EntriesPage'), 'EntriesPage');
const InvoicePage = page(() => import('@/features/billing/InvoicePage'), 'InvoicePage');
const DashboardPage = page(() => import('@/features/dashboard/DashboardPage'), 'DashboardPage');
const JobDetailPage = page(() => import('@/features/jobs/JobDetailPage'), 'JobDetailPage');
const JobSheetPrintPage = page(() => import('@/features/jobs/JobSheetPrintPage'), 'JobSheetPrintPage');
const JobsPage = page(() => import('@/features/jobs/JobsPage'), 'JobsPage');
const NewJobPage = page(() => import('@/features/jobs/NewJobPage'), 'NewJobPage');
const BrandsPage = page(() => import('@/features/catalog/BrandsPage'), 'BrandsPage');
const FaultCategoriesPage = page(() => import('@/features/catalog/FaultCategoriesPage'), 'FaultCategoriesPage');
const FaultsPage = page(() => import('@/features/catalog/FaultsPage'), 'FaultsPage');
const ModelsPage = page(() => import('@/features/catalog/ModelsPage'), 'ModelsPage');
const PartRequestsPage = page(() => import('@/features/inventory/PartRequestsPage'), 'PartRequestsPage');
const StockLedgerPage = page(() => import('@/features/inventory/StockLedgerPage'), 'StockLedgerPage');
const StockPage = page(() => import('@/features/inventory/StockPage'), 'StockPage');
const StockTransfersPage = page(() => import('@/features/inventory/StockTransfersPage'), 'StockTransfersPage');
const ShopSettingsPage = page(() => import('@/features/settings/ShopSettingsPage'), 'ShopSettingsPage');
const DiagnosisFindingsPage = page(() => import('@/features/settings/DiagnosisFindingsPage'), 'DiagnosisFindingsPage');
const JobListColumnsPage = page(() => import('@/features/settings/JobListColumnsPage'), 'JobListColumnsPage');
const BranchesPage = page(() => import('@/features/masters/BranchesPage'), 'BranchesPage');
const CitiesPage = page(() => import('@/features/masters/CitiesPage'), 'CitiesPage');
const ServiceMastersPage = page(() => import('@/features/masters/ServiceMastersPage'), 'ServiceMastersPage');
const StatesPage = page(() => import('@/features/masters/StatesPage'), 'StatesPage');
const StaffPage = page(() => import('@/features/staff/StaffPage'), 'StaffPage');
const MyRemindersPage = page(() => import('@/features/reminders/MyRemindersPage'), 'MyRemindersPage');
const PurchaseOrdersPage = page(() => import('@/features/purchase/PurchaseOrdersPage'), 'PurchaseOrdersPage');
const PurchaseBillsPage = page(() => import('@/features/purchase/PurchaseBillsPage'), 'PurchaseBillsPage');
const SupplyReportPage = page(() => import('@/features/purchase/SupplyReportPage'), 'SupplyReportPage');
const AreaStatsPage = page(() => import('@/features/reports/AreaStatsPage'), 'AreaStatsPage');
const InventoryReportsPage = page(() => import('@/features/reports/InventoryReportsPage'), 'InventoryReportsPage');
const SalesDashboardPage = page(() => import('@/features/sales/SalesDashboardPage'), 'SalesDashboardPage');
const SalesGstinGate = page(() => import('@/features/sales/SalesGstinGate'), 'SalesGstinGate');
const SalesBillingPage = page(() => import('@/features/sales/SalesBillingPage'), 'SalesBillingPage');
const SalesInvoicesPage = page(() => import('@/features/sales/SalesInvoicesPage'), 'SalesInvoicesPage');
const SalesInvoicePage = page(() => import('@/features/sales/SalesInvoicePage'), 'SalesInvoicePage');
const SalesReturnsPage = page(() => import('@/features/sales/SalesReturnsPage'), 'SalesReturnsPage');
const SalesCashPage = page(() => import('@/features/sales/SalesCashPage'), 'SalesCashPage');
const SalesStockPage = page(() => import('@/features/sales/SalesStockPage'), 'SalesStockPage');
const SalesPurchasesPage = page(() => import('@/features/sales/SalesPurchasesPage'), 'SalesPurchasesPage');
const SalesSuppliersPage = page(() => import('@/features/sales/SalesSuppliersPage'), 'SalesSuppliersPage');
const SalesTransfersPage = page(() => import('@/features/sales/SalesTransfersPage'), 'SalesTransfersPage');
const SalesLedgerPage = page(() => import('@/features/sales/SalesLedgerPage'), 'SalesLedgerPage');
const SalesReportsPage = page(() => import('@/features/sales/SalesReportsPage'), 'SalesReportsPage');
const SalesSettingsPage = page(() => import('@/features/sales/SalesSettingsPage'), 'SalesSettingsPage');
const SalesBranchesPage = page(() => import('@/features/sales/SalesBranchesPage'), 'SalesBranchesPage');
const SalesAccessPage = page(() => import('@/features/sales/SalesAccessPage'), 'SalesAccessPage');
const SalesMastersPage = page(() => import('@/features/sales/SalesMastersPage'), 'SalesMastersPage');
const SalesHistoryPage = page(() => import('@/features/sales/SalesHistoryPage'), 'SalesHistoryPage');
const PartsCatalogPage = page(() => import('@/features/catalog/PartsCatalogPage'), 'PartsCatalogPage');


const SERVICE_ROLES = ROLE_VALUES.filter((r) => r !== ROLES.SALES_OPERATOR);

/** A Sales Operator starts in the Sales department; everyone else on the Service dashboard. */
function HomePage() {
  const { user } = useAuth();
  return user?.role === ROLES.SALES_OPERATOR ? <Navigate to="/sales" replace /> : <DashboardPage />;
}

/** A Sales page with the permission (one of several) it needs; no path = the first page. */
const salesPage = (path: string | undefined, element: ReactNode, ...need: SalesPermission[]): RouteObject => ({
  element: <SalesCan need={need} />,
  children: [path ? { path, element } : { index: true, element }],
});

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <HomePage /> },
          // Sales & Trading department
          {
            path: 'sales',
            element: <RequireAuth roles={[...SALES_ROLES]} />,
            children: [{ element: <SalesGstinGate />, children: [
              salesPage(undefined, <SalesDashboardPage />, 'dashboard'),
              salesPage('billing', <SalesBillingPage />, 'billing'),
              salesPage('invoices', <SalesInvoicesPage />, 'invoices'),
              salesPage('invoices/:id', <SalesInvoicePage />, 'invoices', 'billing', 'returns', 'cash'),
              salesPage('returns', <SalesReturnsPage />, 'returns'),
              salesPage('cash', <SalesCashPage />, 'cash'),
              salesPage('stock', <SalesStockPage />, 'stock'),
              salesPage('purchases', <SalesPurchasesPage />, 'purchases'),
              salesPage('suppliers', <SalesSuppliersPage />, 'suppliers'),
              salesPage('transfers', <SalesTransfersPage />, 'transfers'),
              salesPage('ledger', <SalesLedgerPage />, 'ledger'),
              salesPage('reports', <SalesReportsPage />, 'reports'),
              salesPage('settings', <SalesSettingsPage />, 'settings'),
              salesPage('history', <SalesHistoryPage />, 'history'),
              salesPage('masters', <SalesMastersPage />, 'masters'),
              { element: <SalesCan superAdmin />, children: [{ path: 'access', element: <SalesAccessPage /> }, { path: 'branches', element: <SalesBranchesPage /> }] },
            ] }],
          },
          { element: <RequireAuth roles={SERVICE_ROLES} />, children: [{ path: 'reminders', element: <MyRemindersPage /> }] },
          {
            path: 'jobs',
            element: <RequireAuth roles={[ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.ENGINEER, ROLES.STOREKEEPER, ROLES.ACCOUNTS]} />,
            children: [
              { index: true, element: <JobsPage /> },
              { path: ':id', element: <JobDetailPage /> },
              // Job sheet print / PDF: every role that can open the job.
              { path: ':id/print', element: <JobSheetPrintPage /> },
              {
                element: <RequireAuth roles={[ROLES.BRANCH_MANAGER, ROLES.CCO]} />,
                children: [{ path: ':id/invoice', element: <InvoicePage /> }],
              },
              {
                element: <RequireAuth roles={[ROLES.CCO]} />,
                children: [{ path: 'new', element: <NewJobPage /> }],
              },
            ],
          },
          {
            element: <RequireAuth roles={[ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER]} />,
            children: [{ path: 'staff', element: <StaffPage /> }],
          },
          {
            path: 'masters',
            element: <RequireAuth roles={[ROLES.SUPER_ADMIN]} />,
            children: [
              { path: 'service', element: <ServiceMastersPage /> },
              { path: 'states', element: <StatesPage /> },
              { path: 'cities', element: <CitiesPage /> },
              { path: 'branches', element: <BranchesPage /> },
            ],
          },
          {
            path: 'catalog',
            element: <RequireAuth roles={[ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER]} />,
            children: [
              { path: 'brands', element: <BrandsPage /> },
              { path: 'models', element: <ModelsPage /> },
              { path: 'fault-categories', element: <FaultCategoriesPage /> },
              { path: 'faults', element: <FaultsPage /> },
            ],
          },
          // Spare Parts was merged into the Parts Catalogue.
          { path: 'catalog/parts', element: <Navigate to="/parts-catalogue" replace /> },
          // Brand → Model → Parts (name, code, stock, price): every role looks up; store staff keep it.
          { element: <RequireAuth roles={SERVICE_ROLES} />, children: [{ path: 'parts-catalogue', element: <PartsCatalogPage /> }] },
          { path: 'inventory/lookup', element: <Navigate to="/parts-catalogue" replace /> },
          {
            element: <RequireAuth roles={[ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.ACCOUNTS]} />,
            children: [
              { path: 'calling', element: <CallingPage /> },
              { path: 'l4', element: <L4TransfersPage /> },
              { path: 'accounts/day-book', element: <DayBookPage /> },
            ],
          },
          {
            element: <RequireAuth roles={[ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.ACCOUNTS]} />,
            children: [
              { path: 'reports', element: <ReportsPage /> },
              { path: 'engineer-report', element: <EngineerReportPage /> },
            ],
          },
          {
            element: <RequireAuth roles={[ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO]} />,
            children: [{ path: 'entries', element: <EntriesPage /> }, { path: 'area-stats', element: <AreaStatsPage /> }],
          },
          {
            element: <RequireAuth roles={[ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER]} />,
            children: [
              { path: 'branch-insights', element: <BranchInsightsPage /> },
              { path: 'rwr', element: <RwrPage /> },
            ],
          },
          {
            element: <RequireAuth roles={[ROLES.SUPER_ADMIN]} />,
            children: [
              { path: 'settings/shop', element: <ShopSettingsPage /> },
              { path: 'settings/diagnosis-findings', element: <DiagnosisFindingsPage /> },
              { path: 'settings/job-list-columns', element: <JobListColumnsPage /> },
              { path: 'settings/manager-permissions', element: <ManagerPermissionsPage /> },
            ],
          },
          {
            element: <RequireAuth roles={[ROLES.BRANCH_MANAGER]} />,
            children: [{ path: 'settings/job-defaults', element: <ShopSettingsPage branchDefaultsOnly /> }],
          },
          {
            element: <RequireAuth roles={[ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER]} />,
            children: [{ path: 'central/purchase-bills', element: <PurchaseBillsPage /> }],
          },
          {
            element: <RequireAuth roles={[ROLES.STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER]} />,
            children: [
              { path: 'store/purchase-orders', element: <PurchaseOrdersPage /> },
              { path: 'central/supplies', element: <SupplyReportPage /> },
              { path: 'store/stock', element: <StockPage /> },
              { path: 'store/ledger', element: <StockLedgerPage /> },
              { path: 'store/transfers', element: <StockTransfersPage /> },
              { path: 'store/reports', element: <InventoryReportsPage /> },
              { path: 'store/categories', element: <PartCategoriesPage /> },
            ],
          },
          {
            path: 'store',
            element: <RequireAuth roles={[ROLES.STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN]} />,
            children: [{ path: 'requests', element: <PartRequestsPage /> }],
          },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
]);
