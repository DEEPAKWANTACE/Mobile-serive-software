import { z } from 'zod';
import { businessDate } from './accounts.js';
import { roundMoney } from './billing.js';
import { optionalText, queryBoolean } from './common.js';
import { isValidImei, mobileNumber } from './jobs.js';
import type { SalesPermission } from './sales-access.js';
import { GSTIN_PATTERN } from './settings.js';

/**
 * Sales & Trading department: phones, accessories and other goods. It has its own products, stock, purchases,
 * invoices, money and settings, and never reads or writes the Service department's.
 */

// ─── Lists ──────────────────────────────────────────────────────────────────

/**
 * Key of a category (Sales Masters). It never changes and says how stock is kept, so every screen and service can tell
 * without a lookup: MOBILE and IMEI-… are tracked piece by piece, all others are counted.
 */
export type SalesCategory = string;
export const IMEI_CATEGORY_PREFIX = 'IMEI-';
export const QUANTITY_CATEGORY_PREFIX = 'QTY-';
export const tracksImei = (category: SalesCategory) => category === 'MOBILE' || category.startsWith(IMEI_CATEGORY_PREFIX);
export const BUILT_IN_CATEGORIES: readonly SalesCategory[] = ['MOBILE', 'ACCESSORY', 'OTHER'];
const categoryKey = z.string('Select a category').trim().min(1, 'Select a category').max(40);
export type SalesCategoryDto = { key: SalesCategory; name: string; isActive: boolean; imei: boolean; products: number; hasStock: boolean; canDelete: boolean };

export const SALES_CONDITIONS = ['NEW', 'USED'] as const;
export type SalesCondition = (typeof SALES_CONDITIONS)[number];
export const SALES_CONDITION_LABELS: Record<SalesCondition, string> = { NEW: 'New', USED: 'Second-hand' };

export const SALES_PAY_MODES = ['CASH', 'UPI', 'CARD', 'EMI', 'EXCHANGE', 'CREDIT_NOTE'] as const;
export type SalesPayMode = (typeof SALES_PAY_MODES)[number];
export const SALES_PAY_MODE_LABELS: Record<SalesPayMode, string> = {
  CASH: 'Cash', UPI: 'UPI', CARD: 'Card', EMI: 'EMI / Finance', EXCHANGE: 'Old phone', CREDIT_NOTE: 'Return credit',
};
export const SALES_OPTIONAL_PAY_MODES = ['UPI', 'CARD', 'EMI', 'EXCHANGE'] as const;
/** Modes in which real money moves: refunds, expenses and supplier payments. */
export const SALES_MONEY_MODES = ['CASH', 'UPI', 'CARD'] as const;
/** Refunds may also go back through the finance company. */
export const SALES_REFUND_MODES = [...SALES_MONEY_MODES, 'EMI'] as const;

export const SALES_MOVEMENT_LABELS = {
  OPENING: 'Opening stock', PURCHASE: 'Purchase', PURCHASE_CANCEL: 'Purchase cancelled', TRANSFER_OUT: 'Sent', TRANSFER_IN: 'Received',
  SALE: 'Sale', SALE_CANCEL: 'Sale cancelled', RETURN: 'Customer return', EXCHANGE_IN: 'Old phone taken in', EXCHANGE_OUT: 'Old phone given back', ADJUSTMENT: 'Adjustment',
} as const;
export type SalesMovementType = keyof typeof SALES_MOVEMENT_LABELS;

/** GST state codes (first two digits of a GSTIN). */
export const GST_STATES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi',
  '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha',
  '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra',
  '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
};

// ─── Money ──────────────────────────────────────────────────────────────────

export type SalesLineAmounts = { gross: number; taxable: number; gst: number; amount: number };

/** One bill line. GST is always an even number of paise, so CGST and SGST are equal. */
export function salesLineAmounts(l: { rate: number; quantity: number; discount: number; gstRate: number; taxInclusive: boolean }, isGst: boolean): SalesLineAmounts {
  const gross = roundMoney(l.rate * l.quantity);
  const net = roundMoney(gross - l.discount);
  if (!isGst || l.gstRate <= 0) return { gross, taxable: net, gst: 0, amount: net };
  const tax = l.taxInclusive ? (net * l.gstRate) / (100 + l.gstRate) : (net * l.gstRate) / 100;
  const gst = roundMoney(2 * roundMoney(tax / 2));
  return l.taxInclusive ? { gross, taxable: roundMoney(net - gst), gst, amount: net } : { gross, taxable: net, gst, amount: roundMoney(net + gst) };
}

/**
 * Share of a line for `quantity` pieces after `already` came back. Worked out cumulatively so that returning every
 * piece, in any number of steps, gives back exactly the line's amount.
 */
export function salesReturnShare(line: { quantity: number; gst: number; amount: number }, already: number, quantity: number) {
  const part = (v: number) => roundMoney(roundMoney((v * (already + quantity)) / line.quantity) - roundMoney((v * already) / line.quantity));
  const amount = part(line.amount);
  const gst = part(line.gst);
  return { amount, gst, taxable: roundMoney(amount - gst) };
}

const money = z.coerce.number('Enter a valid amount').min(0, 'Enter a valid amount').max(10_000_000).multipleOf(0.01, 'Max 2 decimal places');
const positiveMoney = money.refine((v) => v > 0, 'Enter amount');
const percent = z.coerce.number('Enter a %').min(0).max(100).multipleOf(0.01);
const quantity = z.coerce.number('Enter quantity').int('Whole numbers only').min(1, 'At least 1').max(100_000);
const imei = z.string().trim().refine(isValidImei, 'Enter a valid 15-digit IMEI');
const optionalImei = optionalText(15).refine((v) => !v || isValidImei(v), 'Enter a valid 15-digit IMEI');
const hsn = optionalText(8).refine((v) => !v || /^\d{4,8}$/.test(v), 'HSN is 4 to 8 digits');
const gstin = optionalText(15)
  .transform((v) => v?.toUpperCase() ?? null)
  .refine((v) => !v || GSTIN_PATTERN.test(v), 'Enter a valid 15-character GSTIN');

/** Money split over several modes. */
export const salesMoneySplitSchema = z
  .array(z.object({ mode: z.enum(SALES_MONEY_MODES), amount: positiveMoney, reference: optionalText(60) }))
  .max(6);
export type SalesMoneySplit = z.output<typeof salesMoneySplitSchema>;
const refundSplitSchema = z.array(z.object({ mode: z.enum(SALES_REFUND_MODES), amount: positiveMoney, reference: optionalText(60) })).max(6);
export type SalesRefundSplit = z.output<typeof refundSplitSchema>;

// ─── Products ───────────────────────────────────────────────────────────────

export const salesSubcategorySchema = z.object({ category: categoryKey, name: z.string().trim().min(2, 'Enter a name').max(60) });
export const salesSubcategoryUpdateSchema = z.object({ name: z.string().trim().min(2, 'Enter a name').max(60), isActive: z.boolean() }).partial();
export type SalesSubcategoryDto = { id: string; category: SalesCategory; name: string; isActive: boolean; productCount: number };

const partCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._/-]{0,29}$/, 'Letters, digits and . _ / - only (max 30)');
const productFields = {
  name: z.string().trim().min(2, 'Enter the product name').max(120),
  category: categoryKey,
  subcategoryId: z.uuid().nullish(),
  brand: optionalText(60),
  model: optionalText(80),
  color: optionalText(40),
  condition: z.enum(SALES_CONDITIONS),
  hsnCode: hsn,
  gstRate: percent,
  taxInclusive: z.boolean(),
  sellingPrice: money,
  warranty: optionalText(60),
  reorderLevel: z.coerce.number().int().min(0).max(100_000),
};
export const salesProductCreateSchema = z.object({
  ...productFields,
  /** Blank = next free code. */
  code: z.union([z.literal('').transform(() => null), partCode]).nullish(),
});
export type SalesProductCreateData = z.output<typeof salesProductCreateSchema>;
export const salesProductUpdateSchema = z.object({ ...productFields, code: partCode, isActive: z.boolean() }).partial();
export type SalesProductUpdateData = z.output<typeof salesProductUpdateSchema>;

export const salesProductQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: categoryKey.optional(),
  subcategoryId: z.uuid().optional(),
  condition: z.enum(SALES_CONDITIONS).optional(),
  isActive: queryBoolean,
  /** Stock shown is this branch's (default: own branch / everywhere). */
  branchId: z.uuid().optional(),
  stock: z.enum(['IN', 'LOW', 'OUT']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(5000).default(50),
});
export type SalesProductQuery = z.output<typeof salesProductQuerySchema>;

export type SalesProductDto = {
  id: string; code: string; name: string; category: SalesCategory; subcategory: { id: string; name: string } | null;
  brand: string | null; model: string | null; color: string | null; condition: SalesCondition; hsnCode: string | null; gstRate: number;
  taxInclusive: boolean; sellingPrice: number; warranty: string | null; reorderLevel: number; isActive: boolean;
  /** Pieces at the branch asked for (or everywhere). */
  stock: number;
  /** Null for roles that may not see purchase rates. */
  cost: number | null;
};
export type SalesProductPage = {
  items: SalesProductDto[]; total: number; page: number; pageSize: number;
  totals: { pieces: number; saleValue: number; costValue: number | null };
};

export const salesUnitQuerySchema = z.object({
  productId: z.uuid().optional(),
  branchId: z.uuid().optional(),
  search: z.string().trim().max(60).optional(),
  status: z.enum(['IN_STOCK', 'IN_TRANSIT', 'SOLD', 'REMOVED']).optional(),
});
export type SalesUnitQuery = z.output<typeof salesUnitQuerySchema>;
export type SalesUnitDto = {
  id: string; productId: string; code: string; name: string; imei1: string; imei2: string | null;
  status: 'IN_STOCK' | 'IN_TRANSIT' | 'SOLD' | 'REMOVED'; branch: { id: string; code: string; name: string };
  sellingPrice: number; ownPrice: boolean; cost: number | null; createdAt: string;
  sale: { invoiceId: string; invoiceNumber: string; customer: string } | null;
};
export const salesUnitPriceSchema = z.object({ sellingPrice: positiveMoney.nullable() });

// ─── Phones with their IMEI ─────────────────────────────────────────────────

const phoneSchema = z
  .object({ imei1: imei, imei2: optionalImei, sellingPrice: positiveMoney.nullish() })
  .refine((v) => v.imei1 !== v.imei2, { message: 'Both IMEIs are the same', path: ['imei2'] });
export type SalesPhoneData = z.output<typeof phoneSchema>;
const noRepeatedImei = (phones: { imei1: string; imei2?: string | null }[]) => {
  const all = phones.flatMap((p) => (p.imei2 ? [p.imei1, p.imei2] : [p.imei1]));
  return new Set(all).size === all.length;
};

// ─── Suppliers & purchases ──────────────────────────────────────────────────

export const salesSupplierSchema = z.object({
  name: z.string().trim().min(2, 'Enter the supplier name').max(120),
  phone: optionalText(20),
  gstin,
  address: optionalText(300),
});
export type SalesSupplierData = z.output<typeof salesSupplierSchema>;
export const salesSupplierUpdateSchema = salesSupplierSchema.extend({ isActive: z.boolean() }).partial();
export type SalesSupplierDto = {
  id: string; name: string; phone: string | null; gstin: string | null; address: string | null; isActive: boolean;
  purchased: number; paid: number;
  /** purchased − paid: what is still to be paid (negative = advance with the supplier). */
  balance: number;
};
export const salesSupplierPaymentSchema = z.object({
  purchaseId: z.uuid().nullish(),
  payments: salesMoneySplitSchema.min(1, 'Enter a payment'),
});
export type SalesSupplierPaymentData = z.output<typeof salesSupplierPaymentSchema>;
export type SalesSupplierLedgerDto = {
  supplier: SalesSupplierDto;
  entries: { id: string; at: string; kind: 'PURCHASE' | 'PAYMENT'; text: string; amount: number; by: string }[];
};

export const salesPurchaseSchema = z
  .object({
    supplierId: z.uuid('Select a supplier'),
    billNumber: z.string().trim().min(1, 'Enter the bill number').max(40),
    purchaseDate: businessDate.optional(),
    discount: money.default(0),
    note: optionalText(300),
    items: z
      .array(
        z.object({
          productId: z.uuid('Select a product'),
          quantity,
          /** Without GST. */
          rate: positiveMoney,
          gstRate: percent.default(0),
          /** Also changes the product's selling rate when given. */
          sellingPrice: positiveMoney.nullish(),
          /** Mobiles: one entry per piece. */
          phones: z.array(phoneSchema).max(500).default([]),
        }),
      )
      .min(1, 'Add at least one product')
      .max(100),
    payments: salesMoneySplitSchema.default([]),
  })
  .refine((v) => noRepeatedImei(v.items.flatMap((i) => i.phones)), { message: 'The same IMEI is entered twice', path: ['items'] });
export type SalesPurchaseData = z.output<typeof salesPurchaseSchema>;

const pageQuery = {
  search: z.string().trim().max(100).optional(),
  from: businessDate.optional(),
  to: businessDate.optional(),
  branchId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
};
export const salesPurchaseQuerySchema = z.object({ ...pageQuery, supplierId: z.uuid().optional() });
export type SalesPurchaseQuery = z.output<typeof salesPurchaseQuerySchema>;
export type SalesPurchaseDto = {
  id: string; billNumber: string; supplier: { id: string; name: string }; branch: { code: string; name: string }; purchaseDate: string;
  subtotal: number; discount: number; gstAmount: number; total: number; paid: number; note: string | null;
  cancelled: { at: string; reason: string | null } | null; createdBy: string; createdAt: string;
  items: { id: string; code: string; name: string; category: SalesCategory; quantity: number; rate: number; gstRate: number; unitCost: number; lineTotal: number }[];
  phones: { productCode: string; imei1: string; imei2: string | null }[];
};
export const salesReasonSchema = z.object({ reason: z.string().trim().min(3, 'Enter a reason').max(200) });

// ─── Opening stock, adjustments, transfers ──────────────────────────────────

/** One Excel row of opening stock. A new part code creates the product; a known one only adds stock. */
export const salesImportRowSchema = z.object({
  code: partCode,
  name: optionalText(120),
  /** Name or key. */
  category: optionalText(60),
  subcategory: optionalText(60),
  brand: optionalText(60),
  model: optionalText(80),
  color: optionalText(40),
  condition: z.enum(SALES_CONDITIONS).nullish(),
  hsnCode: hsn,
  gstRate: percent.nullish(),
  purchaseRate: money.default(0),
  sellingPrice: money.nullish(),
  warranty: optionalText(60),
  quantity: z.coerce.number('Enter quantity').int('Whole numbers only').min(0).max(100_000).default(0),
  imei1: optionalImei,
  imei2: optionalImei,
});
export type SalesImportRow = z.output<typeof salesImportRowSchema>;
export const SALES_IMPORT_MAX_ROWS = 1000;
/** Rows are checked one by one in the service, so every bad row is reported with its number. */
export const salesImportSchema = z.object({
  branchId: z.uuid('Select where the stock is').nullish(),
  /** Check only, save nothing. */
  dryRun: z.boolean().default(false),
  rows: z.array(z.record(z.string(), z.unknown())).min(1, 'The file has no rows').max(SALES_IMPORT_MAX_ROWS, `At most ${SALES_IMPORT_MAX_ROWS} rows in one file`),
});
export type SalesImportData = z.output<typeof salesImportSchema>;
export type SalesImportResult = { errors: { row: number; message: string }[]; newProducts: number; pieces: number; saved: boolean };

export const salesAdjustSchema = z.object({
  branchId: z.uuid().nullish(),
  productId: z.uuid('Select a product'),
  /** Stock that was there before this system, rather than a correction. */
  opening: z.boolean().default(false),
  /** + adds, − removes. Mobiles: removes the ticked phones, or adds the typed ones. */
  quantity: z.coerce.number('Enter quantity').int('Whole numbers only').min(-100_000).max(100_000).refine((v) => v !== 0, 'Enter a quantity'),
  unitIds: z.array(z.uuid()).max(500).default([]),
  phones: z.array(phoneSchema).max(500).default([]).refine(noRepeatedImei, 'The same IMEI is entered twice'),
  /** Cost per piece added. Blank = the product's cost. */
  unitCost: money.nullish(),
  reason: z.string().trim().min(3, 'Enter a reason').max(200),
});
export type SalesAdjustData = z.output<typeof salesAdjustSchema>;

export const salesTransferSchema = z.object({
  /** Super Admin / Central Store choose where it leaves from; others always send from their branch. */
  fromBranchId: z.uuid().nullish(),
  toBranchId: z.uuid('Select the branch'),
  note: optionalText(300),
  lines: z
    .array(z.object({ productId: z.uuid(), quantity, unitIds: z.array(z.uuid()).max(500).default([]) }))
    .min(1, 'Add at least one product')
    .max(100)
    .refine((l) => new Set(l.map((x) => x.productId)).size === l.length, 'A product is added twice'),
});
export type SalesTransferData = z.output<typeof salesTransferSchema>;
export const salesTransferQuerySchema = z.object({ ...pageQuery, status: z.enum(['SENT', 'RECEIVED', 'CANCELLED']).optional() });
export type SalesTransferQuery = z.output<typeof salesTransferQuerySchema>;
type BranchRef = { id: string; code: string; name: string };
export type SalesTransferDto = {
  id: string; transferNumber: string; status: 'SENT' | 'RECEIVED' | 'CANCELLED'; from: BranchRef; to: BranchRef; note: string | null;
  sentBy: string; sentAt: string; receivedBy: string | null; receivedAt: string | null; canReceive: boolean; canCancel: boolean;
  lines: { code: string; name: string; category: SalesCategory; quantity: number; imeis: string[] }[];
};

export const salesLedgerQuerySchema = z.object({
  ...pageQuery,
  productId: z.uuid().optional(),
  type: z.enum(Object.keys(SALES_MOVEMENT_LABELS) as [SalesMovementType, ...SalesMovementType[]]).optional(),
});
export type SalesLedgerQuery = z.output<typeof salesLedgerQuerySchema>;
export type SalesLedgerRow = {
  id: string; at: string; type: SalesMovementType; code: string; name: string; branch: string; quantity: number; balanceAfter: number;
  unitCost: number | null; imeis: string[]; reference: string | null; note: string | null; by: string;
};

// ─── Billing ────────────────────────────────────────────────────────────────

/** What the billing search finds: products, each phone in stock with its IMEI. */
export type SalesBillingProduct = SalesProductDto & { phones: { id: string; imei1: string; imei2: string | null; sellingPrice: number }[] };
export const salesBillingSearchSchema = z.object({
  branchId: z.uuid().optional(),
  category: categoryKey.optional(),
  search: z.string().trim().max(100).default(''),
});
export type SalesBillingSearch = z.output<typeof salesBillingSearchSchema>;

const exchangeSchema = z.object({
  brand: z.string().trim().min(1, 'Enter the brand').max(60),
  model: z.string().trim().min(1, 'Enter the model').max(80),
  imei1: imei,
  imei2: optionalImei,
  /** What the shop will sell it for; can be set later in Stock. */
  sellingPrice: positiveMoney.nullish(),
});
export const salesReceiptSchema = z
  .array(z.object({ mode: z.enum(SALES_PAY_MODES), amount: positiveMoney, reference: optionalText(60), exchange: exchangeSchema.nullish() }))
  .max(8)
  .superRefine((rows, ctx) =>
    rows.forEach((r, i) => {
      if (r.mode === 'EMI' && !r.reference) ctx.addIssue({ code: 'custom', message: 'Enter the finance company', path: [i, 'reference'] });
      if (r.mode === 'CREDIT_NOTE' && !r.reference) ctx.addIssue({ code: 'custom', message: 'Enter the credit note number', path: [i, 'reference'] });
      if (r.mode === 'EXCHANGE' && !r.exchange) ctx.addIssue({ code: 'custom', message: 'Enter the old phone', path: [i, 'exchange'] });
    }),
  );
export type SalesReceiptData = z.output<typeof salesReceiptSchema>;

export const salesInvoiceSchema = z.object({
  branchId: z.uuid().nullish(),
  isGst: z.boolean(),
  customer: z.object({
    name: z.string().trim().min(2, 'Enter the customer name').max(100),
    phone: mobileNumber,
    address: optionalText(300),
    gstin,
    stateCode: z.string().refine((v) => v in GST_STATES, 'Select a state').nullish(),
  }),
  items: z
    .array(
      z.object({
        productId: z.uuid(),
        /** The phone sold (mobiles). */
        unitId: z.uuid().nullish(),
        serialNumber: optionalText(40),
        quantity,
        rate: positiveMoney,
        discount: money.default(0),
        warranty: optionalText(60),
      }),
    )
    .min(1, 'Add at least one product')
    .max(100),
  /** What was handed over with the phone, printed on the invoice. */
  boxContents: optionalText(150),
  payments: salesReceiptSchema.default([]),
});
export type SalesInvoiceInput = z.input<typeof salesInvoiceSchema>;
export type SalesInvoiceData = z.output<typeof salesInvoiceSchema>;

export const salesInvoiceQuerySchema = z.object({
  ...pageQuery,
  status: z.enum(['ACTIVE', 'CANCELLED', 'DUE', 'RETURNED']).optional(),
  gst: queryBoolean,
});
export type SalesInvoiceQuery = z.output<typeof salesInvoiceQuerySchema>;
export type SalesInvoiceListItem = {
  id: string; invoiceNumber: string; createdAt: string; customerName: string; customerPhone: string; branch: string; isGst: boolean;
  items: string; total: number; paid: number; due: number; returned: number; status: 'ACTIVE' | 'CANCELLED'; createdBy: string;
};

export type SalesShop = {
  name: string; legalName: string | null; gstin: string | null; address: string | null; phone: string | null; email: string | null;
  terms: string | null; stateCode: string | null;
};
export type SalesPaymentDto = {
  id: string; kind: 'RECEIPT' | 'REFUND'; mode: SalesPayMode; amount: number; reference: string | null; at: string; by: string;
  exchange: { name: string; imei1: string } | null;
};
export type SalesInvoiceDto = {
  id: string; invoiceNumber: string; createdAt: string; createdBy: string; branch: BranchRef; shop: SalesShop; isGst: boolean;
  customer: { name: string; phone: string; address: string | null; gstin: string | null };
  placeOfSupply: string | null; isInterState: boolean; boxContents: string | null;
  grossAmount: number; discount: number; taxable: number; gstAmount: number; total: number; paid: number; returnAdjusted: number; due: number;
  status: 'ACTIVE' | 'CANCELLED'; cancelled: { at: string; by: string; reason: string | null } | null;
  lines: {
    id: string; category: SalesCategory; code: string; name: string; brand: string | null; model: string | null; condition: SalesCondition;
    imei1: string | null; imei2: string | null; serialNumber: string | null; hsnCode: string | null; gstRate: number; quantity: number; rate: number;
    discount: number; taxable: number; gstAmount: number; amount: number; warranty: string | null; returnedQty: number;
  }[];
  warrantyTerms: { category: SalesCategory; terms: string }[];
  /** Bottom notes for a branch without its own terms; null = the built-in ones. */
  notes: string | null;
  payments: SalesPaymentDto[];
  returns: { id: string; returnNumber: string; at: string; by: string; reason: string; total: number; adjustedToDue: number; refunded: number; credit: number; creditUsed: number; items: string }[];
  can: { collect: boolean; cancel: boolean; return: boolean };
  /** On cancellation: money to hand back, and the old phones (still in stock) to give back. */
  cancelRefund: { money: number; phones: string[] };
};
export const salesCollectSchema = z.object({ payments: salesReceiptSchema.min(1, 'Enter a payment') });
export const salesCancelSchema = salesReasonSchema.extend({ refunds: refundSplitSchema.default([]) });
export type SalesCancelData = z.output<typeof salesCancelSchema>;

export const salesReturnSchema = z.object({
  reason: z.string().trim().min(3, 'Enter a reason').max(200),
  lines: z
    .array(
      z.object({
        lineId: z.uuid(),
        quantity,
        /** False = damaged, not put back in stock. */
        restock: z.boolean().default(true),
      }),
    )
    .min(1, 'Select what came back')
    .max(100)
    .refine((l) => new Set(l.map((x) => x.lineId)).size === l.length, 'An item is selected twice'),
  /** Keep the money as credit for the customer's next bill (exchange) instead of refunding it. */
  asCredit: z.boolean().default(false),
  refunds: refundSplitSchema.default([]),
});
export type SalesReturnData = z.output<typeof salesReturnSchema>;
export const salesReturnQuerySchema = z.object(pageQuery);
export type SalesReturnQuery = z.output<typeof salesReturnQuerySchema>;
export type SalesReturnListItem = {
  id: string; returnNumber: string; at: string; invoiceId: string; invoiceNumber: string; customerName: string; customerPhone: string;
  items: string; reason: string; total: number; refunded: number; adjustedToDue: number; credit: number; creditLeft: number; by: string;
};

// ─── Cash book ──────────────────────────────────────────────────────────────

export const salesExpenseSchema = z.object({
  branchId: z.uuid().nullish(),
  category: z.string().trim().min(2, 'Select a category').max(60),
  description: z.string().trim().min(2, 'Describe the expense').max(200),
  expenseDate: businessDate.optional(),
  payments: salesMoneySplitSchema.min(1, 'Enter the amount'),
});
export type SalesExpenseData = z.output<typeof salesExpenseSchema>;
export const salesCashQuerySchema = z.object({ branchId: z.uuid().optional(), from: businessDate.optional(), to: businessDate.optional() });
export type SalesCashQuery = z.output<typeof salesCashQuerySchema>;
export type SalesModeTotals = Record<SalesPayMode, number> & { total: number };
export type SalesCashBookDto = {
  from: string; to: string; openingCash: number; closingCash: number;
  received: SalesModeTotals; refunds: SalesModeTotals; expenses: SalesModeTotals; supplierPayments: SalesModeTotals;
  entries: {
    id: string; at: string; kind: 'RECEIPT' | 'REFUND' | 'EXPENSE' | 'SUPPLIER'; text: string; reference: string | null; mode: SalesPayMode;
    amount: number; by: string; invoiceId: string | null; voided: string | null;
  }[];
  /** Only when one day of one branch is open. */
  closing: { expectedCash: number; countedCash: number; difference: number; note: string | null; by: string; at: string } | null;
  canClose: boolean;
};
export const salesClosingSchema = z.object({ branchId: z.uuid().nullish(), date: businessDate, countedCash: money, note: optionalText(300) });
export type SalesClosingData = z.output<typeof salesClosingSchema>;

// ─── Settings ───────────────────────────────────────────────────────────────

// A cleared box is an error, not 0%.
const categoryDefault = z.object({ gstRate: z.preprocess((v) => (v === '' || v === null ? undefined : v), percent), hsnCode: hsn, warranty: optionalText(60), warrantyTerms: optionalText(1000) });
export type SalesCategoryDefault = z.output<typeof categoryDefault>;
/** For a category without saved defaults. */
export const BLANK_CATEGORY_DEFAULT: SalesCategoryDefault = { gstRate: 18, hsnCode: null, warranty: null, warrantyTerms: null };
const categoryName = z.string().trim().min(2, 'Enter a name').max(40);
export const salesCategoryCreateSchema = categoryDefault.omit({ warrantyTerms: true }).extend({ name: categoryName, imei: z.boolean() });
export type SalesCategoryCreate = z.output<typeof salesCategoryCreateSchema>;
export const salesCategoryUpdateSchema = z.object({ name: categoryName, isActive: z.boolean() }).partial();
export type SalesCategoryUpdate = z.output<typeof salesCategoryUpdateSchema>;
export const salesSettingsSchema = z.object({
  costMethod: z.enum(['LATEST', 'AVERAGE']),
  taxInclusive: z.boolean(),
  /** By category key. */
  categoryDefaults: z.record(z.string().max(40), categoryDefault),
  /** Payment modes not offered on bills. Cash always is, and credit given on a return must stay usable. */
  payModesOff: z.array(z.enum(SALES_OPTIONAL_PAY_MODES)).default([]),
  /** Notes at the bottom of invoices of branches without their own terms, one per line. */
  invoiceNotes: optionalText(1500),
});
export type SalesSettingsData = z.output<typeof salesSettingsSchema>;
/** `updateProducts`: categories whose products still on the old GST % move to the new one. */
export const salesSettingsUpdateSchema = salesSettingsSchema.extend({ updateProducts: z.array(categoryKey).default([]) });
export type SalesSettingsUpdate = z.output<typeof salesSettingsUpdateSchema>;
export const salesGstinSchema = z.object({ branchId: z.uuid().nullish(), gstin: gstin.refine((v): v is string => !!v, 'Enter the GSTIN') });
export type SalesGstinData = z.output<typeof salesGstinSchema>;
const prefix = optionalText(6)
  .transform((v) => v?.toUpperCase() ?? null)
  .refine((v) => !v || /^[A-Z0-9-]{1,6}$/.test(v), 'Up to 6 letters or digits');
export const salesBranchSettingsSchema = z
  .object({
    branchId: z.uuid().nullish(),
    shopName: optionalText(100),
    gstin,
    address: optionalText(300),
    phone: optionalText(30),
    email: optionalText(150),
    invoiceTerms: optionalText(1500),
    gstPrefix: prefix,
    billPrefix: prefix,
    maxDiscountPercent: percent,
    counterCanEditRate: z.boolean(),
    counterCanReturn: z.boolean(),
  })
  .refine((v) => !v.gstPrefix || v.gstPrefix !== v.billPrefix, { message: 'Use a different prefix from the GST series', path: ['billPrefix'] });
export type SalesBranchSettingsData = z.output<typeof salesBranchSettingsSchema>;
export type SalesSettingsDto = SalesSettingsData & {
  branch: {
    branchId: string; shopName: string | null; gstin: string | null; address: string | null; phone: string | null; email: string | null;
    invoiceTerms: string | null; gstPrefix: string | null; billPrefix: string | null; maxDiscountPercent: number;
    counterCanEditRate: boolean; counterCanReturn: boolean;
    /** The branch has not entered its GSTIN, so nothing in Sales can be changed yet. */
    needsGstin: boolean;
    /** What is printed: the branch's own details, else Shop Settings. */
    effective: SalesShop; nextGstNumber: string; nextBillNumber: string;
  } | null;
};

// ─── Reports ────────────────────────────────────────────────────────────────

export const SALES_REPORTS = {
  daily: 'Daily Sales (bill-wise)', date: 'Date-wise Sales', product: 'Product-wise Sales', category: 'Category-wise Sales', subcategory: 'Subcategory-wise Sales',
  brand: 'Brand-wise Sales', model: 'Model-wise Sales', code: 'Part Code-wise Sales', gst: 'GST and Non-GST Sales', cash: 'Cash Collection', upi: 'UPI Collection',
  collection: 'All Collections by Mode', customer: 'Customer-wise Sales', stock: 'Stock and Sales', purchase: 'Purchase', profit: 'Gross Profit',
  outstanding: 'Outstanding / Balance Due',
} as const;
export type SalesReportKey = keyof typeof SALES_REPORTS;
/** Reports someone with these permissions may open. */
export const salesReportsFor = (can: ReadonlySet<SalesPermission>): SalesReportKey[] =>
  (Object.keys(SALES_REPORTS) as SalesReportKey[]).filter((k) =>
    can.has(k === 'profit' ? 'profit' : k === 'purchase' ? 'purchases' : k === 'stock' ? 'reports' : 'salesFigures'),
  );
export const salesReportQuerySchema = z.object({
  from: businessDate,
  to: businessDate,
  branchId: z.uuid().optional(),
  category: categoryKey.optional(),
  subcategoryId: z.uuid().optional(),
  productId: z.uuid().optional(),
  brand: z.string().trim().max(60).optional(),
  condition: z.enum(SALES_CONDITIONS).optional(),
  mode: z.enum(SALES_PAY_MODES).optional(),
  gst: queryBoolean,
});
export type SalesReportQuery = z.output<typeof salesReportQuerySchema>;
export type SalesReportColumn = { key: string; label: string; type: 'text' | 'number' | 'money' | 'date' | 'percent' };
export type SalesReportDto = {
  title: string; columns: SalesReportColumn[]; rows: Record<string, string | number | null>[]; totals: Record<string, number>; note: string | null;
};

export type SalesDashboardDto = {
  /** Null without permission for sales totals. */
  today: { bills: number; sales: number; returns: number; collected: Record<SalesPayMode, number> } | null;
  month: { bills: number; sales: number; profit: number | null } | null;
  due: { bills: number; amount: number } | null;
  stock: { pieces: number; low: number; saleValue: number; costValue: number | null };
  incoming: number;
};
/** One branch on the Super Admin's Branch Overview. `staff` = Branch Managers and CCOs, who can enter the GSTIN. */
export type SalesBranchOverview = {
  id: string; code: string; name: string; gstin: string | null; staff: string[]; monthBills: number; monthSales: number; due: number; pieces: number; incoming: number; lastBillAt: string | null;
};
export type SalesAuditRow = { id: string; at: string; action: string; by: string; branch: string | null; details: string };
