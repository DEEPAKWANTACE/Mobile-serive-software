import { Router } from 'express';
import {
  idParamSchema,
  movementListQuerySchema,
  partCatalogueQuerySchema,
  partRequestActionSchema,
  partRequestListQuerySchema,
  ROLES,
  STORE_ROLES,
  stockAdjustmentDecisionSchema,
  stockAdjustmentRequestSchema,
  stockAdjustmentSchema,
  stockListQuerySchema,
  stockReceiptSchema,
  stockTransferCreateSchema,
  stockTransferListQuerySchema,
  stockTransferReceiveSchema,
  stockTransferRequestSchema,
  type PartCatalogueQuery,
  type StockTransferListQuery,
} from '@msm/shared';
import { authorize } from '../../middleware/authorize.ts';
import { validate } from '../../middleware/validate.ts';
import * as controller from './inventory.controller.ts';
import * as transfers from './transfers.service.ts';
import * as service from './inventory.service.ts';
import { actorOf } from '../../lib/request-context.ts';

export const inventoryRoutes = Router();

const store = authorize(...STORE_ROLES);

inventoryRoutes.get('/branch-dashboard', store, async (req, res) => {
  res.json(await service.branchDashboard(typeof req.query.branchId === 'string' ? req.query.branchId : undefined, actorOf(req)));
});
inventoryRoutes.get('/stock', store, validate({ query: stockListQuerySchema }), controller.stock);
inventoryRoutes.get('/stock-list', store, validate({ query: partCatalogueQuerySchema }), async (req, res) => {
  res.json(await service.stockList(res.locals.query as PartCatalogueQuery, actorOf(req)));
});
inventoryRoutes.post('/receipts', store, validate({ body: stockReceiptSchema }), controller.receive);
inventoryRoutes.post('/adjustments', store, validate({ body: stockAdjustmentSchema }), controller.adjust);
inventoryRoutes.get('/adjustment-requests', store, async (req, res) => {
  const status = typeof req.query.status === 'string' && ['PENDING', 'APPROVED', 'REJECTED'].includes(req.query.status)
    ? (req.query.status as 'PENDING' | 'APPROVED' | 'REJECTED')
    : undefined;
  res.json(await service.listAdjustmentRequests(typeof req.query.branchId === 'string' ? req.query.branchId : undefined, status, actorOf(req)));
});
inventoryRoutes.post('/adjustment-requests', store, validate({ body: stockAdjustmentRequestSchema }), async (req, res) => {
  res.status(201).json(await service.requestAdjustment(req.body, actorOf(req)));
});
inventoryRoutes.post('/adjustment-requests/:id/decide', store, validate({ params: idParamSchema, body: stockAdjustmentDecisionSchema }), async (req, res) => {
  res.json(await service.decideAdjustmentRequest(req.params.id as string, req.body, actorOf(req)));
});
inventoryRoutes.get('/movements', store, validate({ query: movementListQuerySchema }), controller.movements);

// Part requests from engineers
inventoryRoutes.get('/part-requests', store, validate({ query: partRequestListQuerySchema }), controller.requests);
inventoryRoutes.post('/part-requests/:id/issue', store, validate({ params: idParamSchema, body: partRequestActionSchema }), controller.issue);
inventoryRoutes.post(
  '/part-requests/:id/not-available',
  store,
  validate({ params: idParamSchema, body: partRequestActionSchema }),
  controller.notAvailable,
);
inventoryRoutes.post(
  '/part-requests/:id/return',
  store,
  validate({ params: idParamSchema, body: partRequestActionSchema }),
  controller.returnToStock,
);
inventoryRoutes.post(
  '/part-requests/:id/cancel',
  authorize(...STORE_ROLES, ROLES.ENGINEER),
  validate({ params: idParamSchema }),
  controller.cancel,
);

inventoryRoutes.get('/spare-holds', store, async (req, res) => {
  res.json(await service.spareHolds(typeof req.query.branchId === 'string' ? req.query.branchId : undefined, actorOf(req)));
});

// Stock transfers between branches
inventoryRoutes.get('/transfer-list', store, validate({ query: stockTransferListQuerySchema }), async (req, res) => {
  res.json(await transfers.list(res.locals.query as StockTransferListQuery, actorOf(req)));
});
inventoryRoutes.post('/transfers', store, validate({ body: stockTransferCreateSchema }), async (req, res) => {
  res.status(201).json(await transfers.send(req.body, actorOf(req)));
});
inventoryRoutes.post('/transfers/request', store, validate({ body: stockTransferRequestSchema }), async (req, res) => {
  res.status(201).json(await transfers.requestTransfer(req.body, actorOf(req)));
});
inventoryRoutes.post('/transfers/:id/approve', store, validate({ params: idParamSchema }), async (req, res) => {
  res.json(await transfers.approveRequest(req.params.id as string, true, actorOf(req), typeof req.body?.note === 'string' ? req.body.note : undefined));
});
inventoryRoutes.post('/transfers/:id/reject', store, validate({ params: idParamSchema }), async (req, res) => {
  res.json(await transfers.approveRequest(req.params.id as string, false, actorOf(req), typeof req.body?.note === 'string' ? req.body.note : undefined));
});
inventoryRoutes.post('/transfers/:id/dispatch', store, validate({ params: idParamSchema }), async (req, res) => {
  res.json(await transfers.dispatchApproved(req.params.id as string, actorOf(req)));
});
inventoryRoutes.post('/transfers/:id/resolve-shortage', store, validate({ params: idParamSchema }), async (req, res) => {
  res.json(await transfers.resolveShortage(req.params.id as string, typeof req.body?.note === 'string' ? req.body.note : undefined, actorOf(req)));
});
inventoryRoutes.post('/transfers/:id/receive', store, validate({ params: idParamSchema, body: stockTransferReceiveSchema }), async (req, res) => {
  res.json(await transfers.receive(req.params.id as string, actorOf(req), req.body));
});
inventoryRoutes.post('/transfers/:id/cancel', store, validate({ params: idParamSchema }), async (req, res) => {
  res.json(await transfers.cancel(req.params.id as string, actorOf(req)));
});
