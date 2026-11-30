import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  jobCancelSchema,
  jobPaymentSchema,
  repairNotesSchema,
  unassignSchema,
  jobTrendQuerySchema,
  imeiCheckQuerySchema,
  jobEditSchema,
  photoDeleteSchema,
  movementListQuerySchemaL4,
  movementNoteSchema,
  l4RequestListQuerySchema,
  returnNoteSubmitSchema,
  L4_APPROVER_ROLES,
  type L4RequestListQuery,
  sendToL4Schema,
  type L4MovementListQuery,
  callLogCreateSchema,
  deliverySchema,
  partRequestSchema,
  approvalSchema,
  deadRiskApprovalSchema,
  negotiatedEstimateSchema,
  rwrSchema,
  spareHoldSchema,
  spareReceivedSchema,
  transferListQuerySchema,
  transferRequestSchema,
  transferResponseSchema,
  diagnosisSchema,
  engineerListQuerySchema,
  statusChangeSchema,
  idParamSchema,
  jobAssignSchema,
  jobDeadlineSchema,
  jobDeviceUpdateSchema,
  jobStatsQuerySchema,
  jobCreateSchema,
  jobListQuerySchema,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_PER_UPLOAD,
  photoUploadSchema,
  ROLES,
  bulkJobActionSchema,
  jobLinesSchema,
  repeatRepairSchema,
  jobAmountsSchema,
  stockPartAddSchema,
} from '@msm/shared';
import { authorize } from '../../middleware/authorize.ts';
import { multipartJson } from '../../middleware/multipart-json.ts';
import { validate } from '../../middleware/validate.ts';
import * as billing from '../billing/billing.controller.ts';
import { postDiscordJobEvent } from '../events/discord-job-log.ts';
import * as calling from '../calling/calling.service.ts';
import { actorOf } from '../../lib/request-context.ts';
import * as inventory from '../inventory/inventory.controller.ts';
import * as controller from './jobs.controller.ts';
import * as service from './jobs.service.ts';
import * as l4 from './l4.service.ts';
import * as returnNote from './return-note.service.ts';
import * as editing from './edit.service.ts';
import * as bulk from './bulk.service.ts';
import * as costing from './costing.service.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PHOTO_MAX_BYTES, files: PHOTO_MAX_PER_UPLOAD + 5 },
});

const photoParams = z.object({ id: z.uuid(), photoId: z.uuid() });

export const jobRoutes = Router();

// Storekeeper / accounts access is added with their workflow modules.
// Engineers are further limited (in the service) to jobs assigned to them.
const viewers = [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.ENGINEER, ROLES.STOREKEEPER, ROLES.ACCOUNTS] as const;
const creators = [ROLES.CCO] as const;
const assigners = [ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO] as const;

jobRoutes.get('/', authorize(...viewers), validate({ query: jobListQuerySchema }), controller.list);
// Multipart: "data" + intake photos. Job sheets are created by CCOs.
jobRoutes.post(
  '/',
  authorize(...creators),
  upload.fields([
    { name: 'CUSTOMER', maxCount: 1 },
    { name: 'ID_PROOF', maxCount: 4 },
    { name: 'DEVICE', maxCount: PHOTO_MAX_PER_UPLOAD },
    { name: 'PHYSICAL_CONDITION', maxCount: PHOTO_MAX_PER_UPLOAD },
  ]),
  multipartJson('data'),
  validate({ body: jobCreateSchema }),
  controller.create,
);
// Static paths before "/:id".
jobRoutes.get('/stats', authorize(...viewers), validate({ query: jobStatsQuerySchema }), controller.stats);
jobRoutes.get('/engineers', authorize(...viewers, ROLES.ACCOUNTS), validate({ query: engineerListQuerySchema }), controller.engineers);
jobRoutes.get('/inward-staff', authorize(...assigners), validate({ query: engineerListQuerySchema }), async (req, res) => {
  res.json(await service.inwardStaff(actorOf(req), (res.locals.query as { branchId?: string }).branchId));
});
// Per-action role rules live in BULK_JOB_ACTION_ROLES (delete is Super Admin only).
jobRoutes.post('/bulk', authorize(...assigners), validate({ body: bulkJobActionSchema }), async (req, res) => {
  res.json(await bulk.run(req.body, actorOf(req)));
});
// Transfers (static paths before "/:id")
const transferParams = z.object({ transferId: z.uuid() });
jobRoutes.get('/transfers', authorize(...viewers), validate({ query: transferListQuerySchema }), controller.listTransfers);
jobRoutes.get('/trend', authorize(...assigners, ROLES.ACCOUNTS), validate({ query: jobTrendQuerySchema }), async (req, res) => {
  const q = res.locals.query as { days: number; branchId?: string };
  res.json(await service.trend(actorOf(req), q.days, q.branchId));
});
jobRoutes.get('/imei-check', authorize(...viewers), validate({ query: imeiCheckQuerySchema }), async (_req, res) => {
  const q = res.locals.query as { imei: string; excludeJobId?: string };
  res.json(await editing.imeiCheck(q.imei, q.excludeJobId));
});
jobRoutes.get('/l4/requests', authorize(ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.ENGINEER), validate({ query: l4RequestListQuerySchema }), async (req, res) => {
  res.json(await l4.listRequests(res.locals.query as L4RequestListQuery, actorOf(req)));
});
jobRoutes.get('/l4/movements', authorize(...assigners), validate({ query: movementListQuerySchemaL4 }), async (req, res) => {
  res.json(await l4.listMovements(res.locals.query as L4MovementListQuery, actorOf(req)));
});
jobRoutes.post(
  '/transfers/:transferId/respond',
  authorize(ROLES.ENGINEER),
  validate({ params: transferParams, body: transferResponseSchema }),
  controller.respondTransfer,
);
jobRoutes.post(
  '/transfers/:transferId/cancel',
  authorize(ROLES.ENGINEER, ROLES.BRANCH_MANAGER),
  validate({ params: transferParams }),
  controller.cancelTransfer,
);
jobRoutes.get('/:id', authorize(...viewers), validate({ params: idParamSchema }), controller.get);
jobRoutes.post(
  '/:id/assign',
  authorize(ROLES.BRANCH_MANAGER, ROLES.CCO),
  validate({ params: idParamSchema, body: jobAssignSchema }),
  controller.assign,
);
jobRoutes.patch(
  '/:id/deadline',
  authorize(ROLES.SUPER_ADMIN, ROLES.BRANCH_MANAGER, ROLES.CCO),
  validate({ params: idParamSchema, body: jobDeadlineSchema }),
  async (req, res) => res.json(await service.updateDeadline(req.params.id as string, req.body.dueAt, actorOf(req))),
);
jobRoutes.patch(
  '/:id/device',
  authorize(ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.ENGINEER),
  validate({ params: idParamSchema, body: jobDeviceUpdateSchema }),
  controller.updateDevice,
);
jobRoutes.get('/:id/history', authorize(...viewers), validate({ params: idParamSchema }), controller.history);
jobRoutes.post(
  '/:id/photos',
  // Photos can be added at any status by the counter, the manager and the engineer on the job.
  authorize(ROLES.CCO, ROLES.BRANCH_MANAGER, ROLES.ENGINEER),
  validate({ params: idParamSchema }),
  upload.array('photos', PHOTO_MAX_PER_UPLOAD),
  validate({ body: photoUploadSchema }),
  controller.addPhotos,
);
jobRoutes.get('/:id/photos/:photoId', authorize(...viewers), validate({ params: photoParams }), controller.getPhoto);

// ─── Workflow ───────────────────────────────────────────────────────────────
jobRoutes.put(
  '/:id/diagnosis',
  authorize(ROLES.ENGINEER),
  validate({ params: idParamSchema, body: diagnosisSchema }),
  controller.diagnose,
);
jobRoutes.post(
  '/:id/approval',
  authorize(ROLES.BRANCH_MANAGER, ROLES.CCO),
  validate({ params: idParamSchema, body: approvalSchema }),
  controller.decideApproval,
);
jobRoutes.post(
  '/:id/dead-risk-approval',
  authorize(ROLES.BRANCH_MANAGER, ROLES.CCO),
  validate({ params: idParamSchema, body: deadRiskApprovalSchema }),
  controller.approveDeadRisk,
);
jobRoutes.patch(
  '/:id/approved-estimate',
  authorize(ROLES.BRANCH_MANAGER, ROLES.CCO),
  validate({ params: idParamSchema, body: negotiatedEstimateSchema }),
  controller.updateNegotiatedEstimate,
);
jobRoutes.post(
  '/:id/status',
  authorize(ROLES.ENGINEER, ROLES.BRANCH_MANAGER),
  validate({ params: idParamSchema, body: statusChangeSchema }),
  controller.changeStatus,
);
jobRoutes.post(
  '/:id/transfers',
  authorize(ROLES.ENGINEER),
  validate({ params: idParamSchema, body: transferRequestSchema }),
  controller.requestTransfer,
);
jobRoutes.post(
  '/:id/spare-hold',
  authorize(ROLES.ENGINEER),
  validate({ params: idParamSchema, body: spareHoldSchema }),
  controller.spareHold,
);
jobRoutes.post(
  '/:id/spare-received',
  authorize(ROLES.ENGINEER, ROLES.BRANCH_MANAGER),
  validate({ params: idParamSchema, body: spareReceivedSchema }),
  controller.spareReceived,
);
// Multipart: "data" (JSON { reason, note }) + "photos" (motherboard images, optional)
jobRoutes.post(
  '/:id/rwr',
  authorize(ROLES.ENGINEER, ROLES.CCO, ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN),
  validate({ params: idParamSchema }),
  upload.array('photos', PHOTO_MAX_PER_UPLOAD),
  multipartJson('data'),
  validate({ body: rwrSchema }),
  controller.rwr,
);
jobRoutes.post('/:id/rwr/finalize', authorize(ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN), validate({ params: idParamSchema }), controller.finalizeRwr);
// Costing: CCO edits items; engineer / CCO use parts from stock (stock changes immediately).
jobRoutes.put('/:id/amounts', authorize(ROLES.BRANCH_MANAGER, ROLES.CCO), validate({ params: idParamSchema, body: jobAmountsSchema }), async (req, res) => {
  res.json(await costing.setAmounts(req.params.id as string, req.body, actorOf(req)));
});
jobRoutes.put('/:id/lines', authorize(ROLES.BRANCH_MANAGER, ROLES.CCO), validate({ params: idParamSchema, body: jobLinesSchema }), async (req, res) => {
  res.json(await costing.setLines(req.params.id as string, req.body, actorOf(req)));
});
jobRoutes.post('/:id/stock-parts', authorize(ROLES.ENGINEER, ROLES.BRANCH_MANAGER, ROLES.CCO), validate({ params: idParamSchema, body: stockPartAddSchema }), async (req, res) => {
  res.status(201).json(await costing.addStockPart(req.params.id as string, req.body, actorOf(req)));
});
jobRoutes.delete(
  '/:id/stock-parts/:lineId',
  authorize(ROLES.ENGINEER, ROLES.BRANCH_MANAGER, ROLES.CCO),
  validate({ params: z.object({ id: z.uuid(), lineId: z.uuid() }) }),
  async (req, res) => {
    res.json(await costing.removeStockPart(req.params.id as string, req.params.lineId as string, actorOf(req)));
  },
);
jobRoutes.post('/:id/repeat', authorize(ROLES.CCO), validate({ params: idParamSchema, body: repeatRepairSchema }), async (req, res) => {
  res.status(201).json(await costing.repeatRepair(req.params.id as string, req.body, actorOf(req)));
});
jobRoutes.post(
  '/:id/parts',
  authorize(ROLES.ENGINEER),
  validate({ params: idParamSchema, body: partRequestSchema }),
  inventory.requestPart,
);

// ─── Delivery & billing (counter) ───────────────────────────────────────────
function trackDeliveryDiscord(kind: 'preview' | 'deliver') {
  return (req: Parameters<typeof actorOf>[0], res: import('express').Response, next: import('express').NextFunction) => {
    res.on('finish', () => {
      const id = typeof req.params?.id === 'string' ? req.params.id : '';
      if (!id) return;
      let actorId: string | undefined;
      try {
        actorId = actorOf(req).sub;
      } catch {
        // unauthenticated
      }
      if (kind === 'preview' && res.statusCode === 200) {
        postDiscordJobEvent(id, 'Deliver popup opened', actorId);
      } else if (kind === 'deliver' && res.statusCode >= 400) {
        postDiscordJobEvent(id, `Deliver failed (HTTP ${res.statusCode})`, actorId);
      }
    });
    next();
  };
}

jobRoutes.get('/:id/bill-preview', trackDeliveryDiscord('preview'), authorize(ROLES.BRANCH_MANAGER, ROLES.CCO), validate({ params: idParamSchema }), billing.preview);
jobRoutes.post('/:id/deliver', trackDeliveryDiscord('deliver'), authorize(ROLES.BRANCH_MANAGER, ROLES.CCO), validate({ params: idParamSchema, body: deliverySchema }), billing.deliver);
jobRoutes.get('/:id/invoice', authorize(ROLES.BRANCH_MANAGER, ROLES.CCO), validate({ params: idParamSchema }), billing.invoice);

// ─── Customer calls ─────────────────────────────────────────────────────────
jobRoutes.get('/:id/calls', authorize(...assigners), validate({ params: idParamSchema }), async (req, res) => {
  res.json(await calling.jobCalls(req.params.id as string, actorOf(req)));
});
jobRoutes.post('/:id/calls', authorize(ROLES.BRANCH_MANAGER, ROLES.CCO), validate({ params: idParamSchema, body: callLogCreateSchema }), async (req, res) => {
  res.status(201).json(await calling.logCall(req.params.id as string, req.body, actorOf(req)));
});

jobRoutes.post('/:id/return-note', authorize(ROLES.ENGINEER, ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN), validate({ params: idParamSchema, body: returnNoteSubmitSchema }), async (req, res) => {
  await returnNote.submit(req.params.id as string, req.body.lines, actorOf(req));
  res.status(204).end();
});

// ─── L4 / main office ───────────────────────────────────────────────────────
jobRoutes.post('/:id/l4/send', authorize(ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.ENGINEER), validate({ params: idParamSchema, body: sendToL4Schema }), async (req, res) => {
  const actor = actorOf(req);
  // Engineers only ask; a Branch Manager approves before the phone moves.
  if (actor.role === ROLES.ENGINEER) {
    await l4.requestL4(req.params.id as string, req.body, actor);
    res.status(202).json({ requested: true });
    return;
  }
  await l4.sendToL4(req.params.id as string, req.body, actor);
  res.status(204).end();
});
jobRoutes.post('/l4/requests/:id/approve', authorize(...L4_APPROVER_ROLES), validate({ params: idParamSchema, body: movementNoteSchema }), async (req, res) => {
  await l4.approveRequest(req.params.id as string, req.body.note, actorOf(req));
  res.status(204).end();
});
jobRoutes.post('/l4/requests/:id/reject', authorize(...L4_APPROVER_ROLES), validate({ params: idParamSchema, body: movementNoteSchema }), async (req, res) => {
  await l4.rejectRequest(req.params.id as string, req.body.note, actorOf(req));
  res.status(204).end();
});
jobRoutes.post('/:id/l4/receive', authorize(ROLES.BRANCH_MANAGER, ROLES.CCO), validate({ params: idParamSchema, body: movementNoteSchema }), async (req, res) => {
  await l4.receive(req.params.id as string, req.body.note, actorOf(req));
  res.status(204).end();
});
jobRoutes.post('/:id/l4/send-back', authorize(ROLES.BRANCH_MANAGER, ROLES.CCO, ROLES.ENGINEER), validate({ params: idParamSchema, body: movementNoteSchema }), async (req, res) => {
  await l4.sendBack(req.params.id as string, req.body.note, actorOf(req));
  res.status(204).end();
});

// ─── Corrections ────────────────────────────────────────────────────────────
jobRoutes.patch('/:id', authorize(ROLES.BRANCH_MANAGER, ROLES.CCO), validate({ params: idParamSchema, body: jobEditSchema }), async (req, res) => {
  res.json(await editing.edit(req.params.id as string, req.body, actorOf(req)));
});
jobRoutes.delete(
  '/:id/photos/:photoId',
  authorize(ROLES.BRANCH_MANAGER, ROLES.CCO),
  validate({ params: photoParams, body: photoDeleteSchema }),
  async (req, res) => {
    await editing.deletePhoto(req.params.id as string, req.params.photoId as string, req.body.reason, actorOf(req));
    res.status(204).end();
  },
);

// ─── Admin / counter actions ────────────────────────────────────────────────
jobRoutes.post('/:id/unassign', authorize(ROLES.BRANCH_MANAGER, ROLES.CCO), validate({ params: idParamSchema, body: unassignSchema }), async (req, res) => {
  await service.unassign(req.params.id as string, req.body.note, actorOf(req));
  res.status(204).end();
});
jobRoutes.post('/:id/cancel', authorize(ROLES.BRANCH_MANAGER, ROLES.CCO), validate({ params: idParamSchema, body: jobCancelSchema }), async (req, res) => {
  await service.cancel(req.params.id as string, req.body, actorOf(req));
  res.status(204).end();
});
jobRoutes.post('/:id/cancel/approve', authorize(ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN), validate({ params: idParamSchema }), async (req, res) => {
  await service.approveCancel(req.params.id as string, actorOf(req));
  res.status(204).end();
});
jobRoutes.post('/:id/cancel/reject', authorize(ROLES.BRANCH_MANAGER, ROLES.SUPER_ADMIN), validate({ params: idParamSchema, body: movementNoteSchema }), async (req, res) => {
  await service.rejectCancel(req.params.id as string, req.body.note, actorOf(req));
  res.status(204).end();
});
jobRoutes.delete('/:id', authorize(ROLES.BRANCH_MANAGER), validate({ params: idParamSchema }), async (req, res) => {
  await service.remove(req.params.id as string, actorOf(req));
  res.status(204).end();
});
jobRoutes.post('/:id/payments', authorize(ROLES.BRANCH_MANAGER, ROLES.CCO), validate({ params: idParamSchema, body: jobPaymentSchema }), async (req, res) => {
  res.status(201).json(await service.addPayment(req.params.id as string, req.body, actorOf(req)));
});
jobRoutes.put(
  '/:id/repair-notes',
  authorize(ROLES.ENGINEER, ROLES.BRANCH_MANAGER),
  validate({ params: idParamSchema, body: repairNotesSchema }),
  async (req, res) => {
    await service.updateRepairNotes(req.params.id as string, req.body, actorOf(req));
    res.status(204).end();
  },
);
