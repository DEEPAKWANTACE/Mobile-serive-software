import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import {
  idParamSchema,
  mobileNumber,
  SALES_ROLES,
  salesAccessSchema,
  salesAdjustSchema,
  salesBillingSearchSchema,
  salesBranchSettingsSchema,
  salesCancelSchema,
  salesCashQuerySchema,
  salesCategoryCreateSchema,
  salesCategoryUpdateSchema,
  salesClosingSchema,
  salesCollectSchema,
  salesExpenseSchema,
  salesGstinSchema,
  salesImportSchema,
  salesInvoiceQuerySchema,
  salesInvoiceSchema,
  salesLedgerQuerySchema,
  salesOptionCreateSchema,
  salesOptionUpdateSchema,
  salesProductCreateSchema,
  salesProductQuerySchema,
  salesProductUpdateSchema,
  salesPurchaseQuerySchema,
  salesPurchaseSchema,
  salesReasonSchema,
  salesReportQuerySchema,
  salesReturnQuerySchema,
  salesReturnSchema,
  salesSettingsUpdateSchema,
  salesSubcategorySchema,
  salesSubcategoryUpdateSchema,
  salesSupplierPaymentSchema,
  salesSupplierSchema,
  salesSupplierUpdateSchema,
  salesTransferQuerySchema,
  salesTransferSchema,
  salesUnitPriceSchema,
  salesUnitQuerySchema,
  type SalesPermission,
} from '@msm/shared';
import { HttpError } from '../../lib/http-error.ts';
import { actorOf } from '../../lib/request-context.ts';
import { authorize } from '../../middleware/authorize.ts';
import { validate } from '../../middleware/validate.ts';
import * as access from './access.service.ts';
import * as billing from './billing.service.ts';
import * as cash from './cash.service.ts';
import type { Actor } from './core.ts';
import * as categories from './categories.service.ts';
import * as options from './options.service.ts';
import * as products from './products.service.ts';
import * as purchases from './purchase.service.ts';
import * as reports from './reports.service.ts';
import * as settings from './settings.service.ts';
import * as stock from './stock.service.ts';

/** Sales & Trading department. Branch scope and finer permissions are enforced in the services. */
export const salesRoutes = Router();
salesRoutes.use(authorize(...SALES_ROLES));
salesRoutes.use(async (req, res, next) => {
  res.locals.salesCan = await access.accessOf(actorOf(req).role);
  next();
});
/** Page or action someone needs, as ticked in Sales Role Settings; one of several is enough. */
const need =
  (...keys: SalesPermission[]): RequestHandler =>
  (_req, res, next) => {
    if (!keys.some((k) => (res.locals.salesCan as Actor['can']).has(k))) throw HttpError.forbidden('Your role does not have access to this');
    next();
  };
/** Until the branch's GSTIN is entered, only the settings can be changed. The Super Admin names the branch in the request. */
salesRoutes.use(async (req, _res, next) => {
  if (req.method !== 'GET' && !/^\/(settings|access|options|categories)/.test(req.path)) {
    const branchId = actorOf(req).branchId ?? z.uuid().safeParse(req.body?.branchId ?? req.body?.fromBranchId).data;
    if (branchId) await settings.assertGstin(branchId);
  }
  next();
});

type Context = { actor: Actor; id: string; query: never; body: never; req: Request };
/** Runs a service call and sends its result (204 when there is none). */
const run =
  (fn: (c: Context) => Promise<unknown>, status = 200): RequestHandler =>
  async (req: Request, res: Response) => {
    const result = await fn({ actor: { ...actorOf(req), can: res.locals.salesCan as Actor['can'] }, id: req.params.id as string, query: res.locals.query as never, body: req.body as never, req });
    if (result === undefined) res.status(204).end();
    else res.status(status).json(result);
  };
const id = { params: idParamSchema };
const branchQuery = z.object({ branchId: z.uuid().optional() });


salesRoutes.get('/dashboard', need('dashboard'), validate({ query: branchQuery }), run(({ actor, query }) => reports.dashboard(actor, (query as z.output<typeof branchQuery>).branchId)));

// Products
salesRoutes.get('/products', need('stock', 'transfers', 'ledger', 'reports', 'purchases'), validate({ query: salesProductQuerySchema }), run(({ query, actor }) => products.listProducts(query, actor)));
salesRoutes.get('/products/names', run(() => products.listNames()));
salesRoutes.post('/products', need('manageProducts'), validate({ body: salesProductCreateSchema }), run(({ body, actor }) => products.createProduct(body, actor), 201));
salesRoutes.patch('/products/:id', need('manageProducts'), validate({ ...id, body: salesProductUpdateSchema }), run(({ id, body, actor }) => products.updateProduct(id, body, actor)));
salesRoutes.get('/subcategories', run(() => products.listSubcategories()));
salesRoutes.post('/subcategories', need('manageProducts'), validate({ body: salesSubcategorySchema }), run(({ body, actor }) => products.createSubcategory(body, actor), 201));
salesRoutes.patch('/subcategories/:id', need('manageProducts'), validate({ ...id, body: salesSubcategoryUpdateSchema }), run(({ id, body, actor }) => products.updateSubcategory(id, body, actor)));

// Stock
salesRoutes.get('/units', need('stock', 'transfers'), validate({ query: salesUnitQuerySchema }), run(({ query, actor }) => stock.listUnits(query, actor)));
salesRoutes.patch('/units/:id', need('adjustStock'), validate({ ...id, body: salesUnitPriceSchema }), run(({ id, body, actor }) => stock.setUnitPrice(id, (body as z.output<typeof salesUnitPriceSchema>).sellingPrice, actor)));
salesRoutes.post('/stock/adjust', need('adjustStock'), validate({ body: salesAdjustSchema }), run(({ body, actor }) => stock.adjust(body, actor)));
salesRoutes.post('/stock/import', need('adjustStock'), validate({ body: salesImportSchema }), run(({ body, actor }) => products.importStock(body, actor)));
salesRoutes.get('/ledger', need('ledger'), validate({ query: salesLedgerQuerySchema }), run(({ query, actor }) => stock.ledger(query, actor)));
salesRoutes.get('/transfers', need('transfers'), validate({ query: salesTransferQuerySchema }), run(({ query, actor }) => stock.listTransfers(query, actor)));
salesRoutes.post('/transfers', need('sendStock'), validate({ body: salesTransferSchema }), run(({ body, actor }) => stock.sendTransfer(body, actor), 201));
salesRoutes.post('/transfers/:id/receive', need('receiveStock'), validate(id), run(({ id, actor }) => stock.receiveTransfer(id, actor)));
salesRoutes.post('/transfers/:id/cancel', need('sendStock'), validate(id), run(({ id, actor }) => stock.cancelTransfer(id, actor)));

// Purchases and suppliers
salesRoutes.get('/suppliers', need('suppliers', 'purchases'), run(() => purchases.listSuppliers()));
salesRoutes.post('/suppliers', need('suppliers', 'purchases'), validate({ body: salesSupplierSchema }), run(({ body, actor }) => purchases.createSupplier(body, actor), 201));
salesRoutes.patch('/suppliers/:id', need('suppliers'), validate({ ...id, body: salesSupplierUpdateSchema }), run(({ id, body, actor }) => purchases.updateSupplier(id, body, actor)));
salesRoutes.get('/suppliers/:id/ledger', need('suppliers'), validate(id), run(({ id }) => purchases.supplierLedger(id)));
salesRoutes.post('/suppliers/:id/payments', need('suppliers'), validate({ ...id, body: salesSupplierPaymentSchema }), run(({ id, body, actor }) => purchases.paySupplier(id, body, actor)));
salesRoutes.get('/purchases', need('purchases'), validate({ query: salesPurchaseQuerySchema }), run(({ query, actor }) => purchases.listPurchases(query, actor)));
salesRoutes.post('/purchases', need('purchases'), validate({ body: salesPurchaseSchema }), run(({ body, actor }) => purchases.createPurchase(body, actor), 201));
salesRoutes.post('/purchases/:id/cancel', need('purchases'), validate({ ...id, body: salesReasonSchema }), run(({ id, body, actor }) => purchases.cancelPurchase(id, (body as z.output<typeof salesReasonSchema>).reason, actor)));

// Billing
salesRoutes.get('/billing/products', need('billing'), validate({ query: salesBillingSearchSchema }), run(({ query, actor }) => billing.searchForBilling(query, actor)));
const customerQuery = z.object({ phone: mobileNumber, branchId: z.uuid().optional() });
salesRoutes.get('/billing/customer', need('billing'), validate({ query: customerQuery }), run(({ query, actor }) => {
  const q = query as z.output<typeof customerQuery>;
  return billing.findCustomer(q.phone, actor, q.branchId);
}));
salesRoutes.get('/invoices', need('invoices'), validate({ query: salesInvoiceQuerySchema }), run(({ query, actor }) => billing.listInvoices(query, actor)));
salesRoutes.post('/invoices', need('billing'), validate({ body: salesInvoiceSchema }), run(({ body, actor }) => billing.createInvoice(body, actor), 201));
salesRoutes.get('/invoices/:id', need('invoices', 'billing', 'returns', 'cash'), validate(id), run(({ id, actor }) => billing.getInvoice(id, actor)));
salesRoutes.post('/invoices/:id/payments', need('billing'), validate({ ...id, body: salesCollectSchema }), run(({ id, body, actor }) => billing.collect(id, (body as z.output<typeof salesCollectSchema>).payments, actor)));
salesRoutes.post('/invoices/:id/cancel', need('cancelInvoice'), validate({ ...id, body: salesCancelSchema }), run(({ id, body, actor }) => billing.cancelInvoice(id, body, actor)));
salesRoutes.post('/invoices/:id/returns', need('takeReturn'), validate({ ...id, body: salesReturnSchema }), run(({ id, body, actor }) => billing.returnGoods(id, body, actor), 201));
salesRoutes.get('/returns', need('returns'), validate({ query: salesReturnQuerySchema }), run(({ query, actor }) => billing.listReturns(query, actor)));

// Cash book
salesRoutes.get('/cash-book', need('cash'), validate({ query: salesCashQuerySchema }), run(({ query, actor }) => cash.cashBook(query, actor)));
salesRoutes.post('/expenses', need('addExpense'), validate({ body: salesExpenseSchema }), run(({ body, actor }) => cash.addExpense(body, actor)));
salesRoutes.post('/expenses/:id/void', need('removeExpense'), validate({ ...id, body: salesReasonSchema }), run(({ id, body, actor }) => cash.voidExpense(id, (body as z.output<typeof salesReasonSchema>).reason, actor)));
salesRoutes.post('/day-closing', need('closeDay'), validate({ body: salesClosingSchema }), run(({ body, actor }) => cash.closeDay(body, actor)));

// Reports, settings, history
salesRoutes.get('/reports/:key', need('reports'), validate({ query: salesReportQuerySchema }), run(({ req, query, actor }) => reports.report(req.params.key as string, query, actor)));
salesRoutes.get('/settings', validate({ query: branchQuery }), run(({ actor, query }) => settings.getSettings(actor, (query as z.output<typeof branchQuery>).branchId)));
salesRoutes.put('/settings', validate({ body: salesSettingsUpdateSchema }), run(({ body, actor }) => settings.updateSettings(body, actor)));
salesRoutes.put('/settings/gstin', validate({ body: salesGstinSchema }), run(({ body, actor }) => settings.setGstin(body, actor)));
salesRoutes.put('/settings/branch', need('settings'), validate({ body: salesBranchSettingsSchema }), run(({ body, actor }) => settings.updateBranchSettings(body, actor)));
salesRoutes.get('/audit', need('history'), validate({ query: salesReturnQuerySchema }), run(({ query, actor }) => reports.auditHistory(query, actor)));

// Role settings and masters (dropdown lists)
salesRoutes.get('/branches', run(({ actor }) => reports.branchOverview(actor)));
salesRoutes.get('/access', run(async ({ actor }) => ({ can: [...actor.can] })));
salesRoutes.get('/access/roles', run(({ actor }) => access.getAccess(actor)));
salesRoutes.put('/access/roles', validate({ body: salesAccessSchema }), run(({ body, actor }) => access.updateAccess(body, actor)));
const categoryParam = { params: z.object({ key: z.string().max(40) }) };
const keyOf = (req: Request) => req.params.key as string;
salesRoutes.get('/categories', run(() => categories.listCategories()));
salesRoutes.post('/categories', need('masters'), validate({ body: salesCategoryCreateSchema }), run(({ body, actor }) => categories.createCategory(body, actor), 201));
salesRoutes.patch('/categories/:key', need('masters'), validate({ ...categoryParam, body: salesCategoryUpdateSchema }), run(({ req, body, actor }) => categories.updateCategory(keyOf(req), body, actor)));
salesRoutes.delete('/categories/:key', need('masters'), validate(categoryParam), run(({ req, actor }) => categories.deleteCategory(keyOf(req), actor)));
salesRoutes.get('/options', run(() => options.listOptions()));
salesRoutes.post('/options', need('masters'), validate({ body: salesOptionCreateSchema }), run(({ body, actor }) => options.createOption(body, actor), 201));
salesRoutes.patch('/options/:id', need('masters'), validate({ ...id, body: salesOptionUpdateSchema }), run(({ id, body, actor }) => options.updateOption(id, body, actor)));
salesRoutes.delete('/options/:id', need('masters'), validate(id), run(({ id, actor }) => options.deleteOption(id, actor)));
