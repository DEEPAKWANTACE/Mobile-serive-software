import { z } from 'zod';
import { ROLES, type Role } from '../roles.js';

/**
 * What each role sees and may do in Sales & Trading. The Super Admin ticks it in Sales Role Settings; the menus, pages
 * and the API all read the same answer. The Super Admin always has everything.
 */

const { SUPER_ADMIN, BRANCH_MANAGER: BM, CCO, ACCOUNTS: ACC, CENTRAL_STOREKEEPER: CS, SALES_OPERATOR: OP } = ROLES;
/** Roles that work in Sales and can be configured. */
export const SALES_CONFIG_ROLES = [BM, CCO, OP, ACC, CS] as const;
export type SalesConfigRole = (typeof SALES_CONFIG_ROLES)[number];
/** Everyone who may see the Sales & Trading panel at all. */
export const SALES_ROLES: readonly Role[] = [SUPER_ADMIN, ...SALES_CONFIG_ROLES];
/** Enter the branch's GSTIN, which is needed before anything in Sales can be changed. Fixed, so a branch can always start. */
export const SALES_GSTIN_ROLES: readonly Role[] = [SUPER_ADMIN, BM, CCO];

type Definition = {
  group: 'Pages' | 'Actions' | 'Figures';
  label: string;
  hint?: string;
  defaults: readonly SalesConfigRole[];
  /** Roles it can be given to. Bills and money belong to a branch; purchases belong to the Main Store. */
  roles: readonly SalesConfigRole[];
  /** Works only together with this one. */
  needs?: string;
};
const ALL = SALES_CONFIG_ROLES;
const BRANCH = [BM, CCO, OP, ACC] as const;

const define = <K extends string>(d: Record<K, Definition>) => d;
export const SALES_PERMISSIONS = define({
  dashboard: { group: 'Pages', label: 'Sales Dashboard', defaults: ALL, roles: ALL },
  billing: { group: 'Pages', label: 'Sales Billing', hint: 'Make bills and receive balance payments', defaults: [BM, CCO, OP], roles: BRANCH },
  invoices: { group: 'Pages', label: 'Sales Invoices', defaults: BRANCH, roles: BRANCH },
  returns: { group: 'Pages', label: 'Returns & Credit', defaults: BRANCH, roles: BRANCH },
  cash: { group: 'Pages', label: 'Sales Cash Book', defaults: BRANCH, roles: BRANCH },
  stock: { group: 'Pages', label: 'Products & Stock', defaults: ALL, roles: ALL },
  purchases: { group: 'Pages', label: 'Sales Purchase Entry', hint: 'Main Store only', defaults: [CS], roles: [CS] },
  suppliers: { group: 'Pages', label: 'Suppliers', hint: 'Main Store only', defaults: [CS], roles: [CS] },
  transfers: { group: 'Pages', label: 'Send / Receive Stock', defaults: ALL, roles: ALL },
  ledger: { group: 'Pages', label: 'Sales Stock Ledger', defaults: ALL, roles: ALL },
  reports: { group: 'Pages', label: 'Sales Reports', defaults: ALL, roles: ALL },
  settings: { group: 'Pages', label: 'Sales Settings', hint: 'Invoice details and counter rules of the own branch', defaults: [BM], roles: BRANCH },
  history: { group: 'Pages', label: 'Change History', defaults: [BM], roles: BRANCH },
  masters: { group: 'Pages', label: 'Sales Masters', hint: 'Change the dropdown lists for all branches', defaults: [], roles: ALL },

  cancelInvoice: { group: 'Actions', label: 'Cancel an invoice', defaults: [BM], roles: BRANCH, needs: 'invoices' },
  takeReturn: { group: 'Actions', label: 'Take a return or exchange', hint: 'A branch can also switch it off for its counter', defaults: [BM, CCO, OP], roles: BRANCH, needs: 'invoices' },
  overrideLimit: { group: 'Actions', label: 'Go beyond the counter limits', hint: 'Any rate and discount, and returns when the counter may not', defaults: [BM], roles: BRANCH },
  addExpense: { group: 'Actions', label: 'Add an expense', defaults: BRANCH, roles: BRANCH, needs: 'cash' },
  removeExpense: { group: 'Actions', label: 'Remove an expense', defaults: [BM, ACC], roles: BRANCH, needs: 'cash' },
  closeDay: { group: 'Actions', label: 'Close the day', defaults: BRANCH, roles: BRANCH, needs: 'cash' },
  reopenDay: { group: 'Actions', label: 'Close a day again', hint: 'Correct a day that is already closed', defaults: [BM], roles: BRANCH, needs: 'closeDay' },
  manageProducts: { group: 'Actions', label: 'Add and edit products', hint: 'Products and subcategories are shared by all branches', defaults: [CS], roles: ALL, needs: 'stock' },
  adjustStock: { group: 'Actions', label: 'Adjust stock and phone rates', hint: 'Also opening stock', defaults: [BM, CS], roles: ALL, needs: 'stock' },
  sendStock: { group: 'Actions', label: 'Send stock', defaults: [BM, CS], roles: ALL, needs: 'transfers' },
  receiveStock: { group: 'Actions', label: 'Receive stock', defaults: [BM, CCO, OP, CS], roles: ALL, needs: 'transfers' },

  salesFigures: { group: 'Figures', label: 'Sales totals', hint: 'Sales, collection and balance due on the Dashboard and in Reports', defaults: BRANCH, roles: BRANCH },
  cost: { group: 'Figures', label: 'Purchase rates', defaults: [BM, ACC, CS], roles: ALL },
  profit: { group: 'Figures', label: 'Gross profit', hint: 'Shows the cost of goods sold too', defaults: [BM, ACC], roles: BRANCH },
});
export type SalesPermission = keyof typeof SALES_PERMISSIONS;
export const SALES_PERMISSION_KEYS = Object.keys(SALES_PERMISSIONS) as SalesPermission[];

export type SalesAccess = Record<SalesConfigRole, SalesPermission[]>;
/** Saved form. `known` = permissions that existed then: one added later starts from its default. */
export type SalesAccessSaved = { roles: Partial<SalesAccess>; known: string[] };

/** Only what the role can be given, and nothing whose page is off. */
export function cleanSalesAccess(role: SalesConfigRole, keys: Iterable<SalesPermission>): SalesPermission[] {
  const on = new Set([...keys].filter((k) => SALES_PERMISSIONS[k].roles.includes(role)));
  const works = (k: SalesPermission): boolean => on.has(k) && (!SALES_PERMISSIONS[k].needs || works(SALES_PERMISSIONS[k].needs as SalesPermission));
  return SALES_PERMISSION_KEYS.filter(works);
}

export function salesAccessFor(role: Role, saved?: SalesAccessSaved | null): SalesPermission[] {
  if (role === SUPER_ADMIN) return SALES_PERMISSION_KEYS;
  const own = SALES_CONFIG_ROLES.find((r) => r === role);
  if (!own) return [];
  const chosen = saved?.roles[own];
  return cleanSalesAccess(own, SALES_PERMISSION_KEYS.filter((k) => (chosen && saved.known.includes(k) ? chosen.includes(k) : SALES_PERMISSIONS[k].defaults.includes(own))));
}
export const salesAccessMatrix = (saved?: SalesAccessSaved | null) => Object.fromEntries(SALES_CONFIG_ROLES.map((r) => [r, salesAccessFor(r, saved)])) as SalesAccess;

const keys = z.array(z.enum(SALES_PERMISSION_KEYS as [SalesPermission, ...SalesPermission[]]));
export const salesAccessSchema = z.object({ [BM]: keys, [CCO]: keys, [OP]: keys, [ACC]: keys, [CS]: keys });

// ─── Masters: the lists behind the Sales dropdowns ──────────────────────────

export const SALES_OPTION_TYPES = {
  BRAND: { label: 'Brands', one: 'brand', hint: 'Product form and old phones taken in' },
  MODEL: { label: 'Models', one: 'model', hint: 'Models of each brand' },
  COLOUR: { label: 'Colours', one: 'colour', hint: 'Product form' },
  WARRANTY: { label: 'Warranty', one: 'warranty', hint: 'Product form and billing' },
  BOX_CONTENT: { label: 'Box contents', one: 'item', hint: 'Handed over with a phone; printed on the invoice' },
  FINANCE: { label: 'Finance companies', one: 'finance company', hint: 'EMI / Finance payments' },
  EXPENSE: { label: 'Expense categories', one: 'category', hint: 'Sales Cash Book' },
  RETURN_REASON: { label: 'Return reasons', one: 'reason', hint: 'Return / exchange' },
  CANCEL_REASON: { label: 'Cancel reasons', one: 'reason', hint: 'Cancelling an invoice' },
  STOCK_REASON: { label: 'Stock reasons', one: 'reason', hint: 'Adjusting stock' },
} as const;
export type SalesOptionType = keyof typeof SALES_OPTION_TYPES;
const optionName = z.string().trim().min(2, 'Enter a name').max(60);
export const salesOptionCreateSchema = z
  .object({ type: z.enum(Object.keys(SALES_OPTION_TYPES) as [SalesOptionType, ...SalesOptionType[]]), parent: z.string().trim().max(60).default(''), name: optionName })
  .refine((v) => (v.type === 'MODEL') === !!v.parent, { message: 'Select the brand', path: ['parent'] });
export type SalesOptionCreate = z.output<typeof salesOptionCreateSchema>;
export const salesOptionUpdateSchema = z.object({ name: optionName, isActive: z.boolean() }).partial();
export type SalesOptionUpdate = z.output<typeof salesOptionUpdateSchema>;
/** `parent` = the brand of a model, else "". `used` = products that have it (brands, models, colours). */
export type SalesOptionDto = { id: string; type: SalesOptionType; parent: string; name: string; isActive: boolean; used: number | null };
