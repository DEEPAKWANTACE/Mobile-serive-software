import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import {
  idParamSchema,
  mobileNumber,
  SALES_ADJUST_ROLES,
  SALES_BILLING_ROLES,
  SALES_MONEY_ROLES,
  SALES_ROLES,
  SALES_STOCK_ROLES,
  salesAdjustSchema,
  salesBillingSearchSchema,
  salesBranchSettingsSchema,
  salesCancelSchema,
  salesCashQuerySchema,
  salesClosingSchema,
  salesCollectSchema,
  salesExpenseSchema,
  salesGstinSchema,
  salesImportSchema,
  salesInvoiceQuerySchema,
  salesInvoiceSchema,
  salesLedgerQuerySchema,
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
} from '@msm/shared';
import { actorOf, type Actor } from '../../lib/request-context.ts';
import { authorize } from '../../middleware/authorize.ts';
import { validate } from '../../middleware/validate.ts';
import * as billing from './billing.service.ts';
import * as cash from './cash.service.ts';
import * as products from './products.service.ts';
import * as purchases from './purchase.service.ts';
import * as reports from './reports.service.ts';
import * as settings from './settings.service.ts';
import * as stock from './stock.service.ts';

/** Sales & Trading department. Branch scope and finer permissions are enforced in the services. */
export const salesRoutes = Router();
salesRoutes.use(authorize(...SALES_ROLES));
/** Until the branch's GSTIN is entered, only the settings can be changed. The Super Admin names the branch in the request. */
salesRoutes.use(async (req, _res, next) => {
  if (req.method !== 'GET' && !req.path.startsWith('/settings')) {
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
    const result = await fn({ actor: actorOf(req), id: req.params.id as string, query: res.locals.query as never, body: req.body as never, req });
    if (result === undefined) res.status(204).end();
    else res.status(status).json(result);
  };
const id = { params: idParamSchema };
const branchQuery = z.object({ branchId: z.uuid().optional() });

const billingRole = authorize(...SALES_BILLING_ROLES);
const moneyRole = authorize(...SALES_MONEY_ROLES);
const stockRole = authorize(...SALES_STOCK_ROLES);
const adjustRole = authorize(...SALES_ADJUST_ROLES);

salesRoutes.get('/dashboard', validate({ query: branchQuery }), run(({ actor, query }) => reports.dashboard(actor, (query as z.output<typeof branchQuery>).branchId)));

// Products
salesRoutes.get('/products', validate({ query: salesProductQuerySchema }), run(({ query, actor }) => products.listProducts(query, actor)));
salesRoutes.get('/products/names', run(() => products.listNames()));
salesRoutes.post('/products', stockRole, validate({ body: salesProductCreateSchema }), run(({ body, actor }) => products.createProduct(body, actor), 201));
salesRoutes.patch('/products/:id', stockRole, validate({ ...id, body: salesProductUpdateSchema }), run(({ id, body, actor }) => products.updateProduct(id, body, actor)));
salesRoutes.get('/subcategories', run(() => products.listSubcategories()));
salesRoutes.post('/subcategories', stockRole, validate({ body: salesSubcategorySchema }), run(({ body, actor }) => products.createSubcategory(body, actor), 201));
salesRoutes.patch('/subcategories/:id', stockRole, validate({ ...id, body: salesSubcategoryUpdateSchema }), run(({ id, body, actor }) => products.updateSubcategory(id, body, actor)));

// Stock
salesRoutes.get('/units', validate({ query: salesUnitQuerySchema }), run(({ query, actor }) => stock.listUnits(query, actor)));
salesRoutes.patch('/units/:id', adjustRole, validate({ ...id, body: salesUnitPriceSchema }), run(({ id, body, actor }) => stock.setUnitPrice(id, (body as z.output<typeof salesUnitPriceSchema>).sellingPrice, actor)));
salesRoutes.post('/stock/adjust', adjustRole, validate({ body: salesAdjustSchema }), run(({ body, actor }) => stock.adjust(body, actor)));
salesRoutes.post('/stock/import', adjustRole, validate({ body: salesImportSchema }), run(({ body, actor }) => products.importStock(body, actor)));
salesRoutes.get('/ledger', validate({ query: salesLedgerQuerySchema }), run(({ query, actor }) => stock.ledger(query, actor)));
salesRoutes.get('/transfers', validate({ query: salesTransferQuerySchema }), run(({ query, actor }) => stock.listTransfers(query, actor)));
salesRoutes.post('/transfers', adjustRole, validate({ body: salesTransferSchema }), run(({ body, actor }) => stock.sendTransfer(body, actor), 201));
salesRoutes.post('/transfers/:id/receive', validate(id), run(({ id, actor }) => stock.receiveTransfer(id, actor)));
salesRoutes.post('/transfers/:id/cancel', validate(id), run(({ id, actor }) => stock.cancelTransfer(id, actor)));

// Purchases and suppliers
salesRoutes.get('/suppliers', stockRole, run(() => purchases.listSuppliers()));
salesRoutes.post('/suppliers', stockRole, validate({ body: salesSupplierSchema }), run(({ body, actor }) => purchases.createSupplier(body, actor), 201));
salesRoutes.patch('/suppliers/:id', stockRole, validate({ ...id, body: salesSupplierUpdateSchema }), run(({ id, body, actor }) => purchases.updateSupplier(id, body, actor)));
salesRoutes.get('/suppliers/:id/ledger', stockRole, validate(id), run(({ id }) => purchases.supplierLedger(id)));
salesRoutes.post('/suppliers/:id/payments', stockRole, validate({ ...id, body: salesSupplierPaymentSchema }), run(({ id, body, actor }) => purchases.paySupplier(id, body, actor)));
salesRoutes.get('/purchases', stockRole, validate({ query: salesPurchaseQuerySchema }), run(({ query, actor }) => purchases.listPurchases(query, actor)));
salesRoutes.post('/purchases', stockRole, validate({ body: salesPurchaseSchema }), run(({ body, actor }) => purchases.createPurchase(body, actor), 201));
salesRoutes.post('/purchases/:id/cancel', stockRole, validate({ ...id, body: salesReasonSchema }), run(({ id, body, actor }) => purchases.cancelPurchase(id, (body as z.output<typeof salesReasonSchema>).reason, actor)));

// Billing
salesRoutes.get('/billing/products', billingRole, validate({ query: salesBillingSearchSchema }), run(({ query, actor }) => billing.searchForBilling(query, actor)));
const customerQuery = z.object({ phone: mobileNumber, branchId: z.uuid().optional() });
salesRoutes.get('/billing/customer', billingRole, validate({ query: customerQuery }), run(({ query, actor }) => {
  const q = query as z.output<typeof customerQuery>;
  return billing.findCustomer(q.phone, actor, q.branchId);
}));
salesRoutes.get('/invoices', moneyRole, validate({ query: salesInvoiceQuerySchema }), run(({ query, actor }) => billing.listInvoices(query, actor)));
salesRoutes.post('/invoices', billingRole, validate({ body: salesInvoiceSchema }), run(({ body, actor }) => billing.createInvoice(body, actor), 201));
salesRoutes.get('/invoices/:id', moneyRole, validate(id), run(({ id, actor }) => billing.getInvoice(id, actor)));
salesRoutes.post('/invoices/:id/payments', billingRole, validate({ ...id, body: salesCollectSchema }), run(({ id, body, actor }) => billing.collect(id, (body as z.output<typeof salesCollectSchema>).payments, actor)));
salesRoutes.post('/invoices/:id/cancel', billingRole, validate({ ...id, body: salesCancelSchema }), run(({ id, body, actor }) => billing.cancelInvoice(id, body, actor)));
salesRoutes.post('/invoices/:id/returns', billingRole, validate({ ...id, body: salesReturnSchema }), run(({ id, body, actor }) => billing.returnGoods(id, body, actor), 201));
salesRoutes.get('/returns', moneyRole, validate({ query: salesReturnQuerySchema }), run(({ query, actor }) => billing.listReturns(query, actor)));

// Cash book
salesRoutes.get('/cash-book', moneyRole, validate({ query: salesCashQuerySchema }), run(({ query, actor }) => cash.cashBook(query, actor)));
salesRoutes.post('/expenses', moneyRole, validate({ body: salesExpenseSchema }), run(({ body, actor }) => cash.addExpense(body, actor)));
salesRoutes.post('/expenses/:id/void', moneyRole, validate({ ...id, body: salesReasonSchema }), run(({ id, body, actor }) => cash.voidExpense(id, (body as z.output<typeof salesReasonSchema>).reason, actor)));
salesRoutes.post('/day-closing', moneyRole, validate({ body: salesClosingSchema }), run(({ body, actor }) => cash.closeDay(body, actor)));

// Reports, settings, history
salesRoutes.get('/reports/:key', validate({ query: salesReportQuerySchema }), run(({ req, query, actor }) => reports.report(req.params.key as string, query, actor)));
salesRoutes.get('/settings', validate({ query: branchQuery }), run(({ actor, query }) => settings.getSettings(actor, (query as z.output<typeof branchQuery>).branchId)));
salesRoutes.put('/settings', validate({ body: salesSettingsUpdateSchema }), run(({ body, actor }) => settings.updateSettings(body, actor)));
salesRoutes.put('/settings/gstin', validate({ body: salesGstinSchema }), run(({ body, actor }) => settings.setGstin(body, actor)));
salesRoutes.put('/settings/branch', validate({ body: salesBranchSettingsSchema }), run(({ body, actor }) => settings.updateBranchSettings(body, actor)));
salesRoutes.get('/audit', validate({ query: salesReturnQuerySchema }), run(({ query, actor }) => reports.auditHistory(query, actor)));
