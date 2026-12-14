import { Router } from 'express';
import {
  idParamSchema,
  manualPoSchema,
  poChoosePartSchema,
  poDecisionSchema,
  poPageQuerySchema,
  poPartSearchQuerySchema,
  poRemarkSchema,
  purchaseBillCreateSchema,
  ROLES,
  supplierCreateSchema,
  supplierUpdateSchema,
  supplyCreateSchema,
  supplyPageQuerySchema,
  type PoPageQuery,
  type SupplyPageQuery,
} from '@msm/shared';
import { actorOf } from '../../lib/request-context.ts';
import { authorize } from '../../middleware/authorize.ts';
import { validate } from '../../middleware/validate.ts';
import * as service from './purchase.service.ts';
import * as bills from './bills.service.ts';

const branchSide = authorize(ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.STOREKEEPER);
const supplier = authorize(ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER);
const everyone = authorize(ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.STOREKEEPER, ROLES.CENTRAL_STOREKEEPER);

export const purchaseOrderRoutes = Router();
purchaseOrderRoutes.get('/page', everyone, validate({ query: poPageQuerySchema }), async (req, res) => {
  res.json(await service.pageOfOrders(res.locals.query as PoPageQuery, actorOf(req)));
});
purchaseOrderRoutes.get('/parts', everyone, validate({ query: poPartSearchQuerySchema }), async (req, res) => {
  const q = res.locals.query as { search: string; branchId?: string };
  res.json(await service.searchParts(actorOf(req), q.search, q.branchId));
});
purchaseOrderRoutes.post('/', branchSide, validate({ body: manualPoSchema }), async (req, res) => {
  res.status(201).json(await service.createManual(req.body, actorOf(req)));
});
purchaseOrderRoutes.post('/:id/choose-part', everyone, validate({ params: idParamSchema, body: poChoosePartSchema }), async (req, res) => {
  await service.choosePart(req.params.id as string, req.body, actorOf(req));
  res.status(204).end();
});
purchaseOrderRoutes.post('/:id/send', branchSide, validate({ params: idParamSchema }), async (req, res) => {
  await service.send(req.params.id as string, actorOf(req));
  res.status(204).end();
});
purchaseOrderRoutes.post('/:id/accept', supplier, validate({ params: idParamSchema }), async (req, res) => {
  await service.accept(req.params.id as string, actorOf(req));
  res.status(204).end();
});
purchaseOrderRoutes.post('/:id/reject', supplier, validate({ params: idParamSchema, body: poDecisionSchema }), async (req, res) => {
  await service.reject(req.params.id as string, req.body.reason, actorOf(req));
  res.status(204).end();
});
purchaseOrderRoutes.post('/:id/close', supplier, validate({ params: idParamSchema, body: poDecisionSchema }), async (req, res) => {
  await service.closeShort(req.params.id as string, req.body.reason, actorOf(req));
  res.status(204).end();
});
purchaseOrderRoutes.post('/:id/remarks', supplier, validate({ params: idParamSchema, body: poRemarkSchema }), async (req, res) => {
  res.status(201).json(await service.addRemark(req.params.id as string, req.body, actorOf(req)));
});

export const centralRoutes = Router();
centralRoutes.get('/overview', supplier, async (req, res) => {
  res.json(await service.overview(actorOf(req)));
});
centralRoutes.get('/supplies/page', everyone, validate({ query: supplyPageQuerySchema }), async (req, res) => {
  res.json(await service.supplies(res.locals.query as SupplyPageQuery, actorOf(req)));
});
centralRoutes.post('/supplies', supplier, validate({ body: supplyCreateSchema }), async (req, res) => {
  res.status(201).json(await service.supply(req.body, actorOf(req)));
});
centralRoutes.get('/suppliers', supplier, async (_req, res) => {
  res.json(await bills.listSuppliers());
});
centralRoutes.post('/suppliers', supplier, validate({ body: supplierCreateSchema }), async (req, res) => {
  res.status(201).json(await bills.createSupplier(req.body));
});
centralRoutes.patch('/suppliers/:id', supplier, validate({ params: idParamSchema, body: supplierUpdateSchema }), async (req, res) => {
  res.json(await bills.updateSupplier(req.params.id as string, req.body));
});
centralRoutes.get('/purchase-bills', supplier, async (_req, res) => {
  res.json(await bills.listBills());
});
centralRoutes.post('/purchase-bills', supplier, validate({ body: purchaseBillCreateSchema }), async (req, res) => {
  res.status(201).json(await bills.createBill(req.body, actorOf(req)));
});
