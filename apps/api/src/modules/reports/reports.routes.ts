import { Router } from 'express';
import {
  AREA_STAT_ROLES,
  areaStatsQuerySchema,
  type AreaStatsQuery,
  dashboardSummaryQuerySchema,
  engineerReportQuerySchema,
  FINANCIAL_INVENTORY_REPORT_ROLES,
  inventoryReportQuerySchema,
  REPORT_ROLES,
  reportQuerySchema,
  ROLES,
  STORE_REPORT_ROLES,
  type DashboardSummaryQuery,
  type EngineerReportQuery,
  type InventoryReportQuery,
  type ReportQuery,
} from '@msm/shared';
import { actorOf } from '../../lib/request-context.ts';
import { authorize } from '../../middleware/authorize.ts';
import { validate } from '../../middleware/validate.ts';
import * as service from './reports.service.ts';
import * as invReports from './inventory-reports.service.ts';

export const reportRoutes = Router();

reportRoutes.get('/', authorize(...REPORT_ROLES), validate({ query: reportQuerySchema }), async (req, res) => {
  res.json(await service.build(res.locals.query as ReportQuery, actorOf(req)));
});

reportRoutes.get('/area-stats', authorize(...AREA_STAT_ROLES), validate({ query: areaStatsQuerySchema }), async (req, res) => {
  res.json(await service.areaStats(res.locals.query as AreaStatsQuery, actorOf(req)));
});

reportRoutes.get('/engineer-jobs', authorize(...REPORT_ROLES), validate({ query: engineerReportQuerySchema }), async (req, res) => {
  res.json(await service.engineerReport(res.locals.query as EngineerReportQuery, actorOf(req)));
});
// Dashboard money/volume summary — counter staff see their branch; Super Admin any branch.
reportRoutes.get(
  '/dashboard-summary',
  authorize(ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.ACCOUNTS),
  validate({ query: dashboardSummaryQuerySchema }),
  async (req, res) => {
    res.json(await service.dashboardSummary(res.locals.query as DashboardSummaryQuery, actorOf(req)));
  },
);

reportRoutes.get('/inventory', authorize(...STORE_REPORT_ROLES), validate({ query: inventoryReportQuerySchema }), async (req, res) => {
  res.json(await invReports.inventoryReport(res.locals.query as InventoryReportQuery, actorOf(req)));
});
reportRoutes.get('/consumption', authorize(...STORE_REPORT_ROLES), validate({ query: inventoryReportQuerySchema }), async (req, res) => {
  res.json(await invReports.consumptionReport(res.locals.query as InventoryReportQuery, actorOf(req)));
});
reportRoutes.get('/financial-inventory', authorize(...FINANCIAL_INVENTORY_REPORT_ROLES), validate({ query: inventoryReportQuerySchema }), async (req, res) => {
  res.json(await invReports.financialInventoryReport(res.locals.query as InventoryReportQuery, actorOf(req)));
});
