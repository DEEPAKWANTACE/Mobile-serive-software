import { z } from 'zod';
import { ROLES, type Role } from '../roles.js';
import { businessDate } from './accounts.js';
import { priceAmount } from './catalog.js';
import type { JobStatus } from './jobs.js';
import type { PoRowDto, PoStatus } from './manager.js';
import { listQuerySchema, optionalText, queryBoolean, queryList, type Paginated } from './common.js';

/** Roles that run a branch store (receive, adjust, issue parts). */
export const STORE_ROLES: readonly Role[] = [ROLES.STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER];

export const partCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9-]{1,20}$/, 'Code: up to 20 letters/digits, e.g. 105');

// ─── Parts master ───────────────────────────────────────────────────────────

/** One category a part is listed under (with an optional subcategory). */
export type PartCategoryLink = { category: string; subcategory: string | null };
/** Stored form of a link: "Category", or "Category" + U+001F + "Subcategory". */
export const CATEGORY_SEP = '';
export const linkKey = (l: PartCategoryLink) => (l.subcategory ? `${l.category}${CATEGORY_SEP}${l.subcategory}` : l.category);
export const parseLink = (s: string): PartCategoryLink => {
  const [category = '', subcategory] = s.split(CATEGORY_SEP);
  return { category, subcategory: subcategory || null };
};
/** "Combo › Vivo Combo" for display. */
export const linkLabel = (l: PartCategoryLink) => (l.subcategory ? `${l.category} › ${l.subcategory}` : l.category);

/** Separates the entries of a `links` filter (category names may contain commas). */
export const LINK_LIST_SEP = '\u001e';
/** Categories / subcategories as `linkKey`s joined by LINK_LIST_SEP → list. */
export const linkListQuery = z
  .string()
  .max(20_000)
  .transform((v) => v.split(LINK_LIST_SEP).filter(Boolean))
  .optional();

/** A phone a part fits: a brand and model, or a brand alone (any model of it). */
export type PartFitDto = { brand: { id: string; name: string }; model: { id: string; name: string } | null };
const partFitSchema = z.object({ brandId: z.uuid('Pick a brand'), deviceModelId: z.uuid().nullish() });
export type PartFitData = z.output<typeof partFitSchema>;

const categoryLinkSchema = z.object({
  category: z.string().trim().min(1, 'Pick a category').max(100),
  subcategory: optionalText(100).transform((v) => v || null),
});

/** Warranty a spare part comes with, shown next to its name. */
export const PART_WARRANTY_OPTIONS = ['No warranty', '7 days', '15 days', '30 days', '3 months', '6 months', '1 year'] as const;
export type PartWarranty = (typeof PART_WARRANTY_OPTIONS)[number];

const partBaseSchema = z.object({
  branchId: z.uuid().nullish(),
  code: partCode,
  name: z.string().trim().min(2, 'Enter part name').max(150),
  category: optionalText(100),
  subcategory: optionalText(100),
  /** Every category the part is listed under; empty = none. The first one is the main category. */
  categories: z.array(categoryLinkSchema).max(20).optional(),
  color: optionalText(50),
  brandId: z.uuid().nullish(),
  deviceModelId: z.uuid().nullish(),
  /** Every phone the part fits; empty = any phone. The first one is the main brand / model. */
  fits: z.array(partFitSchema).max(50).optional(),
  sellingPrice: priceAmount,
  branchSalePrice: z.preprocess((v) => (v === '' ? null : v), priceAmount.nullable()).optional(),
  costPrice: z.preprocess((v) => (v === '' ? null : v), priceAmount.nullable()).optional(),
  reorderLevel: z.coerce.number().int().min(0).max(100_000).default(1),
  warranty: z.preprocess((v) => (v === '' ? null : v), z.enum(PART_WARRANTY_OPTIONS).nullish()).optional(),
});

/** Code left blank → the server gives the lowest free number (1, 2, 3 …). Colour is optional. */
export const partCreateSchema = partBaseSchema.extend({
  code: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), partCode.optional()),
  /** Pieces already on the shelf when the part is added; they go to the ledger of one branch only. */
  openingStock: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number('Enter a number').int('Whole number').min(0, 'Cannot be negative').max(100_000).optional()).optional(),
  /** Branch that holds the opening stock of a shared part (Super Admin); others use their own branch. */
  openingStockBranchId: z.uuid().nullish(),
});
export const partUpdateSchema = partBaseSchema.partial().extend({
  /** No default here: an edit that leaves it out must keep the part's own alert level. */
  reorderLevel: z.coerce.number().int().min(0).max(100_000).optional(),
  isActive: z.boolean().optional(),
});
export const partListQuerySchema = listQuerySchema.extend({
  branchId: z.uuid().optional(),
  scope: z.enum(['effective', 'branch', 'global']).default('effective'),
  /** One brand / model or several (comma-separated). */
  brandId: queryList(z.uuid()),
  deviceModelId: queryList(z.uuid()),
  /** true: only the shared parts this branch has hidden; otherwise they are left out. */
  hidden: queryBoolean,
});

/** Status tabs of the Parts Catalogue and the Stock page (`need` = at or below the alert level, none left included). */
export const PART_CATALOGUE_VIEWS = ['all', 'in', 'need', 'low', 'out', 'nocat', 'nocost', 'inactive', 'hidden'] as const;
export type PartCatalogueView = (typeof PART_CATALOGUE_VIEWS)[number];
export const PART_CATALOGUE_SORTS = ['name', 'code', 'recent', 'stock', 'stock-desc', 'price', 'price-desc'] as const;
export type PartCatalogueSort = (typeof PART_CATALOGUE_SORTS)[number];
export const partCatalogueQuerySchema = listQuerySchema.omit({ isActive: true }).extend({
  branchId: z.uuid().optional(),
  brandId: queryList(z.uuid()),
  deviceModelId: queryList(z.uuid()),
  links: linkListQuery,
  view: z.enum(PART_CATALOGUE_VIEWS).default('all'),
  sort: z.enum(PART_CATALOGUE_SORTS).default('name'),
  /** Customer rate range. */
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
});
export type PartCatalogueQuery = z.output<typeof partCatalogueQuerySchema>;

export type PartCreateInput = z.input<typeof partCreateSchema>;
export type PartCreateData = z.output<typeof partCreateSchema>;
export type PartUpdateData = z.output<typeof partUpdateSchema>;
export type PartListQuery = z.output<typeof partListQuerySchema>;

export type PartDto = {
  id: string;
  code: string;
  name: string;
  category: string | null;
  subcategory: string | null;
  /** Every category the part is listed under (the first is `category` / `subcategory`). */
  categories: PartCategoryLink[];
  color: string | null;
  branchId: string | null;
  isGlobal: boolean;
  brand: { id: string; name: string } | null;
  model: { id: string; name: string } | null;
  /** Every phone the part fits (the first is `brand` / `model`); empty = any phone. */
  fits: PartFitDto[];
  sellingPrice: number;
  branchSalePrice: number | null;
  costPrice: number | null;
  reorderLevel: number;
  warranty: string | null;
  isActive: boolean;
};

/** Part looked up by code, with stock at the caller's (or requested) branch. */
export type PartLookupDto = PartDto & { stock: number | null };
/** One page of the catalogue, plus how many parts each tab has with the same filters (only the tabs the viewer may open). */
export type PartCatalogueDto = Omit<Paginated<PartLookupDto>, 'items'> & {
  /** Colours of one part follow each other and share `group`; a page never splits them. */
  items: (PartLookupDto & { group: string })[];
  /** Rows once colours are grouped: what `page` and `pageSize` count (`total` counts parts). */
  totalGroups: number;
  counts: Partial<Record<PartCatalogueView, number>>;
};
/** The Stock page's list: the same parts, plus what the branch holds of them. */
export type StockListDto = PartCatalogueDto & {
  /** Pieces held of the listed parts, and their worth at purchase rate. */
  pieces: number;
  value: number;
};

export const partLookupQuerySchema = z.object({ code: partCode, branchId: z.uuid().optional() });

// ─── Stock ──────────────────────────────────────────────────────────────────

export const stockListQuerySchema = listQuerySchema.extend({
  branchId: z.uuid().optional(),
  lowOnly: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type StockListQuery = z.output<typeof stockListQuerySchema>;

export type StockRowDto = {
  part: {
    id: string;
    code: string;
    name: string;
    category: string | null;
    subcategory: string | null;
    color: string | null;
    brand: string | null;
    model: string | null;
    reorderLevel: number;
    sellingPrice: number;
    branchSalePrice: number | null;
    costPrice: number | null;
  };
  quantity: number;
  low: boolean;
};

export const stockReceiptSchema = z.object({
  branchId: z.uuid().nullish(), // required for Super Admin
  partId: z.uuid('Select a part'),
  quantity: z.coerce.number('Enter quantity').int('Whole number').min(1, 'At least 1').max(100_000),
  unitCost: z.preprocess((v) => (v === '' ? null : v), priceAmount.nullable()).optional(),
  reference: optionalText(100),
  note: optionalText(300),
});
export type StockReceiptInput = z.input<typeof stockReceiptSchema>;
export type StockReceiptData = z.output<typeof stockReceiptSchema>;

export const stockAdjustmentSchema = z.object({
  branchId: z.uuid().nullish(),
  partId: z.uuid('Select a part'),
  /** Signed change, e.g. -1 for a damaged part. */
  quantity: z.coerce
    .number('Enter quantity')
    .int('Whole number')
    .min(-100_000)
    .max(100_000)
    .refine((v) => v !== 0, 'Cannot be zero'),
  note: z.string().trim().min(3, 'Enter a reason').max(300),
});
export type StockAdjustmentInput = z.input<typeof stockAdjustmentSchema>;
export type StockAdjustmentData = z.output<typeof stockAdjustmentSchema>;

export const STOCK_MOVEMENT_TYPES = ['RECEIPT', 'ISSUE', 'RETURN', 'ADJUSTMENT', 'TRANSFER_OUT', 'TRANSFER_IN'] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];
export const STOCK_MOVEMENT_LABELS: Record<StockMovementType, string> = {
  RECEIPT: 'Stock in',
  ISSUE: 'Issued to job',
  RETURN: 'Returned from job',
  ADJUSTMENT: 'Adjustment',
  TRANSFER_OUT: 'Sent to branch',
  TRANSFER_IN: 'Received from branch',
};

/** Search, part and date filters shared by the Stock Ledger and Stock Transfers pages. */
export const stockLogQuerySchema = listQuerySchema.omit({ isActive: true }).extend({
  branchId: z.uuid().optional(),
  brandId: queryList(z.uuid()),
  deviceModelId: queryList(z.uuid()),
  links: linkListQuery,
  /** Business dates (YYYY-MM-DD), both included. */
  from: businessDate.optional(),
  to: businessDate.optional(),
});
export type StockLogQuery = z.output<typeof stockLogQuerySchema>;

export const movementListQuerySchema = stockLogQuerySchema.extend({
  partId: z.uuid().optional(),
  type: queryList(z.enum(STOCK_MOVEMENT_TYPES)),
});
export type MovementListQuery = z.output<typeof movementListQuerySchema>;

export type StockMovementDto = {
  id: string;
  type: StockMovementType;
  quantity: number;
  balanceAfter: number;
  unitCost: number | null;
  reference: string | null;
  note: string | null;
  createdAt: string;
  part: { id: string; code: string; name: string; color: string | null; brand: string | null; model: string | null };
  job: { id: string; jobNumber: string } | null;
  createdBy: { id: string; name: string };
};
/** One page of the ledger, with how many entries each type has and the pieces in / out under the same filters. */
export type StockLedgerDto = Paginated<StockMovementDto> & {
  counts: Partial<Record<StockMovementType | 'all', number>>;
  piecesIn: number;
  piecesOut: number;
};

// ─── Job parts (engineer requests, store issues) ────────────────────────────

/** Statuses in which the assigned engineer can request parts. */
export const PART_REQUEST_JOB_STATUSES = ['ASSIGNED', 'IN_REPAIR', 'TESTING', 'SPARE_PENDING'] as const;

export const partRequestSchema = z.object({
  code: partCode,
  quantity: z.coerce.number().int().min(1).max(20).default(1),
  note: optionalText(300),
});
export type PartRequestInput = z.input<typeof partRequestSchema>;
export type PartRequestData = z.output<typeof partRequestSchema>;

export const JOB_PART_STATUSES = ['REQUESTED', 'ISSUED', 'NOT_AVAILABLE', 'RETURNED', 'CANCELLED'] as const;
export type JobPartStatus = (typeof JOB_PART_STATUSES)[number];
export const JOB_PART_STATUS_LABELS: Record<JobPartStatus, string> = {
  REQUESTED: 'Requested',
  ISSUED: 'Issued',
  NOT_AVAILABLE: 'Not available',
  RETURNED: 'Returned to stock',
  CANCELLED: 'Cancelled',
};

export const partRequestActionSchema = z.object({ note: optionalText(300) });

/**
 * Tabs of the Part Requests page: `open` waits for the store (new or not available), `ready` is open with enough stock,
 * `waiting` is marked not available, `typed` are jobs waiting for a part that is not in the catalogue (free text),
 * `closed` was returned or cancelled.
 */
export const PART_REQUEST_VIEWS = ['open', 'ready', 'waiting', 'typed', 'issued', 'closed', 'all'] as const;
export type PartRequestView = (typeof PART_REQUEST_VIEWS)[number];
export const partRequestListQuerySchema = stockLogQuerySchema.extend({ view: z.enum(PART_REQUEST_VIEWS).default('open') });
export type PartRequestListQuery = z.output<typeof partRequestListQuerySchema>;

export type JobPartDto = {
  id: string;
  part: { id: string; code: string; name: string };
  quantity: number;
  unitPrice: number;
  status: JobPartStatus;
  note: string | null;
  requestedBy: { id: string; name: string };
  requestedAt: string;
  handledBy: { id: string; name: string } | null;
  handledAt: string | null;
  /** Return Note state: NONE until the engineer confirms what was used. */
  noteStatus: 'NONE' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  usedQuantity: number | null;
  noteRemark: string | null;
};

/** Parts a CCO / engineer can use on a job, with the branch's stock. */
export const partStockQuerySchema = z.object({
  search: z.string().trim().max(60).optional(),
  branchId: z.uuid().optional(),
});
export type PartStockOptionDto = { id: string; code: string; name: string; sellingPrice: number; stock: number };

/** The job's open order to the Central Store for a missing part. */
export type JobOrderDto = {
  id: string;
  poNumber: string;
  status: PoStatus;
  branchId: string;
  /** Set while the order only holds typed text: the line a catalogue part can be chosen for. */
  typedLine: PoRowDto | null;
};
type RequestJobDto = { id: string; jobNumber: string; device: string; status: JobStatus; engineer: string | null };

/** Jobs waiting because the engineer typed a part that is not in the catalogue (shown to the store). */
export type SpareHoldDto = {
  job: RequestJobDto;
  part: string;
  note: string | null;
  since: string | null;
  order: JobOrderDto | null;
};

/** Store queue row: a job part with its job context and current stock. */
export type PartRequestDto = Omit<JobPartDto, 'part'> & {
  part: JobPartDto['part'] & { color: string | null; brand: string | null; model: string | null };
  job: RequestJobDto;
  stock: number;
  order: JobOrderDto | null;
};
export type PartRequestPageDto = Paginated<PartRequestDto> & {
  /** Filled on the `typed` tab, in place of `items`. */
  holds: SpareHoldDto[];
  counts: Record<PartRequestView, number>;
};

// ─── Stock transfers between branches ───────────────────────────────────────

export const stockTransferCreateSchema = z.object({
  fromBranchId: z.uuid().nullish(), // required for Super Admin
  toBranchId: z.uuid('Select the receiving branch'),
  partId: z.uuid('Select a part'),
  quantity: z.coerce.number('Enter quantity').int('Whole number').min(1, 'At least 1').max(100_000),
  note: optionalText(300),
});
export type StockTransferCreateData = z.output<typeof stockTransferCreateSchema>;

/** Receiving branch counts the boxes: accept as sent, or report a different quantity (discrepancy). */
export const stockTransferReceiveSchema = z.object({
  receivedQuantity: z.coerce.number().int('Whole number').min(0).max(100_000).optional(),
  note: optionalText(300),
});
export type StockTransferReceiveData = z.output<typeof stockTransferReceiveSchema>;

/**
 * Tabs of the Stock Transfers page, seen from one branch: `receive` on the way here, `answer` asked from us or waiting
 * for us to send, `sent` on the way to others, `asked` our own requests, `short` arrived with pieces missing.
 */
export const STOCK_TRANSFER_VIEWS = ['receive', 'answer', 'sent', 'asked', 'short', 'all'] as const;
export type StockTransferView = (typeof STOCK_TRANSFER_VIEWS)[number];
export const stockTransferListQuerySchema = stockLogQuerySchema.extend({ view: z.enum(STOCK_TRANSFER_VIEWS).default('receive') });
export type StockTransferListQuery = z.output<typeof stockTransferListQuerySchema>;

export type StockTransferDto = {
  id: string;
  part: { id: string; code: string; name: string; category: string | null; subcategory: string | null; color: string | null; brand: string | null; model: string | null; costPrice: number | null; branchSalePrice: number | null; sellingPrice: number };
  from: { id: string; code: string; name: string };
  to: { id: string; code: string; name: string };
  quantity: number;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'SENT' | 'PARTIALLY_RECEIVED' | 'RECEIVED' | 'CANCELLED';
  note: string | null;
  requestedBy: string | null;
  requestedAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  sentBy: string | null;
  sentAt: string | null;
  receivedBy: string | null;
  receivedAt: string | null;
  /** Counted quantity when it differs from `quantity`. */
  receivedQuantity: number | null;
  discrepancyNote: string | null;
  shortageResolved: boolean;
  shortageNote: string | null;
};

export type StockTransferListDto = Paginated<StockTransferDto> & { counts: Record<StockTransferView, number> };

// ─── Branch-to-Branch Stock Transfer Requests ───────────────────────────────

export const stockTransferRequestSchema = z.object({
  fromBranchId: z.uuid('Select the source branch'),
  toBranchId: z.uuid().nullish(),
  partId: z.uuid('Select a part'),
  quantity: z.coerce.number('Enter quantity').int('Whole number').min(1, 'At least 1').max(100_000),
  note: optionalText(300),
});
export type StockTransferRequestData = z.output<typeof stockTransferRequestSchema>;

// ─── Stock Adjustment Requests (Approval workflow) ──────────────────────────

export const ADJUSTMENT_REASONS = ['DAMAGED', 'MISSING', 'MISMATCH', 'INCORRECT_ENTRY', 'OTHER'] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];
export const ADJUSTMENT_REASON_LABELS: Record<AdjustmentReason, string> = {
  DAMAGED: 'Damaged product',
  MISSING: 'Missing product',
  MISMATCH: 'Physical stock mismatch',
  INCORRECT_ENTRY: 'Incorrect stock entry',
  OTHER: 'Other',
};

export const stockAdjustmentRequestSchema = z.object({
  branchId: z.uuid().nullish(),
  partId: z.uuid('Select a part'),
  quantity: z.coerce
    .number('Enter quantity')
    .int('Whole number')
    .min(-100_000)
    .max(100_000)
    .refine((v) => v !== 0, 'Cannot be zero'),
  reason: z.enum(ADJUSTMENT_REASONS).default('MISMATCH'),
  note: z.string().trim().min(3, 'Enter a reason').max(300),
});
export type StockAdjustmentRequestData = z.output<typeof stockAdjustmentRequestSchema>;

export const stockAdjustmentDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  note: optionalText(300),
});
export type StockAdjustmentDecisionData = z.output<typeof stockAdjustmentDecisionSchema>;

export type StockAdjustmentRequestDto = {
  id: string;
  branch: { id: string; code: string; name: string };
  part: { id: string; code: string; name: string; color: string | null };
  quantity: number;
  reason: AdjustmentReason;
  note: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  requestedBy: string;
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
};

// ─── Suppliers & Main Store Purchase Bills ──────────────────────────────────

export const supplierCreateSchema = z.object({
  name: z.string().trim().min(2, 'Enter supplier name').max(150),
  phone: optionalText(30),
  email: optionalText(120),
  gstin: optionalText(30),
  address: optionalText(300),
});
export const supplierUpdateSchema = supplierCreateSchema.partial().extend({ isActive: z.boolean().optional() });
export type SupplierCreateData = z.output<typeof supplierCreateSchema>;
export type SupplierUpdateData = z.output<typeof supplierUpdateSchema>;

export type SupplierDto = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  isActive: boolean;
};

export const purchaseBillItemSchema = z.object({
  partId: z.uuid('Select a part'),
  quantity: z.coerce.number('Enter quantity').int('Whole number').min(1, 'At least 1').max(100_000),
  purchaseRate: priceAmount,
  branchSaleRate: z.preprocess((v) => (v === '' ? null : v), priceAmount.nullable()).optional(),
  customerRate: z.preprocess((v) => (v === '' ? null : v), priceAmount.nullable()).optional(),
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const purchaseBillCreateSchema = z
  .object({
    /** Pick an existing party, or type a new name in `partyName` (a new party is created). */
    supplierId: z.preprocess((v) => (v === '' ? undefined : v), z.uuid('Select a party').optional()),
    partyName: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().min(2, 'Enter party name').max(150).optional()),
    billNumber: z.string().trim().min(1, 'Enter invoice number').max(60),
    /** Supplier invoice date. */
    purchaseDate: isoDate,
    /** Date entered in the system (defaults to today). */
    entryDate: isoDate.optional(),
    discountPercent: z.coerce.number('Enter discount').min(0, 'Min 0').max(100, 'Max 100').default(0),
    note: optionalText(300),
    items: z.array(purchaseBillItemSchema).min(1, 'Add at least one item').max(200),
  })
  .refine((v) => !!v.supplierId || !!v.partyName, { message: 'Select or enter a party', path: ['partyName'] });
export type PurchaseBillCreateData = z.output<typeof purchaseBillCreateSchema>;

export type PurchaseBillItemDto = {
  id: string;
  partId: string;
  partCode: string;
  partName: string;
  brand: string | null;
  model: string | null;
  color: string | null;
  quantity: number;
  purchaseRate: number;
  branchSaleRate: number | null;
  customerRate: number | null;
  lineTotal: number;
};

export type PurchaseBillDto = {
  id: string;
  billNumber: string;
  supplier: { id: string; name: string };
  branch: { id: string; code: string; name: string };
  purchaseDate: string;
  entryDate: string;
  subtotal: number;
  discountPercent: number;
  discountAmount: number;
  totalAmount: number;
  note: string | null;
  createdBy: string;
  createdAt: string;
  items: PurchaseBillItemDto[];
};
