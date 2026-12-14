import { z } from 'zod';
import { ROLES, type Role } from '../roles.js';
import { businessDate } from './accounts.js';
import { queryList } from './common.js';
import { stockLogQuerySchema } from './inventory.js';
import { JOB_STATUSES } from './jobs.js';

/** Branch Manager insight reports (read-only; Super Admin can look at any branch). */
export const MANAGER_ROLES: readonly Role[] = [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER];

const base = { branchId: z.uuid().optional() };

export const pendingJobsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(15),
  /** One status or several (comma-separated); none = every open status. */
  status: queryList(z.enum(JOB_STATUSES)),
  from: businessDate.optional(),
  to: businessDate.optional(),
  ...base,
});
export type PendingJobsQuery = z.output<typeof pendingJobsQuerySchema>;

export const managerRangeQuerySchema = z.object({ from: businessDate, to: businessDate, ...base });
export type ManagerRangeQuery = z.output<typeof managerRangeQuerySchema>;

export type PendingJobRowDto = {
  id: string;
  jobNumber: string;
  customer: string;
  model: string;
  imei: string | null;
  loginDate: string;
  status: string;
  pendingDays: number;
  engineer: string | null;
  branchCode: string;
};

export type DiagnosisPendingRowDto = {
  id: string;
  jobNumber: string;
  loginDate: string;
  engineer: string | null;
  customer: string;
  model: string;
  status: string;
  /** SAME_DAY = logged today, not yet diagnosed; CARRIED_OVER = an earlier day's job still undiagnosed. */
  kind: 'SAME_DAY' | 'CARRIED_OVER';
  /** Latest Branch Manager remark on why it is not diagnosed. */
  remark: string | null;
  daysOpen: number;
  /** Why it is not diagnosed, as far as the system can tell. */
  reason: string;
  branchCode: string;
};

export type PoRowDto = {
  partId: string;
  partCode: string;
  product: string;
  category: string | null;
  subcategory: string | null;
  brand: string | null;
  model: string | null;
  color: string | null;
  quantity: number;
  unitCost: number;
  amount: number;
  /** What was typed on the job before a catalogue part was chosen for this line. */
  typed?: string;
};

export type ProfitLossRowDto = { key: string; label: string; quantity: number; purchase: number; selling: number; profit: number };

export type ProfitLossDto = {
  partsConsumed: number;
  purchaseValue: number;
  sellingValue: number;
  grossProfit: number;
  expenses: number;
  discounts: number;
  refunds: number;
  netProfit: number;
  byBrand: ProfitLossRowDto[];
  byCategory: ProfitLossRowDto[];
  byModel: ProfitLossRowDto[];
  byPartCode: ProfitLossRowDto[];
  byEngineer: ProfitLossRowDto[];
};

// ─── Alerts ─────────────────────────────────────────────────────────────────

export type AlertPriority = 'HIGH' | 'MEDIUM' | 'LOW';
export type ManagerAlertDto = { key: string; label: string; count: number; priority: AlertPriority; link: string };

// ─── Overview (dashboard) ───────────────────────────────────────────────────

export type ManagerOverviewDto = {
  from: string;
  to: string;
  jobsReceived: number;
  jobsCompleted: number;
  jobsPending: number;
  collection: { cash: number; online: number; total: number };
  expenses: number;
  pendingPayments: number;
  pendingApprovals: number;
  stock: { items: number; units: number; value: number; lowCount: number };
  engineers: { name: string; assigned: number; completed: number; open: number }[];
  ccos: { name: string; jobSheets: number; calls: number }[];
};

// ─── Calling / happy calling ────────────────────────────────────────────────

export type CallingReportRowDto = {
  id: string;
  jobId: string;
  jobNumber: string;
  customer: string;
  phone: string;
  at: string;
  cco: string;
  purpose: string;
  outcome: string;
  /** true when the customer actually picked up. */
  connected: boolean;
  discussion: string | null;
  feedback: string | null;
  satisfaction: number | null;
  nextFollowUpAt: string | null;
  source: string;
};

export type CallingPendingRowDto = { jobId: string; jobNumber: string; customer: string; phone: string; status: string; daysWaiting: number; branchCode: string };

export type CallingReportDto = {
  summary: { assigned: number; attempted: number; connected: number; notConnected: number; avgSatisfaction: number | null; followUpDue: number; pending: number };
  rows: CallingReportRowDto[];
  pending: CallingPendingRowDto[];
};

// ─── Purchase orders ────────────────────────────────────────────────────────

export const poCreateSchema = z.object({ from: businessDate, to: businessDate, branchId: z.uuid().optional(), note: z.string().trim().max(300).optional() });
export type PoCreateData = z.output<typeof poCreateSchema>;
export const poListQuerySchema = z.object({ branchId: z.uuid().optional() });
export type PoLineDto = PoRowDto;
export type PoRemarkDto = {
  id: string;
  remark: string;
  status: PoStatus | null;
  createdBy: string;
  createdAt: string;
};

export type PoStatusHistoryDto = {
  id: string;
  fromStatus: PoStatus | null;
  toStatus: PoStatus;
  note: string | null;
  changedBy: string;
  changedAt: string;
};

export type PurchaseOrderDto = {
  id: string;
  poNumber: string;
  branchCode: string;
  from: string;
  to: string;
  status: PoStatus;
  source: 'CONSUMPTION' | 'MANUAL' | 'AUTO_JOB';
  /** Linked repair job when auto-generated from Spare Not Available. */
  job: { id: string; jobNumber: string; device: string } | null;
  /** Where the order stands, including supply progress. */
  stage: PoStage;
  branchId: string;
  branchName: string;
  /** Central Store's reason for rejecting, unavailable, or closing short. */
  centralNote: string | null;
  /** Per ordered part: dispatched (not cancelled), counted in by the branch, and still to be sent. */
  progress: PoProgressDto[];
  supplies: SupplyDto[];
  remarks: PoRemarkDto[];
  statusHistory: PoStatusHistoryDto[];
  note: string | null;
  createdBy: string;
  createdAt: string;
  forwardedAt: string | null;
  lines: PoRowDto[];
  totalQuantity: number;
  totalAmount: number;
};

export const PO_STATUSES = [
  'DRAFT',
  'FORWARDED',
  'ACCEPTED',
  'DISPATCHED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'UNAVAILABLE',
  'REJECTED',
  'CLOSED',
] as const;
export type PoStatus = (typeof PO_STATUSES)[number];
export const PO_STATUS_LABELS: Record<PoStatus, string> = {
  DRAFT: 'Draft',
  FORWARDED: 'Pending',
  ACCEPTED: 'Processing',
  DISPATCHED: 'Dispatched',
  PARTIALLY_RECEIVED: 'Partially Received',
  RECEIVED: 'Received',
  UNAVAILABLE: 'Unavailable',
  REJECTED: 'Rejected',
  CLOSED: 'Closed',
};
export const PO_STAGE_LABELS = {
  DRAFT: 'Draft',
  SENT: 'Pending',
  ACCEPTED: 'Processing',
  PART_SUPPLIED: 'Partially Dispatched',
  IN_TRANSIT: 'Dispatched',
  PARTIALLY_RECEIVED: 'Partially Received',
  COMPLETED: 'Received',
  UNAVAILABLE: 'Unavailable',
  REJECTED: 'Rejected',
  CLOSED: 'Closed short',
} as const;
export type PoStage = keyof typeof PO_STAGE_LABELS;
/**
 * Tabs of the Purchase Orders page: `new` waits for the Central Store's answer, `supply` still has parts to send,
 * `transit` has parts on the way, `open` is everything sent and not finished.
 */
export const PO_VIEWS = ['open', 'new', 'supply', 'transit', 'unavailable', 'draft', 'done', 'all'] as const;
export type PoView = (typeof PO_VIEWS)[number];
export const poPageQuerySchema = stockLogQuerySchema.extend({ view: z.enum(PO_VIEWS).default('open') });
export type PoPageQuery = z.output<typeof poPageQuerySchema>;
export type PoPageDto = { items: PurchaseOrderDto[]; total: number; page: number; pageSize: number; counts: Record<PoView, number> };
/** Code of an order line typed as free text on a job: it has no catalogue part, so nothing can be dispatched for it. */
export const PO_TYPED_CODE = 'REQ';
/** Puts a catalogue part in place of a typed line (`linePartId` is the line's current partId). */
export const poChoosePartSchema = z.object({ linePartId: z.uuid(), partId: z.uuid('Choose a part') });
export type PoChoosePartData = z.output<typeof poChoosePartSchema>;

export type PoProgressDto = { partId: string; ordered: number; supplied: number; received: number; pending: number };

export const poRemarkSchema = z.object({
  remark: z.string().trim().min(2, 'Enter a remark').max(500),
  markUnavailable: z.boolean().optional(),
});
export type PoRemarkData = z.output<typeof poRemarkSchema>;

export type SupplyLineDto = {
  transferId: string;
  partId: string;
  partCode: string;
  product: string;
  color: string | null;
  quantity: number;
  rate: number;
  amount: number;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'SENT' | 'PARTIALLY_RECEIVED' | 'RECEIVED' | 'CANCELLED';
  receivedQuantity: number | null;
  discrepancyNote: string | null;
};
export type SupplyDto = {
  id: string;
  challanNumber: string;
  poNumber: string | null;
  branch: { id: string; code: string; name: string };
  note: string | null;
  createdBy: string;
  createdAt: string;
  lines: SupplyLineDto[];
  /** Cancelled lines are not counted. */
  totalQuantity: number;
  totalAmount: number;
};

const orderQuantity = z.coerce.number('Enter quantity').int('Whole number').min(1, 'At least 1').max(100_000);

/** A branch orders parts it picks itself (e.g. low stock), as a draft or straight to the Central Store. */
export const manualPoSchema = z.object({
  branchId: z.uuid().optional(),
  note: z.string().trim().max(300).optional(),
  send: z.boolean().default(false),
  lines: z
    .array(z.object({ partId: z.uuid(), quantity: orderQuantity }))
    .min(1, 'Add at least one part')
    .max(200)
    .refine((l) => new Set(l.map((x) => x.partId)).size === l.length, 'A part is listed twice'),
});
export type ManualPoData = z.output<typeof manualPoSchema>;

export const poPartSearchQuerySchema = z.object({ branchId: z.uuid().optional(), search: z.string().trim().min(1).max(60) });
/** A part a branch can order, with the branch's own stock and what the warehouse (Central Store) holds. */
export type PoPartSearchRowDto = { partId: string; code: string; name: string; color: string | null; brand: string | null; model: string | null; branchQty: number; warehouseQty: number; rate: number };

export const poDecisionSchema = z.object({ reason: z.string().trim().min(3, 'Enter the reason').max(300) });

const supplyLines = z
  .array(z.object({ partId: z.uuid(), quantity: orderQuantity, rate: z.coerce.number('Enter rate').min(0).max(10_000_000).multipleOf(0.01, 'Max 2 decimal places') }))
  .min(1, 'Add at least one part')
  .max(200)
  .refine((l) => new Set(l.map((x) => x.partId)).size === l.length, 'A part is listed twice');

/** Central Store dispatch: against a purchase order, or direct to a branch. */
export const supplyCreateSchema = z.object({
  purchaseOrderId: z.uuid().optional(),
  toBranchId: z.uuid().optional(),
  note: z.string().trim().max(300).optional(),
  lines: supplyLines,
});
export type SupplyCreateData = z.output<typeof supplyCreateSchema>;

/** Tabs of the supplies page: `transit` still has parts on the way, `short` arrived with pieces missing. */
export const SUPPLY_VIEWS = ['all', 'transit', 'short', 'done'] as const;
export type SupplyView = (typeof SUPPLY_VIEWS)[number];
export const supplyPageQuerySchema = stockLogQuerySchema.extend({ view: z.enum(SUPPLY_VIEWS).default('all') });
export type SupplyPageQuery = z.output<typeof supplyPageQuerySchema>;

/** Where a challan stands, from its lines. `PART` = some lines counted in, others still on the way. */
export type SupplyState = 'TRANSIT' | 'PART' | 'SHORT' | 'DONE' | 'CANCELLED';
export function supplyState({ lines }: Pick<SupplyDto, 'lines'>): SupplyState {
  const live = lines.filter((l) => l.status !== 'CANCELLED');
  if (!live.length) return 'CANCELLED';
  if (live.some((l) => l.status === 'SENT')) return live.every((l) => l.status === 'SENT') ? 'TRANSIT' : 'PART';
  return live.some((l) => l.status === 'PARTIALLY_RECEIVED') ? 'SHORT' : 'DONE';
}
/** Pieces of a line the branch counted in: null while it is on the way or cancelled. */
export const supplyCounted = (l: SupplyLineDto) => (l.status === 'RECEIVED' || l.status === 'PARTIALLY_RECEIVED' ? (l.receivedQuantity ?? l.quantity) : null);

export type SupplyTotals = { challans: number; sent: number; sentValue: number; received: number; receivedValue: number; inTransit: number };
export type SupplyPageDto = {
  items: SupplyDto[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<SupplyView, number>;
  /** Of every listed challan, not just this page. Cancelled lines are not counted. */
  totals: SupplyTotals;
  byBranch: (SupplyTotals & { branch: SupplyDto['branch'] })[];
};

export type CentralOverviewDto = {
  newOrders: number;
  ordersToSupply: number;
  linesInTransit: number;
  recallsInTransit: number;
  totalPurchaseAmount: number;
  outOfStockCount: number;
  branchLowStockAlerts: number;
  totalBranches: number;
  central: { id: string; items: number; units: number; value: number; low: number };
  branches: { id: string; code: string; name: string; items: number; units: number; value: number; low: number; openOrders: number; inTransit: number }[];
  recentPos: { id: string; poNumber: string; branchName: string; partName: string; quantity: number; date: string; stage: PoStage }[];
};

export type BranchStoreDashboardDto = {
  totalAvailableStock: number;
  stockValue: number;
  pendingReceiving: number;
  todayReceived: number;
  lowStockAlert: number;
  outOfStock: number;
  todayConsumption: number;
  pendingSpareParts: number;
  recentReceiving: {
    id: string;
    transferNo: string;
    dispatchDate: string;
    product: string;
    partCode: string;
    quantity: number;
    status: string;
  }[];
  inventoryPreview: {
    partId: string;
    code: string;
    brand: string | null;
    model: string | null;
    partName: string;
    color: string | null;
    availableQty: number;
    status: 'In Stock' | 'Low Stock' | 'Out of Stock';
  }[];
};

export const managerRemarkSchema = z.object({ jobId: z.uuid(), remark: z.string().trim().min(2, 'Enter a remark').max(500) });

export type StockOverviewDto = {
  items: number;
  units: number;
  value: number;
  low: { partId: string; code: string; name: string; color: string | null; quantity: number; reorderLevel: number }[];
};

// ─── Branch Manager permission switches (Super Admin) ───────────────────────

export const MANAGER_PERMISSIONS = [
  { key: 'approve_l4', label: 'Approve / reject L4 transfer requests' },
  { key: 'approve_return_note', label: 'Approve / reject engineer Return Notes' },
  { key: 'approve_expense', label: 'Approve expenses' },
  { key: 'void_expense', label: 'Void expenses' },
  { key: 'manage_po', label: 'Create and forward purchase orders' },
  { key: 'close_day', label: 'Close the day (Day Book)' },
  { key: 'manager_remarks', label: 'Add diagnosis remarks' },
  { key: 'view_pnl', label: 'See Profit & Loss' },
] as const;
export type ManagerPermissionKey = (typeof MANAGER_PERMISSIONS)[number]['key'];
export const MANAGER_PERMISSION_KEYS = MANAGER_PERMISSIONS.map((p) => p.key) as [ManagerPermissionKey, ...ManagerPermissionKey[]];
export const permissionUpdateSchema = z.object({ key: z.enum(MANAGER_PERMISSION_KEYS), allowed: z.boolean() });
export type ManagerPermissionsDto = { key: ManagerPermissionKey; label: string; allowed: boolean }[];

// ─── Return Note (engineer confirms what was really used) ───────────────────

export const returnNoteSubmitSchema = z.object({
  lines: z.array(z.object({ jobPartId: z.uuid(), usedQuantity: z.coerce.number().int('Whole number').min(0) })).min(1),
});
export const returnNoteDecisionSchema = z.object({ remark: z.string().trim().max(300).optional() });
export const returnNoteListQuerySchema = z.object({
  status: z.enum(['SUBMITTED', 'APPROVED', 'REJECTED']).default('SUBMITTED'),
  branchId: z.uuid().optional(),
});
export type ReturnNoteListQuery = z.output<typeof returnNoteListQuerySchema>;
export type ReturnNoteDto = {
  jobId: string;
  jobNumber: string;
  customer: string;
  device: string;
  engineer: string | null;
  branchCode: string;
  status: 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  submittedAt: string | null;
  remark: string | null;
  lines: { jobPartId: string; code: string; name: string; color: string | null; quantity: number; usedQuantity: number | null }[];
};

// ─── Day closing ────────────────────────────────────────────────────────────

export const dayClosingSchema = z.object({
  branchId: z.uuid().optional(),
  date: businessDate.optional(),
  countedCash: z.coerce.number().min(0).max(100_000_000).nullish(),
  note: z.string().trim().max(300).optional(),
});
export const dayClosingQuerySchema = z.object({ branchId: z.uuid().optional(), date: businessDate.optional() });
export type DayClosingDto = { date: string; expectedCash: number; countedCash: number | null; variance: number | null; note: string | null; closedBy: string; closedAt: string };
export type DayClosingStatusDto = { date: string; expectedCash: number; closing: DayClosingDto | null };

// ─── Part categories ────────────────────────────────────────────────────────

export const categoryQuerySchema = z.object({ scope: z.enum(['effective', 'branch', 'global']).default('effective'), branchId: z.uuid().optional() });
export type CategoryQuery = z.output<typeof categoryQuerySchema>;
const catName = z.string().trim().min(2, 'At least 2 characters').max(100);
export const categoryCreateSchema = z.object({ name: catName, parent: catName.optional(), branchId: z.uuid().nullish() });
export const categoryRenameSchema = z.object({ from: catName, to: catName, parent: catName.optional(), branchId: z.uuid().nullish() });
/**
 * Remove a category or subcategory. Parts still listed under it are either moved to `moveTo`,
 * or (no `moveTo`) just lose that category and keep any others.
 */
export const categoryDeleteSchema = z.object({
  name: catName,
  parent: catName.optional(),
  branchId: z.uuid().nullish(),
  moveTo: z.object({ category: catName, subcategory: catName.optional() }).optional(),
});
export const categoryUsageQuerySchema = z.object({ name: catName, parent: catName.optional(), branchId: z.uuid().optional() });
/** A part listed under a category (shown before the category is removed). */
export type CategoryUsageDto = { id: string; code: string; name: string; color: string | null; brand: string | null; model: string | null; otherCategories: string[] };
export type PartCategoryDto = { name: string; count: number; subcategories: { name: string; count: number }[] };
