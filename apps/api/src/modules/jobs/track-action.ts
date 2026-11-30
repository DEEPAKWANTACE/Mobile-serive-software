import type { NextFunction, Request, Response } from 'express';
import { actorOf } from '../../lib/request-context.ts';
import { prisma } from '../../lib/prisma.ts';
import { postDiscordJobEvent } from '../events/discord-job-log.ts';

/**
 * Discord tracking for job action buttons: every click that reaches the API posts one line to the
 * job-log channel, whether it succeeded or failed (with the HTTP status). Put it first on the route
 * so rejected clicks (permission, validation) are logged too.
 */
type JobIdsFrom = (req: Request, body: unknown) => string[] | Promise<string[]>;

type Options = {
  /** Where the job id(s) come from; defaults to `req.params.id`. */
  jobIds?: JobIdsFrom;
  /** Look the job number up before the handler runs (for deletes). */
  prefetch?: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const paramId: JobIdsFrom = (req) => (typeof req.params?.id === 'string' ? [req.params.id] : []);

export function trackAction(label: string | ((req: Request) => string), { jobIds = paramId, prefetch }: Options = {}) {
  return (req: Request, res: Response, next: NextFunction) => {
    let body: unknown;
    const json = res.json.bind(res);
    res.json = (b: unknown) => {
      body = b;
      return json(b);
    };

    let jobNumber: Promise<string | null> = Promise.resolve(null);
    if (prefetch) {
      const ids = paramId(req, undefined) as string[];
      const id = ids[0];
      jobNumber = id && UUID.test(id)
        ? prisma.job.findUnique({ where: { id }, select: { jobNumber: true } }).then((j) => j?.jobNumber ?? null).catch(() => null)
        : Promise.resolve(null);
    }

    res.on('finish', () => {
      void (async () => {
        let actorId: string | undefined;
        try {
          actorId = actorOf(req).sub;
        } catch {
          // unauthenticated
        }
        const ok = res.statusCode < 400; // 304 (cached) is a success too
        const name = typeof label === 'string' ? label : label(req);
        const text = ok ? name : `${name} failed (HTTP ${res.statusCode})`;
        try {
          const ids = (await jobIds(req, body)).filter((id) => UUID.test(id));
          const num = await jobNumber;
          for (const id of ids) postDiscordJobEvent(id, text, actorId, num);
        } catch {
          // tracking must never affect the request
        }
      })();
    });
    next();
  };
}

/** Job id from a response body that has `id` (job create). */
export const createdJobId: JobIdsFrom = (_req, body) => {
  const id = (body as { id?: unknown } | undefined)?.id;
  return typeof id === 'string' ? [id] : [];
};

/** Job ids a bulk action touched (all requested ids when the request failed as a whole). */
export const bulkJobIds: JobIdsFrom = (req, body) => {
  const results = (body as { results?: { jobId: string; ok: boolean }[] } | undefined)?.results;
  if (results) return results.filter((r) => r.ok).map((r) => r.jobId);
  const ids = (req.body as { jobIds?: unknown } | undefined)?.jobIds;
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
};

/** Job of an engineer-to-engineer transfer (`:transferId`). */
export const transferJobId: JobIdsFrom = async (req) => {
  const id = req.params?.transferId;
  if (typeof id !== 'string' || !UUID.test(id)) return [];
  const t = await prisma.jobTransfer.findUnique({ where: { id }, select: { jobId: true } });
  return t ? [t.jobId] : [];
};

/** Job of an L4 request (`:id` is the request id). */
export const l4RequestJobId: JobIdsFrom = async (req) => {
  const id = req.params?.id;
  if (typeof id !== 'string' || !UUID.test(id)) return [];
  const r = await prisma.l4Request.findUnique({ where: { id }, select: { jobId: true } });
  return r ? [r.jobId] : [];
};
