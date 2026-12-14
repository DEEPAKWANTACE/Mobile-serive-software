import { Router } from 'express';
import { categoryCreateSchema, categoryDeleteSchema, categoryQuerySchema, categoryRenameSchema, categoryUsageQuerySchema, type CategoryQuery, idParamSchema, partCatalogueQuerySchema, partCreateSchema, partListQuerySchema, partLookupQuerySchema, partStockQuerySchema, partUpdateSchema, ROLES } from '@msm/shared';
import { actorOf } from '../../lib/request-context.ts';
import { partsInStock } from '../jobs/costing.service.ts';
import { authorize } from '../../middleware/authorize.ts';
import { validate } from '../../middleware/validate.ts';
import * as controller from './parts.controller.ts';
import * as categories from './categories.service.ts';
import * as partsService from './parts.service.ts';
import type { PartCatalogueQuery, PartListQuery } from '@msm/shared';

export const partRoutes = Router();

// Everyone signed in can read the parts master (engineers enter codes, CCO checks rates/stock).
partRoutes.get('/', validate({ query: partListQuerySchema }), controller.list);
const catWriters = authorize(ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.STOREKEEPER);
partRoutes.get('/categories', validate({ query: categoryQuerySchema }), async (req, res) => {
  res.json(await categories.list(res.locals.query as CategoryQuery, actorOf(req)));
});
partRoutes.get('/categories/usage', catWriters, validate({ query: categoryUsageQuerySchema }), async (req, res) => {
  res.json(await categories.usage(res.locals.query as { name: string; parent?: string; branchId?: string }, actorOf(req)));
});
partRoutes.post('/categories', catWriters, validate({ body: categoryCreateSchema }), async (req, res) => {
  await categories.create(req.body, actorOf(req));
  res.status(201).end();
});
partRoutes.post('/categories/rename', catWriters, validate({ body: categoryRenameSchema }), async (req, res) => {
  await categories.rename(req.body, actorOf(req));
  res.status(204).end();
});
partRoutes.post('/categories/delete', catWriters, validate({ body: categoryDeleteSchema }), async (req, res) => {
  await categories.remove(req.body, actorOf(req));
  res.status(204).end();
});
partRoutes.get('/next-code', async (_req, res) => {
  res.json({ code: await partsService.nextCode() });
});
partRoutes.get('/lookup', validate({ query: partLookupQuerySchema }), controller.lookup);
partRoutes.get('/in-stock', validate({ query: partStockQuerySchema }), async (req, res) => {
  res.json(await partsInStock(res.locals.query as { search?: string; branchId?: string }, actorOf(req)));
});
partRoutes.get('/cco-stock', validate({ query: partListQuerySchema }), async (req, res) => {
  res.json(await partsService.ccoCatalogStock(res.locals.query as PartListQuery, actorOf(req)));
});
partRoutes.get('/catalogue', validate({ query: partCatalogueQuerySchema }), async (req, res) => {
  res.json(await partsService.catalogue(res.locals.query as PartCatalogueQuery, actorOf(req)));
});
partRoutes.post('/', authorize(ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.STOREKEEPER), validate({ body: partCreateSchema }), controller.create);
const hiders = authorize(ROLES.BRANCH_MANAGER, ROLES.STOREKEEPER);
partRoutes.post('/:id/hide', hiders, validate({ params: idParamSchema }), async (req, res) => {
  await partsService.setHidden(String(req.params.id), true, actorOf(req));
  res.status(204).end();
});
partRoutes.post('/:id/unhide', hiders, validate({ params: idParamSchema }), async (req, res) => {
  await partsService.setHidden(String(req.params.id), false, actorOf(req));
  res.status(204).end();
});
partRoutes.delete('/:id', authorize(ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.STOREKEEPER), validate({ params: idParamSchema }), async (req, res) => {
  await partsService.remove(String(req.params.id), actorOf(req));
  res.status(204).end();
});
partRoutes.patch('/:id', authorize(ROLES.SUPER_ADMIN, ROLES.CENTRAL_STOREKEEPER, ROLES.BRANCH_MANAGER, ROLES.STOREKEEPER), validate({ params: idParamSchema, body: partUpdateSchema }), controller.update);
