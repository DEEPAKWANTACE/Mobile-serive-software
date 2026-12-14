import { z } from 'zod';
import { ROLES, type Role } from '../roles.js';
import { businessDate } from './accounts.js';
import { queryList } from './common.js';
import { PAYMENT_MODES, type PaymentMode } from './jobs.js';

export const REPORT_ROLES: readonly Role[] = [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.ACCOUNTS];

export const reportQuerySchema = z.object({
  from: businessDate,
  to: businessDate,
  stateId: z.uuid().optional(),
  cityId: z.uuid().optional(),
  branchId: z.uuid().optional(),
});
export type ReportQuery = z.output<typeof reportQuerySchema>;

/** Roles that can see City-wise and Gaon-wise stats. */
export const AREA_STAT_ROLES: readonly Role[] = [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO];
export const areaStatsQuerySchema = reportQuerySchema.extend({ level: z.enum(['city', 'village']).default('city') });
export type AreaStatsQuery = z.output<typeof areaStatsQuerySchema>;

/** Job sheets received in the period, per customer city or gaon. */
export type AreaStatRow = {
  state: string | null;
  district: string | null;
  city: string | null;
  /** Null in the city-wise view, or when no gaon was entered. */
  village: string | null;
  total: number;
  mobile: number;
  accessory: number;
  walkIn: number;
  retailer: number;
  open: number;
  delivered: number;
  rwr: number;
  cancelled: number;
  /** Sum of invoices of these jobs; null for the CCO. */
  revenue: number | null;
};

type Counts = {
  /** Jobs received in the period. */
  received: number;
  /** Jobs delivered in the period (repaired + RWR). */
  delivered: number;
  repairedDelivered: number;
  rwrDelivered: number;
  /** Open right now (not delivered), regardless of period. */
  pendingNow: number;
  /** Open right now and older than the 15-day limit. */
  overdueNow: number;
  /** % of delivered jobs delivered on the same business day they were received. */
  sameDayPct: number | null;
  /** Average days from received to delivered, for jobs delivered in the period. */
  avgTatDays: number | null;
  /** Sum of invoices raised in the period. */
  revenue: number;
  sentToL4: number;
};

export type ReportBranchRow = Counts & { branch: { id: string; code: string; name: string; city: string; state: string } };

export type ReportEngineerRow = {
  engineer: { id: string; name: string; branchCode: string; isActive: boolean };
  /** Current status counts (now). */
  pending: number; // with engineer, not yet repaired (assigned / awaiting approval / in repair)
  done: number; // REPAIRED
  testing: number;
  spareNotAvailable: number;
  /** Period counts. */
  returnedOk: number; // became Ready in the period
  rwr: number; // returned without repair in the period
  transfersOut: number; // accepted transfers to someone else in the period
  /** Average hours from assignment to Ready, for jobs that became Ready in the period. */
  avgRepairHours: number | null;
};

export type ReportCcoRow = {
  user: { id: string; name: string; role: Role; branchCode: string };
  received: number; // job sheets created in the period
  deliveredOfReceived: number; // of those, already delivered
  approvalsConfirmed: number; // customer answers recorded in the period
  deliveriesDone: number; // phones handed over in the period
  revenue: number; // invoices raised in the period on jobs they took in
  advanceCollected: number; // advances taken in the period on jobs they took in
};

export type ReportDto = {
  from: string;
  to: string;
  summary: Counts;
  branches: ReportBranchRow[];
  engineers: ReportEngineerRow[];
  ccos: ReportCcoRow[];
};

// ─── Engineer report (record level) ─────────────────────────────────────────

export const engineerReportQuerySchema = z.object({
  jobNumber: z.string().trim().max(40).optional(),
  from: businessDate.optional(),
  to: businessDate.optional(),
  engineerId: queryList(z.uuid()),
  status: queryList(z.string().max(40)),
  branchId: queryList(z.uuid()),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
});
export type EngineerReportQuery = z.output<typeof engineerReportQuerySchema>;

export type EngineerReportRowDto = {
  job: { id: string; jobNumber: string; createdAt: string; status: string; branchCode: string };
  customer: string;
  product: string;
  problem: string;
  engineer: string | null;
  assignedAt: string | null;
  lastStatusAt: string | null;
  repairedAt: string | null;
  testingAt: string | null;
  totalAmount: number;
  paidAmount: number;
  balance: number;
  paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID' | 'NO_CHARGE' | 'REFUND_DUE';
  transferHistory: string;
  remarks: string | null;
};

// ─── Dashboard summary (old "All / Datewise / Total In / Out / Balance / 15 days / Pending") ───

export const dashboardSummaryQuerySchema = z.object({
  from: businessDate.optional(),
  to: businessDate.optional(),
  branchId: z.uuid().optional(),
  /** Applies only to money actually received; quote/balance cards do not have a payment mode. */
  paymentMode: z.enum(PAYMENT_MODES).optional(),
});
export type DashboardSummaryQuery = z.output<typeof dashboardSummaryQuerySchema>;

export type DashboardSummaryDto = {
  totalJobs: number;
  totalIn: number; // received in the period
  totalOut: number; // delivered in the period
  pending: number; // open now
  underRepair: number; // with an engineer now
  over15Days: number;
  /** Positive balance still due on every repaired phone waiting for delivery now (any job date). */
  readyToCollectAmount: number;
  readyToCollectCount: number;
  /** Engineer quote total waiting for the customer's answer now (any job date). */
  pendingApprovalAmount: number;
  pendingApprovalCount: number;
  /** Approved amount on every customer-approved job still pending repair now (any job date). */
  approvedUnderRepairAmount: number;
  approvedUnderRepairCount: number;
  /** Net payments received in the period for jobs that are now completed or delivered. */
  completedReceivedAmount: number;
  completedReceivedCount: number;
  completedReceivedByMode: Record<PaymentMode, number>;
  paymentMode: PaymentMode | null;
  /** Payment summary for the period (the same records as the day book). Online = UPI + card. */
  collection: { total: number; cash: number; online: number; deliveredCount: number };
  expenses: { total: number; cash: number; online: number; count: number };
  net: { total: number; cash: number; online: number };
  /** The business dates the period-based figures cover (null = all time). */
  period: { from: string | null; to: string | null };
  engineerPending:{ engineerId: string; engineer: string; phone: string | null; pending: number }[];
};

// ─── Inventory, Consumption & Financial Reports (Storekeeper / Central / Manager) ───

export const STORE_REPORT_ROLES: readonly Role[] = [
  ROLES.SUPER_ADMIN,
  ROLES.CENTRAL_STOREKEEPER,
  ROLES.BRANCH_MANAGER,
  ROLES.STOREKEEPER,
];

export const FINANCIAL_INVENTORY_REPORT_ROLES: readonly Role[] = [
  ROLES.SUPER_ADMIN,
  ROLES.CENTRAL_STOREKEEPER,
  ROLES.BRANCH_MANAGER,
];

/** Separates the entries of the report's `links` filter (category names may contain commas). */
export const LINK_LIST_SEP = '\u001e';

export const inventoryReportQuerySchema = z.object({
  from: businessDate.optional(),
  to: businessDate.optional(),
  branchId: z.uuid().optional(),
  /** Parts of any of these brands, or fitting any of these models (comma-separated). */
  brandId: queryList(z.uuid()),
  deviceModelId: queryList(z.uuid()),
  partId: z.uuid().optional(),
  color: z.string().trim().max(50).optional(),
  /** Categories / subcategories as `linkKey`s joined by LINK_LIST_SEP; a category alone takes in all its subcategories. */
  links: z
    .string()
    .max(20_000)
    .transform((v) => v.split(LINK_LIST_SEP).filter(Boolean))
    .optional(),
  nonMovingDays: z.coerce.number().int().min(7).max(365).default(30),
});
export type InventoryReportQuery = z.output<typeof inventoryReportQuerySchema>;

export type InventoryReportRowDto = {
  partId: string;
  code: string;
  name: string;
  brand: string | null;
  model: string | null;
  category: string | null;
  subcategory: string | null;
  color: string | null;
  branchId: string;
  branchCode: string;
  branchName: string;
  availableQty: number;
  receivedInPeriod: number;
  dispatchedInPeriod: number;
  reorderLevel: number;
  isLow: boolean;
  isOut: boolean;
  purchaseRate: number;
  branchSaleRate: number;
  customerRate: number;
  stockValueAtCost: number;
  stockValueAtCustomer: number;
};

export type InventoryReportDto = {
  summary: {
    totalItems: number;
    totalUnits: number;
    totalReceived: number;
    totalDispatched: number;
    totalValueCost: number;
    totalValueCustomer: number;
    lowStockCount: number;
    outOfStockCount: number;
  };
  rows: InventoryReportRowDto[];
};

export type ConsumptionReportRowDto = {
  partId: string;
  code: string;
  name: string;
  brand: string | null;
  model: string | null;
  color: string | null;
  branchId: string;
  branchCode: string;
  branchName: string;
  openingStock: number;
  stockReceived: number;
  totalAvailable: number;
  quantityConsumed: number;
  closingStock: number;
  pendingRequirements: number;
  estimatedNextMonthNeed: number;
  lastConsumedAt: string | null;
  daysSinceLastUse: number | null;
  movementClass: 'MOVING' | 'SLOW' | 'NON_MOVING';
};

export type RedistributionSuggestionDto = {
  partId: string;
  code: string;
  name: string;
  color: string | null;
  excessBranch: { id: string; code: string; name: string; availableQty: number; recentConsumed: number };
  demandBranch: { id: string; code: string; name: string; availableQty: number; recentConsumed: number; pendingNeed: number };
  suggestedQty: number;
};

export type ConsumptionReportDto = {
  from: string;
  to: string;
  summary: {
    totalOpening: number;
    totalReceived: number;
    totalConsumed: number;
    totalClosing: number;
    totalPending: number;
    movingCount: number;
    slowCount: number;
    nonMovingCount: number;
  };
  rows: ConsumptionReportRowDto[];
  redistribution: RedistributionSuggestionDto[];
};

export type FinancialInventoryBranchRowDto = {
  branchId: string;
  branchCode: string;
  branchName: string;
  totalPurchaseValue: number;
  totalStockSuppliedValue: number;
  totalConsumedCost: number;
  totalCustomerSellingValue: number;
  currentInventoryValueCost: number;
  currentInventoryValueBranchRate: number;
  inventoryProfit: number;
  inventoryLoss: number;
  closingStockValue: number;
};

export type FinancialInventoryReportDto = {
  from: string;
  to: string;
  summary: Omit<FinancialInventoryBranchRowDto, 'branchId' | 'branchCode' | 'branchName'>;
  branches: FinancialInventoryBranchRowDto[];
};
