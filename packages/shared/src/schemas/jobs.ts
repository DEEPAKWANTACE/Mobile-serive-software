import { z } from 'zod';
import { listQuerySchema, optionalText, queryList } from './common.js';
import type { JobPartDto } from './inventory.js';
import { ROLES, type Role } from '../roles.js';

// ─── Constants ──────────────────────────────────────────────────────────────

export const JOB_STATUSES = [
  'RECEIVED',
  'ASSIGNED',
  'AWAITING_APPROVAL',
  'IN_REPAIR',
  'CUSTOMER_REJECTED',
  'REPAIRED',
  'TESTING',
  'READY_FOR_DELIVERY',
  'SPARE_PENDING',
  'RWR_PENDING',
  'RWR',
  'CANCEL_PENDING',
  'DELIVERED',
  'CANCELLED',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  RECEIVED: 'Awaiting assignment',
  ASSIGNED: 'Pending diagnosis',
  AWAITING_APPROVAL: 'Awaiting customer approval',
  IN_REPAIR: 'Approved – in repair',
  CUSTOMER_REJECTED: 'Customer rejected',
  REPAIRED: 'Repaired (done)',
  TESTING: 'Testing',
  READY_FOR_DELIVERY: 'Ready – returned OK',
  SPARE_PENDING: 'Spare not available',
  RWR_PENDING: 'RWR awaiting manager',
  RWR: 'Returned without repair (RWR)',
  CANCEL_PENDING: 'Cancellation awaiting manager',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

/**
 * Statuses offered in list filters. "Awaiting assignment" is left out: every new job sheet is assigned to an
 * engineer at intake, so it only appears briefly for phones arriving at the main office (L4).
 */
export const JOB_STATUS_FILTER_OPTIONS: readonly JobStatus[] = JOB_STATUSES.filter((s) => s !== 'RECEIVED');

/** Warranty the CCO can attach to each billed item. */
export const LINE_WARRANTY_OPTIONS = ['No warranty', '7 days', '15 days', '30 days', '3 months', '6 months'] as const;
export type LineWarranty = (typeof LINE_WARRANTY_OPTIONS)[number];

/** The person or team whose action is needed before the job can move forward. */
export const JOB_PENDING_WITH: Record<JobStatus, string> = {
  RECEIVED: 'Counter · engineer assignment',
  ASSIGNED: 'Engineer · diagnosis',
  AWAITING_APPROVAL: 'Customer · CCO confirmation',
  IN_REPAIR: 'Engineer · repair',
  CUSTOMER_REJECTED: 'Engineer · return without repair',
  REPAIRED: 'Engineer · testing / return',
  TESTING: 'Engineer · testing',
  READY_FOR_DELIVERY: 'Counter · customer collection',
  SPARE_PENDING: 'Store / engineer · spare part',
  RWR_PENDING: 'Branch Manager · RWR approval',
  RWR: 'CCO · customer delivery',
  CANCEL_PENDING: 'Branch Manager · cancellation approval',
  DELIVERED: 'Completed',
  CANCELLED: 'Closed',
};

/** Closed jobs: nothing more can happen to them. */
export const CLOSED_STATUSES: readonly JobStatus[] = ['DELIVERED', 'CANCELLED'];
/** The counter may cancel a job that has not been repaired / returned yet. */
export const CANCELLABLE_STATUSES: readonly JobStatus[] = [
  'RECEIVED',
  'ASSIGNED',
  'AWAITING_APPROVAL',
  'IN_REPAIR',
  'SPARE_PENDING',
  'CUSTOMER_REJECTED',
];

export const WARRANTY_STATUSES = ['IN_WARRANTY', 'OUT_OF_WARRANTY'] as const;
export type WarrantyStatus = (typeof WARRANTY_STATUSES)[number];
export const WARRANTY_LABELS: Record<WarrantyStatus, string> = { IN_WARRANTY: 'In warranty', OUT_OF_WARRANTY: 'Out of warranty' };

/** Statuses in which the engineer can still be (re)assigned. */
export const ASSIGNABLE_STATUSES: readonly JobStatus[] = ['RECEIVED', 'ASSIGNED'];

/** Customer approved the estimate and the repair is not finished yet (dashboard "Repair pending (approved)"). */
export const APPROVED_REPAIR_PENDING_STATUSES: readonly JobStatus[] = ['IN_REPAIR', 'SPARE_PENDING', 'REPAIRED', 'TESTING'];

/** Statuses that count as an engineer's open workload (phone is with the engineer). */
export const ENGINEER_OPEN_STATUSES: readonly JobStatus[] = [
  'ASSIGNED',
  'AWAITING_APPROVAL',
  'IN_REPAIR',
  'REPAIRED',
  'TESTING',
  'SPARE_PENDING',
  'RWR_PENDING',
  'CANCEL_PENDING',
];

/** Waiting for the Branch Manager's decision. */
export const MANAGER_APPROVAL_STATUSES: readonly JobStatus[] = ['RWR_PENDING', 'CANCEL_PENDING'];

/** Engineer can hand the job to another engineer in these statuses. */
export const TRANSFERABLE_STATUSES: readonly JobStatus[] = ['ASSIGNED', 'AWAITING_APPROVAL', 'IN_REPAIR', 'REPAIRED', 'TESTING', 'SPARE_PENDING'];

/** Engineer can put the job on hold for a spare part from these statuses. */
export const SPARE_HOLD_STATUSES: readonly JobStatus[] = ['ASSIGNED', 'IN_REPAIR'];

/** Engineer can return the phone without repair from these statuses. */
export const RWR_STATUSES: readonly JobStatus[] = ['ASSIGNED', 'IN_REPAIR', 'SPARE_PENDING', 'CUSTOMER_REJECTED', 'TESTING'];

/**
 * The CCO may request RWR only once the engineer is no longer working on the phone: spare not available or
 * customer rejected. While it is pending with the engineer, only the engineer can hand it back.
 */
export const CCO_RWR_STATUSES: readonly JobStatus[] = ['SPARE_PENDING', 'CUSTOMER_REJECTED'];

export const JOB_LOCATIONS = ['AT_BRANCH', 'TO_L4', 'TO_BRANCH'] as const;
export type JobLocation = (typeof JOB_LOCATIONS)[number];

/** Owning branch (or the engineer) can send the phone to the main office (L4) in these statuses. */
export const L4_SENDABLE_STATUSES: readonly JobStatus[] = ['RECEIVED', 'ASSIGNED', 'AWAITING_APPROVAL', 'IN_REPAIR', 'SPARE_PENDING'];
/** L4 sends the phone back once it is repaired or returned without repair. */
export const L4_RETURNABLE_STATUSES: readonly JobStatus[] = ['READY_FOR_DELIVERY', 'RWR'];

export const RWR_REASONS = ['SPARE_NOT_AVAILABLE', 'NOT_REPAIRABLE', 'CUSTOMER_REJECTED', 'OTHER'] as const;
export type RwrReason = (typeof RWR_REASONS)[number];
export const RWR_REASON_LABELS: Record<RwrReason, string> = {
  SPARE_NOT_AVAILABLE: 'Spare part not available',
  NOT_REPAIRABLE: 'Not repairable / already tampered',
  CUSTOMER_REJECTED: 'Customer rejected the estimate',
  OTHER: 'Other',
};

/** Engineer may (re)submit the diagnosis/quote in these statuses. */
export const DIAGNOSABLE_STATUSES: readonly JobStatus[] = ['ASSIGNED', 'AWAITING_APPROVAL', 'IN_REPAIR'];

/** Work-progress moves the assigned engineer can make, with the button label for each. */
export const ENGINEER_TRANSITIONS: Partial<Record<JobStatus, { to: JobStatus; label: string; noteRequired?: boolean }[]>> = {
  // Old-system names: In repair = "Pending", Repaired = "Done", Ready = "Returned Ok". Testing may come before or after Done.
  IN_REPAIR: [
    { to: 'REPAIRED', label: 'Mark repaired (done)' },
    { to: 'TESTING', label: 'Start testing' },
  ],
  REPAIRED: [
    { to: 'TESTING', label: 'Start testing' },
    { to: 'READY_FOR_DELIVERY', label: 'Returned OK – to counter' },
    { to: 'IN_REPAIR', label: 'Back to repair', noteRequired: true },
  ],
  TESTING: [
    { to: 'READY_FOR_DELIVERY', label: 'Testing OK – return to counter' },
    { to: 'REPAIRED', label: 'Testing passed – mark done' },
    { to: 'IN_REPAIR', label: 'Testing failed – back to repair', noteRequired: true },
  ],
};

export const DEFAULT_ACCESSORIES = ['Charger', 'Back Cover', 'SIM Tray', 'SIM Card', 'Memory Card'] as const;
/** Backwards-compatible alias; active options are loaded from the branch master. */
export const ACCESSORIES = DEFAULT_ACCESSORIES;
export type Accessory = string;

export const PHOTO_KINDS = ['CUSTOMER', 'ID_PROOF', 'DEVICE', 'PHYSICAL_CONDITION', 'RWR'] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];
export const PHOTO_KIND_LABELS: Record<PhotoKind, string> = {
  CUSTOMER: 'Customer photo',
  ID_PROOF: 'Aadhaar / ID proof',
  DEVICE: 'Phone photos',
  PHYSICAL_CONDITION: 'Physical condition',
  RWR: 'RWR / motherboard photos',
};
/** Photo kinds the counter uploads at intake (RWR photos come only with an RWR). */
export const INTAKE_PHOTO_KINDS: readonly PhotoKind[] = ['CUSTOMER', 'ID_PROOF', 'DEVICE', 'PHYSICAL_CONDITION'];

/** Engineers only need device photos; customer photo and ID proof are hidden from them. */
export const ENGINEER_VISIBLE_PHOTO_KINDS: readonly PhotoKind[] = ['DEVICE', 'PHYSICAL_CONDITION', 'RWR'];

export const PAYMENT_MODES = ['CASH', 'UPI', 'CARD'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export const PAYMENT_MODE_LABELS: Record<PaymentMode, string> = { CASH: 'Cash', UPI: 'UPI', CARD: 'Card' };

/** One amount paid in several modes, e.g. ₹700 cash + ₹300 UPI. Left out = all of it by the single `mode`. */
export const paymentSplitSchema = z
  .array(
    z.object({
      mode: z.enum(PAYMENT_MODES),
      amount: z.coerce.number('Enter amount').min(0.01, 'Enter amount').max(10_000_000).multipleOf(0.01, 'Max 2 decimal places'),
      reference: optionalText(60),
    }),
  )
  .max(5)
  .nullish();
export type PaymentSplit = z.output<typeof paymentSplitSchema>;

export const JOB_CUSTOMER_TYPES = ['CUSTOMER', 'RETAILER'] as const;
export type JobCustomerType = (typeof JOB_CUSTOMER_TYPES)[number];
export const JOB_CUSTOMER_TYPE_LABELS: Record<JobCustomerType, string> = { CUSTOMER: 'Customer', RETAILER: 'Retailer' };

export const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
export const PHOTO_MAX_PER_UPLOAD = 10;

// ─── Validation helpers ─────────────────────────────────────────────────────

/** IMEI: 15 digits with a valid Luhn check digit. */
export function isValidImei(value: string) {
  if (!/^\d{15}$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let d = Number(value[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

export const mobileNumber = z
  .string()
  .trim()
  .regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number');

// ─── Job sheet ──────────────────────────────────────────────────────────────

export const jobCustomerSchema = z.object({
  phone: mobileNumber,
  name: z.string().trim().min(2, 'Enter customer name').max(100),
  state: optionalText(100),
  district: optionalText(100),
  /** City / taluka. */
  city: optionalText(100),
  /** Gaon. */
  village: optionalText(100),
  altPhone: optionalText(10).refine((v) => !v || /^[6-9]\d{9}$/.test(v), 'Enter a valid 10-digit mobile number'),
  email: optionalText(150).refine((v) => !v || z.email().safeParse(v).success, 'Invalid email'),
  address: optionalText(300),
});

/** Fields from the old job form (inward details). */
const intakeExtras = {
  /** Optional promised completion time; timed jobs are prioritised for the whole branch. */
  dueAt: z.iso.datetime().nullable().optional(),
  /** Quoted total typed by the counter (used when no price option is chosen). */
  totalAmount: z.preprocess(
    (v) => (v === '' || v === undefined ? undefined : v),
    z.coerce.number('Enter a valid amount').min(0).max(10_000_000).multipleOf(0.01, 'Max 2 decimal places').nullable().optional(),
  ),
  retailer: optionalText(100),
  /** Walk-in customer by default; select RETAILER when a shop/dealer brings the devices. */
  customerType: z.enum(JOB_CUSTOMER_TYPES).optional(),
  inwardById: z.uuid().nullish(),
  phoneDamaged: z.boolean().optional(),
  warranty: z.enum(WARRANTY_STATUSES).nullish(),
  /** Phone unlock code / pattern. Stored encrypted; "" clears it. */
  devicePassword: optionalText(60),
  warrantyPeriod: optionalText(60),
  warrantyTerms: optionalText(1000),
  skipDiagnosis: z.boolean().default(false),
  customerAlreadyApproved: z.boolean().default(false),
};

const imeiField = optionalText(15).refine((v) => !v || isValidImei(v), 'Invalid IMEI (must be 15 digits)');
const serialField = optionalText(30).refine((v) => !v || /^[A-Za-z0-9-]{4,30}$/.test(v), 'Invalid serial number');

const reportedFaultSchema = z.object({ faultId: z.uuid(), priceId: z.uuid().nullish() });

/** Spare parts picked for the phone's model on the job sheet. A quote: stock is not touched. */
export const quotedPartsSchema = z
  .array(z.object({ partId: z.uuid('Select a part'), quantity: z.coerce.number().int().min(1, 'At least 1').max(20, 'At most 20') }))
  .max(30, 'At most 30 parts')
  .refine((p) => new Set(p.map((x) => x.partId)).size === p.length, 'Part added twice');
export type QuotedPartInput = z.input<typeof quotedPartsSchema>[number];

/** Replace the parts quoted on a job (counter, before delivery). */
export const jobQuotedPartsSchema = z.object({ parts: quotedPartsSchema });
export type JobQuotedPartsData = z.output<typeof jobQuotedPartsSchema>;

/** One phone or accessory received under a job sheet. */
export const jobDeviceSchema = z
  .object({
    jobType: z.enum(['MOBILE', 'ACCESSORY']).default('MOBILE'),
    accessoryName: optionalText(100),
    brandId: z.uuid('Select a brand').nullish(),
    deviceModelId: z.uuid('Select a model').nullish(),
    manualBrand: optionalText(100),
    manualModel: optionalText(100),
    manualFault: optionalText(500),
    imei: imeiField,
    imei2: imeiField,
    serialNumber: serialField,
    color: optionalText(30),
    faults: z
      .array(reportedFaultSchema)
      .max(20)
      .default([])
      .refine((f) => new Set(f.map((x) => x.faultId)).size === f.length, 'Duplicate fault'),
    customerComplaint: optionalText(1000),
    accessories: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
    accessoriesOther: optionalText(200),
    conditionNotes: optionalText(1000),
    physicalConditionRemark: optionalText(1000),
  })
  .superRefine((v, ctx) => {
    if (!v.manualFault?.trim() && v.faults.length === 0 && !v.customerComplaint?.trim()) {
      ctx.addIssue({ code: 'custom', message: 'Select a fault or enter the problem', path: ['faults'] });
    }
    if (v.jobType === 'MOBILE') {
      const manual = !!v.manualBrand || !!v.manualModel;
      if (manual) {
        if (!v.manualBrand) ctx.addIssue({ code: 'custom', message: 'Enter a brand', path: ['manualBrand'] });
        if (!v.manualModel) ctx.addIssue({ code: 'custom', message: 'Enter a model', path: ['manualModel'] });
      } else {
        if (!v.brandId) ctx.addIssue({ code: 'custom', message: 'Select a brand', path: ['brandId'] });
        if (!v.deviceModelId) ctx.addIssue({ code: 'custom', message: 'Select a model', path: ['deviceModelId'] });
      }
    } else if (!v.accessoryName) {
      ctx.addIssue({ code: 'custom', message: 'Accessory name is required', path: ['accessoryName'] });
    }
  });
export type JobDeviceInput = z.input<typeof jobDeviceSchema>;
export type JobDeviceData = z.output<typeof jobDeviceSchema>;

/**
 * Job sheet. IMEI/serial are optional at intake (a dead phone may not show them) and are
 * enforced at delivery instead.
 */
export const jobCreateSchema = z
  .object({
    jobType: z.enum(['MOBILE', 'ACCESSORY']).default('MOBILE'),
    accessoryName: optionalText(100),
    customer: jobCustomerSchema,
    brandId: z.uuid('Select a brand').nullish(),
    deviceModelId: z.uuid('Select a model').nullish(),
    manualBrand: optionalText(100),
    manualModel: optionalText(100),
    manualFault: optionalText(500),
    imei: imeiField,
    imei2: imeiField,
    serialNumber: serialField,
    color: optionalText(30),
    /** Each reported fault, optionally with the chosen price option (null = cost to be decided). */
    faults: z
      .array(reportedFaultSchema)
      .max(20)
      .default([])
      .refine((f) => new Set(f.map((x) => x.faultId)).size === f.length, 'Duplicate fault'),
    customerComplaint: optionalText(1000),
    accessories: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
    accessoriesOther: optionalText(200),
    conditionNotes: optionalText(1000),
    physicalConditionRemark: optionalText(1000),
    /** New multi-device shape. When omitted, the legacy top-level device fields are used. */
    devices: z.array(jobDeviceSchema).min(1, 'Add at least one device').max(10, 'At most 10 devices per job sheet').optional(),
    /** Spare parts picked from the chosen model's list (code, stock and price shown at intake). */
    quotedParts: quotedPartsSchema.default([]),
    /** A loaner phone is lent to the customer; its brand and model are then compulsory. */
    loanerPhone: z.boolean().default(false),
    loanerBrandId: z.uuid('Select the loaner phone brand').nullish(),
    loanerModelId: z.uuid('Select the loaner phone model').nullish(),
    /** Every new job enters the assigned engineer's diagnosis/repair queue. */
    engineerId: z.uuid('Assign an engineer'),
    /** Only Super Admin chooses the branch; branch staff always use their own. */
    branchId: z.uuid().nullish(),
    ...intakeExtras,
    customerType: z.enum(JOB_CUSTOMER_TYPES).default('CUSTOMER'),
    advance: z
      .object({
        amount: z.coerce.number('Enter a valid amount').min(0).max(10_000_000).multipleOf(0.01, 'Max 2 decimal places'),
        mode: z.enum(PAYMENT_MODES),
        reference: optionalText(60),
        split: paymentSplitSchema,
      })
      .nullish(),
  })
  .refine((v) => !v.advance || v.advance.amount > 0, { message: 'Enter the advance amount', path: ['advance', 'amount'] })
  .superRefine((v, ctx) => {
    if (v.loanerPhone) {
      if (!v.loanerBrandId) ctx.addIssue({ code: 'custom', message: 'Select the loaner phone brand', path: ['loanerBrandId'] });
      if (!v.loanerModelId) ctx.addIssue({ code: 'custom', message: 'Select the loaner phone model', path: ['loanerModelId'] });
    }
    if (v.customerType === 'RETAILER' && !v.retailer?.trim()) {
      ctx.addIssue({ code: 'custom', message: 'Enter the retailer / shop name', path: ['retailer'] });
    }
    if (v.dueAt && new Date(v.dueAt).getTime() <= Date.now()) {
      ctx.addIssue({ code: 'custom', message: 'Choose a future completion time', path: ['dueAt'] });
    }
    if (!v.devices?.length && !v.manualFault?.trim() && v.faults.length === 0 && !v.customerComplaint?.trim()) {
      ctx.addIssue({ code: 'custom', message: 'Select at least one fault or enter problem manually', path: ['faults'] });
    }
    if (!v.devices?.length && v.jobType === 'MOBILE') {
      const manual = !!v.manualBrand || !!v.manualModel;
      if (manual) {
        if (!v.manualBrand) ctx.addIssue({ code: 'custom', message: 'Enter a brand', path: ['manualBrand'] });
        if (!v.manualModel) ctx.addIssue({ code: 'custom', message: 'Enter a model', path: ['manualModel'] });
      } else {
        if (!v.brandId) ctx.addIssue({ code: 'custom', message: 'Select a brand', path: ['brandId'] });
        if (!v.deviceModelId) ctx.addIssue({ code: 'custom', message: 'Select a model', path: ['deviceModelId'] });
      }
    } else if (!v.devices?.length) {
      if (!v.accessoryName) ctx.addIssue({ code: 'custom', message: 'Accessory name is required', path: ['accessoryName'] });
    }
    if (v.skipDiagnosis) {
      if (v.totalAmount === null || v.totalAmount === undefined) ctx.addIssue({ code: 'custom', message: 'Enter the estimate', path: ['totalAmount'] });
    }
  });

/** Device & faults can be corrected only until the engineer has diagnosed (estimate depends on them). */
export const DEVICE_EDITABLE_STATUSES: readonly JobStatus[] = ['RECEIVED', 'ASSIGNED'];

/** Correct a job sheet after saving. Omitted fields are unchanged. */
export const jobEditSchema = z.object({
  customer: jobCustomerSchema.partial().optional(),
  manualFault: optionalText(500),
  brandId: z.uuid().optional(),
  deviceModelId: z.uuid().optional(),
  color: optionalText(30),
  faults: z
    .array(z.object({ faultId: z.uuid(), priceId: z.uuid().nullish() }))
    .min(1, 'Select at least one fault')
    .max(20)
    .refine((f) => new Set(f.map((x) => x.faultId)).size === f.length, 'Duplicate fault')
    .optional(),
  customerComplaint: optionalText(1000),
  accessories: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
  accessoriesOther: optionalText(200),
  conditionNotes: optionalText(1000),
  physicalConditionRemark: optionalText(1000),
  /** Replaces the complete device list; allowed only before engineer diagnosis. */
  devices: z.array(jobDeviceSchema).min(1, 'Add at least one device').max(10, 'At most 10 devices per job sheet').optional(),
  ...intakeExtras,
}).superRefine((v, ctx) => {
  if (v.customerType === 'RETAILER' && !v.retailer?.trim()) {
    ctx.addIssue({ code: 'custom', message: 'Enter the retailer / shop name', path: ['retailer'] });
  }
  if (v.dueAt && new Date(v.dueAt).getTime() <= Date.now()) {
    ctx.addIssue({ code: 'custom', message: 'Choose a future completion time', path: ['dueAt'] });
  }
});
export type JobEditInput = z.input<typeof jobEditSchema>;
export type JobEditData = z.output<typeof jobEditSchema>;

export const photoDeleteSchema = z.object({ reason: z.string().trim().min(3, 'Why is this photo being removed?').max(200) });

export const imeiCheckQuerySchema = z.object({ imei: z.string().regex(/^\d{15}$/), excludeJobId: z.uuid().optional() });

/** Other jobs with the same IMEI across all branches. */
export type ImeiCheckDto = {
  open: { id: string; jobNumber: string; branchCode: string; status: JobStatus; createdAt: string }[];
  previous: { id: string; jobNumber: string; branchCode: string; deliveredAt: string | null; rwr: boolean }[];
};

export type JobCreateInput = z.input<typeof jobCreateSchema>;
export type JobCreateData = z.output<typeof jobCreateSchema>;

export const jobListQuerySchema = listQuerySchema.extend({
  /** One status or several (comma-separated). */
  status: queryList(z.enum(JOB_STATUSES)),
  /** Filter by one of several statuses (comma-separated in the query string). */
  statuses: z
    .string()
    .transform((value) => value.split(',').filter(Boolean))
    .pipe(z.array(z.enum(JOB_STATUSES)).min(1))
    .optional(),
  /** One branch or several (comma-separated). */
  branchId: queryList(z.uuid()),
  /** Jobs list views ticked together (comma-separated): a job shows if it is in any of them. */
  views: queryList(z.enum(['pending', 'engineers', 'ready', 'out', 'balance', 'over15'])),
  /** Filter by engineer(s), comma-separated; "none" = unassigned jobs. Engineers always see only their own jobs. */
  engineerId: queryList(z.union([z.uuid(), z.literal('none')])),
  sort: z.enum(['newest', 'oldest']).default('newest'),
  /** true = only phones physically at my branch (excludes my jobs that are at L4). */
  here: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  /** true = jobs counted at my branch on the dashboard (current branch, including phones in transit). */
  current: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  /** true = only jobs whose customer belongs to my branch (approvals, collection). */
  owned: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  /** false = skip the COUNT(*) query (infinite scroll already knows the total from its first batch). */
  withTotal: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  /** true = everything still open (not delivered or cancelled). */
  open: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  /** Only jobs received at least this many days ago (overdue view). */
  minAgeDays: z.coerce.number().int().min(0).max(3650).optional(),
  /** Received between these business dates (inclusive, YYYY-MM-DD). */
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Brand / model name contains. */
  product: z.string().trim().max(100).optional(),
  /** true = delivered ("out") jobs only. */
  delivered: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  /** true = jobs worked on (updated) today. */
  today: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  /** true = repaired work handed to the counter or already delivered. */
  completed: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  /** true = jobs with an amount still to collect. */
  balanceDue: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  /** true = repeat repairs (RR) only: job sheets started again from an earlier one. */
  repeat: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type JobListQuery = z.output<typeof jobListQuerySchema>;

export const jobAssignSchema = z.object({ engineerId: z.uuid('Select an engineer') });
export type JobAssignInput = z.input<typeof jobAssignSchema>;

export const jobDeadlineSchema = z.object({ dueAt: z.iso.datetime().nullable() }).superRefine((value, ctx) => {
  if (value.dueAt && new Date(value.dueAt).getTime() <= Date.now()) {
    ctx.addIssue({ code: 'custom', message: 'Choose a future completion time', path: ['dueAt'] });
  }
});

/** Branch is required for Super Admin; branch staff always get their own branch. */
export const engineerListQuerySchema = z.object({ branchId: z.uuid().optional() });

export const jobStatsQuerySchema = z.object({ branchId: z.uuid().optional() });

// ─── Diagnosis, approval, work status ───────────────────────────────────────

/**
 * One quote line: a fault from the master (optionally with one of the model's price options),
 * or a custom item. Amount is taken from the price option when one is chosen.
 */
export const estimateLineSchema = z
  .object({
    faultId: z.uuid().nullish(),
    priceId: z.uuid().nullish(),
    partId: z.uuid().nullish(),
    description: optionalText(200),
    // Blank input means "not entered" (not ₹0); type 0 explicitly for a free item.
    amount: z
      .preprocess(
        (v) => (v === '' || v === null || v === undefined ? null : v),
        z.coerce.number('Enter amount').min(0).max(10_000_000).multipleOf(0.01, 'Max 2 decimal places').nullable(),
      )
      .optional(),
  })
  .refine((l) => l.faultId || l.partId || l.description, { message: 'Select a fault or describe the work', path: ['description'] })
  .refine((l) => l.priceId || l.partId || (l.amount !== null && l.amount !== undefined), { message: 'Enter amount', path: ['amount'] });

export const estimateOptionSchema = z.object({
  id: z.uuid().optional(),
  title: z.string().trim().min(1, 'Title is required').max(100),
  description: optionalText(500),
  amount: z.coerce.number('Enter valid amount').min(0, 'Enter valid amount').max(10_000_000).multipleOf(0.01, 'Max 2 decimal places'),
});
export type EstimateOptionInput = z.input<typeof estimateOptionSchema>;
export type EstimateOptionData = z.output<typeof estimateOptionSchema>;

export type JobEstimateOptionDto = {
  id: string;
  title: string;
  description: string | null;
  amount: number;
  isApproved: boolean;
  createdAt: string;
};

const moneyAmount = z.coerce.number('Enter a valid amount').min(0).max(10_000_000).multipleOf(0.01, 'Max 2 decimal places');

/**
 * Engineer's diagnosis: optional preset findings and note, one repair amount, and the dead-risk flag.
 * Parts used come from stock separately; the CCO builds the detailed costing when recording approval.
 */
export const diagnosisSchema = z
  .object({
    /** Super Admin-managed preset findings; free-text notes remain available. */
    findingIds: z.array(z.uuid()).max(10).default([]),
    notes: optionalText(2000),
    amount: z.preprocess((v) => (v === '' || v === null ? undefined : v), moneyAmount),
    deadRiskRequested: z.boolean().default(false),
    deadRiskNote: optionalText(500),
  })
  .refine((v) => !v.deadRiskRequested || !!v.deadRiskNote, { message: 'Explain the dead-device risk', path: ['deadRiskNote'] });

/** One billed item as the CCO edits it: free text or a part from stock, with its warranty and amount. */
export const costLineSchema = z
  .object({
    description: optionalText(200),
    partId: z.uuid().nullish(),
    warranty: z.enum(LINE_WARRANTY_OPTIONS).nullish(),
    amount: moneyAmount,
  })
  .refine((l) => l.partId || l.description, { message: 'Describe the item', path: ['description'] });
export type CostLineInput = z.input<typeof costLineSchema>;
export type CostLineData = z.output<typeof costLineSchema>;

/** Replace the job's costing (CCO / Branch Manager). Part lines take and return stock. */
export const jobLinesSchema = z.object({
  lines: z.array(costLineSchema).min(1, 'Add at least one item').max(30),
});
export type JobLinesData = z.output<typeof jobLinesSchema>;

/** Engineer / CCO uses a part from branch stock on the job (stock goes down immediately). */
export const stockPartAddSchema = z.object({
  partId: z.uuid('Select a part'),
  warranty: z.enum(LINE_WARRANTY_OPTIONS).nullish(),
});
export type StockPartAddData = z.output<typeof stockPartAddSchema>;
export type DiagnosisInput = z.input<typeof diagnosisSchema>;
export type DiagnosisData = z.output<typeof diagnosisSchema>;

export const approvalSchema = z
  .object({
    decision: z.enum(['APPROVED', 'REJECTED']),
    selectedOptionId: z.uuid().nullish(),
    /** Optional negotiated amount entered by the CCO while recording approval. */
    amount: z.coerce.number().min(0).max(10_000_000).multipleOf(0.01, 'Max 2 decimal places').nullish(),
    note: optionalText(500),
    /** Costing agreed with the customer (replaces the estimate lines). */
    lines: z.array(costLineSchema).min(1, 'Add at least one item').max(30).nullish(),
    /** The customer also accepted the engineer's dead-device warning in the same call. */
    deadRiskApproved: z.boolean().optional(),
  })
  .refine((v) => v.decision === 'APPROVED' || v.note, { message: 'Enter the customer\'s reason', path: ['note'] });
export type ApprovalInput = z.input<typeof approvalSchema>;
export type ApprovalData = z.output<typeof approvalSchema>;

/** CCO acknowledgement required separately when the engineer flags dead-device risk. */
export const deadRiskApprovalSchema = z.object({
  approved: z.literal(true, 'Dead-risk approval must be confirmed'),
  note: optionalText(500),
});
export type DeadRiskApprovalData = z.output<typeof deadRiskApprovalSchema>;

/** Change an already customer-approved estimate after negotiation. */
export const negotiatedEstimateSchema = z.object({
  amount: z.coerce.number('Enter valid amount').min(0).max(10_000_000).multipleOf(0.01, 'Max 2 decimal places'),
  note: z.string().trim().min(3, 'Enter the negotiation reason').max(500),
});
export type NegotiatedEstimateData = z.output<typeof negotiatedEstimateSchema>;

export const statusChangeSchema = z.object({
  status: z.enum(JOB_STATUSES),
  note: optionalText(500),
});
export type StatusChangeData = z.output<typeof statusChangeSchema>;

// ─── Transfer, spare hold, RWR ──────────────────────────────────────────────

export const transferRequestSchema = z.object({
  toEngineerId: z.uuid('Select an engineer'),
  reason: optionalText(500),
  remark: optionalText(500),
});
export type TransferRequestInput = z.input<typeof transferRequestSchema>;
export type TransferRequestData = z.output<typeof transferRequestSchema>;

export const transferResponseSchema = z
  .object({ decision: z.enum(['ACCEPTED', 'REJECTED']), note: optionalText(500) })
  .refine((v) => v.decision === 'ACCEPTED' || v.note, { message: 'Enter a reason', path: ['note'] });
export type TransferResponseData = z.output<typeof transferResponseSchema>;

export const transferListQuerySchema = z.object({
  direction: z.enum(['incoming', 'outgoing', 'all']).default('incoming'),
  status: z.enum(['PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED']).default('PENDING'),
});
export type TransferListQuery = z.output<typeof transferListQuerySchema>;

export const spareHoldSchema = z.object({
  part: z.string().trim().min(2, 'Enter the part needed').max(200),
  /** Catalogue part, when known: the store sees it as a "not available" request and can issue it on arrival. */
  partId: z.uuid().nullish(),
  note: optionalText(500),
});
export type SpareHoldInput = z.input<typeof spareHoldSchema>;
export type SpareHoldData = z.output<typeof spareHoldSchema>;

export const spareReceivedSchema = z.object({ note: optionalText(500) });

export const rwrSchema = z.object({
  reason: z.enum(RWR_REASONS, 'Select a reason'),
  note: z.string().trim().min(5, 'Explain why the phone is returned unrepaired').max(1000),
});
export type RwrInput = z.input<typeof rwrSchema>;
export type RwrData = z.output<typeof rwrSchema>;

export const sendToL4Schema = z.object({
  toBranchId: z.uuid('Select the main office'),
  reason: optionalText(500),
});
export type SendToL4Data = z.output<typeof sendToL4Schema>;

export const movementNoteSchema = z.object({ note: optionalText(500) });

export const movementListQuerySchemaL4 = z.object({
  /** incoming = to receive at my branch · outgoing = sent by my branch, not yet received · all = history */
  view: z.enum(['incoming', 'outgoing', 'all']).default('incoming'),
  branchId: z.uuid().optional(),
});
export type L4MovementListQuery = z.output<typeof movementListQuerySchemaL4>;

export type JobMovementDto = {
  id: string;
  direction: 'TO_L4' | 'TO_BRANCH';
  from: { id: string; code: string; name: string };
  to: { id: string; code: string; name: string };
  reason: string | null;
  sentBy: string;
  sentAt: string;
  receivedBy: string | null;
  receivedAt: string | null;
  receiveNote: string | null;
  job?: { id: string; jobNumber: string; device: string; status: JobStatus; customer: string };
};

export type TransferDto = {
  id: string;
  job: { id: string; jobNumber: string; device: string; status: JobStatus };
  from: { id: string; name: string };
  to: { id: string; name: string };
  reason: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED';
  responseNote: string | null;
  heldSince: string;
  createdAt: string;
  respondedAt: string | null;
};

// ─── Admin / counter actions ────────────────────────────────────────────────

export const jobCancelSchema = z.object({
  reason: z.string().trim().min(3, 'Why is the job cancelled?').max(300),
  /** Required when the customer has paid an advance: how it is returned. */
  refundMode: z.enum(PAYMENT_MODES).nullish(),
  refundSplit: paymentSplitSchema,
  /** Required when a loaner phone is still with the customer: confirms it is back. */
  loanerReturned: z.boolean().optional(),
});
export type JobCancelData = z.output<typeof jobCancelSchema>;

/** Engineers' open statuses in which an Admin / Branch Manager may move the job to another engineer directly. */
export const ADMIN_REASSIGNABLE_STATUSES: readonly JobStatus[] = ['RECEIVED', 'ASSIGNED', 'AWAITING_APPROVAL', 'IN_REPAIR', 'REPAIRED', 'TESTING', 'SPARE_PENDING', 'CUSTOMER_REJECTED'];

/** Extra payment before delivery (on top of the intake advance). */
export const jobPaymentSchema = z.object({
  amount: z.coerce.number('Enter amount').min(1, 'Enter amount').max(10_000_000).multipleOf(0.01, 'Max 2 decimal places'),
  mode: z.enum(PAYMENT_MODES),
  reference: optionalText(60),
  split: paymentSplitSchema,
});
export type JobPaymentData = z.output<typeof jobPaymentSchema>;

/**
 * CCO / Branch Manager sets the job's total and the advance at any time before delivery.
 * Total: before diagnosis the intake estimate; after it, the repair (non-part) line is adjusted.
 * Advance: the net amount received so far — raising it records an advance, lowering it records a refund.
 */
export const jobAmountsSchema = z
  .object({
    totalAmount: z.coerce.number('Enter a valid amount').min(0).max(10_000_000).multipleOf(0.01, 'Max 2 decimal places').nullish(),
    advance: z.coerce.number('Enter a valid amount').min(0).max(10_000_000).multipleOf(0.01, 'Max 2 decimal places').optional(),
    mode: z.enum(PAYMENT_MODES).default('CASH'),
    reference: optionalText(60),
    split: paymentSplitSchema,
  })
  .refine((v) => v.totalAmount !== undefined || v.advance !== undefined, 'Nothing to update');
export type JobAmountsInput = z.input<typeof jobAmountsSchema>;
export type JobAmountsData = z.output<typeof jobAmountsSchema>;

/** Engineer's repair / testing notes. Testing date is set when a testing remark is first saved. */
export const repairNotesSchema = z
  .object({ repairRemark: optionalText(1000), testingRemark: optionalText(1000) })
  .refine((v) => v.repairRemark !== undefined || v.testingRemark !== undefined, 'Nothing to update');
export type RepairNotesData = z.output<typeof repairNotesSchema>;

export const unassignSchema = z.object({ note: optionalText(300) });

/** Start a job sheet again ("repeat repair"): a new linked job that goes straight to the engineer's diagnosis. */
export const repeatRepairSchema = z.object({
  /** Omitted → the same engineer who worked on the earlier job. */
  engineerId: z.uuid('Assign an engineer').nullish(),
  note: optionalText(500),
});
export type RepeatRepairData = z.output<typeof repeatRepairSchema>;

export const customerLookupQuerySchema = z.object({ phone: mobileNumber });

export const photoUploadSchema = z.object({ kind: z.enum(['CUSTOMER', 'ID_PROOF', 'DEVICE', 'PHYSICAL_CONDITION']) });

/** Update IMEI / serial later (e.g. once a dead phone powers on). */
export const jobDeviceUpdateSchema = z
  .object({ imei: imeiField, imei2: imeiField, serialNumber: serialField })
  .refine((v) => v.imei !== undefined || v.imei2 !== undefined || v.serialNumber !== undefined, 'Nothing to update');
export type JobDeviceUpdateInput = z.input<typeof jobDeviceUpdateSchema>;
export type JobDeviceUpdateData = z.output<typeof jobDeviceUpdateSchema>;

// ─── DTOs ───────────────────────────────────────────────────────────────────

export type CustomerDto = {
  id: string;
  name: string;
  phone: string;
  city: string | null;
  state: string | null;
  district: string | null;
  village: string | null;
  altPhone: string | null;
  email: string | null;
  address: string | null;
};

export type JobListItemDto = {
  id: string;
  jobNumber: string;
  status: JobStatus;
  pendingWith: string;
  createdAt: string;
  dueAt: string | null;
  customer: { name: string; phone: string };
  device: string; // "Samsung Galaxy S24"
  imei: string | null;
  faults: string[];
  branch: { id: string; code: string; name: string };
  assignedEngineer: { id: string; name: string; username: string } | null;
  assignedAt: string | null;
  quotedAmount: number | null;
  /** Engineer chain, e.g. "Ankit → Rakesh" (Entry Master transfer details). */
  assignmentChain: string;
  sparePart: string | null;
  hasPendingTransfer: boolean;
  currentBranch: { id: string; code: string };
  location: JobLocation;
  /** Customer's gaon. */
  village: string | null;
  /** Net amount received so far (advances − refunds). */
  paid: number;
  /** Bill total: invoice if delivered, else engineer estimate, else intake estimate (0 if unknown). */
  totalAmount: number;
  /** totalAmount − paid (negative = refund due). */
  balance: number;
  city: string | null;
  serialNumber: string | null;
  remark: string | null;
  retailer: string | null;
  customerType: JobCustomerType;
  deviceCount: number;
  inwardBy: string | null;
  repairedAt: string | null;
  readyAt: string | null;
  deliveredAt: string | null;
  deliveryNote: string | null;
  hasInvoice: boolean;
  /** Why the job is waiting for the Branch Manager (RWR note or cancellation reason), else null. */
  approvalReason: string | null;
  /** Job number this one repeats ("repeat repair"), if any. */
  repeatOf: string | null;
};

export type JobPhotoDto = { id: string; kind: PhotoKind; createdAt: string };

export type JobDeviceDto = {
  id: string;
  jobType: 'MOBILE' | 'ACCESSORY';
  accessoryName: string | null;
  brand: { id: string; name: string } | null;
  model: { id: string; name: string } | null;
  manualBrand: string | null;
  manualModel: string | null;
  manualFault: string | null;
  imei: string | null;
  imei2: string | null;
  serialNumber: string | null;
  color: string | null;
  customerComplaint: string | null;
  accessories: string[];
  accessoriesOther: string | null;
  conditionNotes: string | null;
  physicalConditionRemark: string | null;
  faults: { id: string; name: string; priceLabel: string | null; price: number | null }[];
};

export type JobQuotedPartDto = {
  id: string;
  partId: string;
  code: string;
  name: string;
  color: string | null;
  quantity: number;
  unitPrice: number;
  /** Stock now at the branch that has the phone. */
  stock: number;
};

/** Loaner phone lent to the customer for this job. */
export type LoanerPhoneDto = { brand: string; model: string; returnedAt: string | null };

export type JobDto = {
  /** Set while a cancellation waits for the Branch Manager (reason is in cancelReason). */
  cancelRequest: { at: string; by: string | null; refundMode: PaymentMode | null; refundSplit: { mode: PaymentMode; amount: number }[] | null } | null;
  loaner: LoanerPhoneDto | null;
  id: string;
  jobNumber: string;
  status: JobStatus;
  createdAt: string;
  dueAt: string | null;
  branch: { id: string; code: string; name: string; address: string | null; phone: string | null };
  customer: CustomerDto;
  customerType: JobCustomerType;
  devices: JobDeviceDto[];
  jobType: 'MOBILE' | 'ACCESSORY';
  accessoryName: string | null;
  brand: { id: string; name: string } | null;
  model: { id: string; name: string } | null;
  manualBrand: string | null;
  manualModel: string | null;
  manualFault: string | null;
  imei: string | null;
  imei2: string | null;
  serialNumber: string | null;
  color: string | null;
  faults: { id: string; name: string; priceLabel: string | null; price: number | null }[];
  estimatedAmount: number | null;
  payments: { id: string; kind: 'ADVANCE' | 'FINAL' | 'REFUND'; mode: PaymentMode; amount: number; reference: string | null; createdAt: string }[];
  customerComplaint: string | null;
  accessories: string[];
  accessoriesOther: string | null;
  conditionNotes: string | null;
  physicalConditionRemark: string | null;
  createdBy: { id: string; name: string };
  assignedEngineer: { id: string; name: string } | null;
  assignedAt: string | null;
  diagnosisNotes: string | null;
  diagnosisFindings: { id: string; label: string }[];
  diagnosedAt: string | null;
  quotedAmount: number | null;
  approvedAmount: number | null;
  approvedAt: string | null;
  approvedBy: { id: string; name: string } | null;
  customerResponse: string | null;
  deadRiskRequested: boolean;
  deadRiskNote: string | null;
  deadRiskApprovedAt: string | null;
  deadRiskApprovedBy: { id: string; name: string } | null;
  repairedAt: string | null;
  readyAt: string | null;
  currentBranch: { id: string; code: string; name: string; type: 'SERVICE_CENTER' | 'MAIN_OFFICE' | 'CENTRAL_STORE' };
  retailer: string | null;
  inwardBy: { id: string; name: string } | null;
  phoneDamaged: boolean;
  warranty: WarrantyStatus | null;
  /** Decrypted unlock code — only sent to counter staff and the assigned engineer. */
  devicePassword: string | null;
  repairRemark: string | null;
  testingRemark: string | null;
  testingAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  totalAmount: number;
  paidAmount: number;
  balance: number;
  statusHistory: { id: string; from: JobStatus | null; to: JobStatus; engineer: string | null; by: string | null; remark: string | null; at: string }[];
  assignments: { id: string; engineer: { id: string; name: string }; assignedBy: string | null; assignedAt: string; endedAt: string | null; endReason: string | null; note: string | null }[];
  location: JobLocation;
  movements: JobMovementDto[];
  deliveredAt: string | null;
  deliveredTo: string | null;
  deliveryNote: string | null;
  deliveredBy: { id: string; name: string } | null;
  invoice: { id: string; invoiceNumber: string; total: number } | null;
  sparePart: string | null;
  spareRequestedAt: string | null;
  spareAvailableAt: string | null;
  spareAvailableNote: string | null;
  rwrReason: RwrReason | null;
  rwrNote: string | null;
  rwrAt: string | null;
  warrantyPeriod: string | null;
  warrantyTerms: string | null;
  pendingTransfer: { id: string; from: { id: string; name: string }; to: { id: string; name: string }; reason: string; createdAt: string } | null;
  parts: JobPartDto[];
  estimateLines: {
    id: string;
    fault: { id: string; name: string } | null;
    part: { id: string; code: string; name: string } | null;
    description: string | null;
    priceLabel: string | null;
    warranty: string | null;
    amount: number;
  }[];
  estimateOptions: JobEstimateOptionDto[];
  /** Parts picked for the model on the job sheet (a quote; stock is the job's current branch, live). */
  quotedParts: JobQuotedPartDto[];
  photos: JobPhotoDto[];
  /** Earlier job sheet this one repeats, and later repeats of this one. */
  repeatOf: { id: string; jobNumber: string } | null;
  repeats: { id: string; jobNumber: string; status: JobStatus }[];
};

export const jobTrendQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(60).default(14),
  branchId: z.uuid().optional(),
});

/** Daily counts (business days, oldest first) for the dashboard trend chart. */
export type JobTrendDto = { date: string; received: number; delivered: number }[];

export type EngineerWorkloadDto = { id: string; name: string; phone: string | null; openJobs: number };

/** Job counts by status within the caller's scope (engineers: their own jobs). */
export type JobStatsDto = {
  byStatus: Record<JobStatus, number>;
  total: number;
  /** Engineer transfers: pending (in or out), accepted by me today, or devices travelling to L4. */
  transferJobs: number;
  /** This branch's jobs currently at / travelling to or from the main office. */
  atL4: number;
  /** Same counts limited to jobs worked on (updated) today. */
  today: { byStatus: Record<JobStatus, number>; total: number };
  /** Jobs received today (createdAt), used by the branch dashboard. */
  receivedToday: number;
  /** Open repeat repairs (RR): job sheets started again from an earlier one. */
  repeatRepairs: number;
};

export type JobHistoryEntryDto = {
  id: string;
  action: string;
  createdAt: string;
  actor: { id: string; name: string } | null;
  metadata: unknown;
};

// ─── Bulk actions (Job Master) ──────────────────────────────────────────────

export const BULK_JOB_ACTIONS = ['assign', 'unassign', 'status', 'cancel', 'delete'] as const;
export type BulkJobAction = (typeof BULK_JOB_ACTIONS)[number];
export const BULK_JOB_ACTION_LABELS: Record<BulkJobAction, string> = {
  assign: 'Assign engineer',
  unassign: 'Take back from engineer',
  status: 'Change status',
  cancel: 'Cancel jobs',
  delete: 'Delete permanently',
};
/** Who may run each bulk action. Delete is Super Admin only; per-job rules still apply in the services. */
export const BULK_JOB_ACTION_ROLES: Record<BulkJobAction, readonly Role[]> = {
  assign: ['BRANCH_MANAGER', 'CCO'],
  // Every job must stay with an engineer, so taking jobs back without reassigning is no longer offered.
  unassign: [],
  status: ['SUPER_ADMIN', 'BRANCH_MANAGER'],
  cancel: ['SUPER_ADMIN', 'BRANCH_MANAGER', 'CCO'],
  delete: ['SUPER_ADMIN'],
};
export const BULK_JOB_MAX = 100;

const bulkIds = z.array(z.uuid()).min(1, 'Select at least one job').max(BULK_JOB_MAX, `At most ${BULK_JOB_MAX} jobs at a time`);
export const bulkJobActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('assign'), jobIds: bulkIds, engineerId: z.uuid('Select an engineer') }),
  z.object({ action: z.literal('unassign'), jobIds: bulkIds, note: optionalText(300) }),
  z.object({ action: z.literal('status'), jobIds: bulkIds, status: z.enum(JOB_STATUSES), note: optionalText(500) }),
  z.object({ action: z.literal('cancel'), jobIds: bulkIds, reason: z.string().trim().min(3, 'Why are the jobs cancelled?').max(300), refundMode: z.enum(PAYMENT_MODES).nullish() }),
  z.object({ action: z.literal('delete'), jobIds: bulkIds }),
]);
export type BulkJobActionInput = z.input<typeof bulkJobActionSchema>;
export type BulkJobActionData = z.output<typeof bulkJobActionSchema>;
export type BulkJobResultDto = { results: { jobId: string; ok: boolean; error?: string }[]; succeeded: number; failed: number };

// ─── L4 transfer requests (engineer asks, Branch Manager decides) ───────────

export const L4_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type L4RequestStatus = (typeof L4_REQUEST_STATUSES)[number];
/** Who may approve or reject an engineer's L4 request. */
export const L4_APPROVER_ROLES: readonly Role[] = [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER];

export const l4RequestListQuerySchema = z.object({
  status: z.enum(L4_REQUEST_STATUSES).optional(),
  branchId: z.uuid().optional(),
});
export type L4RequestListQuery = z.output<typeof l4RequestListQuerySchema>;

export type L4RequestDto = {
  id: string;
  status: L4RequestStatus;
  reason: string | null;
  requestedBy: string;
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  to: { id: string; code: string; name: string };
  job: {
    id: string;
    jobNumber: string;
    device: string;
    imei: string | null;
    customer: string;
    status: JobStatus;
    loginDate: string;
    engineer: string | null;
    diagnosis: string | null;
    branchCode: string;
  };
};
