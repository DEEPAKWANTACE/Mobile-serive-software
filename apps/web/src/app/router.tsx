import { createBrowserRouter, Navigate } from 'react-router';
import { ROLES } from '@msm/shared';
import { AppLayout } from '@/components/layout/AppLayout';
import { LoginPage } from '@/features/auth/LoginPage';
import { DayBookPage } from '@/features/accounts/DayBookPage';
import { CallingPage } from '@/features/calling/CallingPage';
import { L4TransfersPage } from '@/features/l4/L4TransfersPage';
import { ReportsPage } from '@/features/reports/ReportsPage';
import { BranchInsightsPage } from '@/features/manager/BranchInsightsPage';
import { RwrPage } from '@/features/manager/RwrPage';
import { ManagerPermissionsPage } from '@/features/manager/ManagerPermissionsPage';
import { PartCategoriesPage } from '@/features/catalog/PartCategoriesPage';
import { EngineerReportPage } from '@/features/reports/EngineerReportPage';
import { EntriesPage } from '@/features/entries/EntriesPage';
import { InvoicePage } from '@/features/billing/InvoicePage';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { JobDetailPage } from '@/features/jobs/JobDetailPage';
import { JobSheetPrintPage } from '@/features/jobs/JobSheetPrintPage';
import { JobsPage } from '@/features/jobs/JobsPage';
import { NewJobPage } from '@/features/jobs/NewJobPage';
import { BrandsPage } from '@/features/catalog/BrandsPage';
import { FaultCategoriesPage } from '@/features/catalog/FaultCategoriesPage';
import { FaultsPage } from '@/features/catalog/FaultsPage';
import { ModelsPage } from '@/features/catalog/ModelsPage';
import { PartsPage } from '@/features/catalog/PartsPage';
import { PricingPage } from '@/features/catalog/PricingPage';
import { PartRequestsPage } from '@/features/inventory/PartRequestsPage';
import { StockLedgerPage } from '@/features/inventory/StockLedgerPage';
import { StockPage } from '@/features/inventory/StockPage';
import { StockTransfersPage } from '@/features/inventory/StockTransfersPage';
import { ShopSettingsPage } from '@/features/settings/ShopSettingsPage';
import { DiagnosisFindingsPage } from '@/features/settings/DiagnosisFindingsPage';
import { JobListColumnsPage } from '@/features/settings/JobListColumnsPage';
import { RequireAuth } from '@/features/auth/RequireAuth';
import { BranchesPage } from '@/features/masters/BranchesPage';
import { CitiesPage } from '@/features/masters/CitiesPage';
import { StatesPage } from '@/features/masters/StatesPage';
import { StaffPage } from '@/features/staff/StaffPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { MyRemindersPage } from '@/features/reminders/MyRemindersPage';
import { PurchaseOrdersPage } from '@/features/purchase/PurchaseOrdersPage';
import { PurchaseBillsPage } from '@/features/purchase/PurchaseBillsPage';
import { SupplyReportPage } from '@/features/purchase/SupplyReportPage';
import { AreaStatsPage } from '@/features/reports/AreaStatsPage';
import { InventoryReportsPage } from '@/features/reports/InventoryReportsPage';
import { PartsCatalogPage } from '@/features/catalog/PartsCatalogPage';

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: 'reminders', element: <MyRemindersPage /> },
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
              { path: 'pricing', element: <PricingPage /> },
            ],
          },
          {
            element: <RequireAuth roles={[ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CENTRAL_STOREKEEPER, ROLES.STOREKEEPER]} />,
            children: [{ path: 'catalog/parts', element: <PartsPage /> }],
          },
          // Brand → Model → Parts (name, code, stock, price): every role looks up; store staff keep it.
          { path: 'parts-catalogue', element: <PartsCatalogPage /> },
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
