import type { ServiceListItemData, ServiceListItemDto, ServiceListItemUpdate, ServiceListType } from '@msm/shared';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import type { Actor } from '../../lib/request-context.ts';
import { recordAudit } from '../audit/audit.service.ts';

export async function listItems(): Promise<ServiceListItemDto[]> {
  const rows = await prisma.serviceListItem.findMany({ orderBy: { name: 'asc' } });
  return rows.map((r) => ({ ...r, type: r.type as ServiceListType }));
}

async function assertFree(type: string, name: string, exceptId?: string) {
  const taken = await prisma.serviceListItem.findFirst({ where: { type, name: { equals: name, mode: 'insensitive' }, ...(exceptId && { id: { not: exceptId } }) }, select: { isActive: true } });
  if (taken) throw HttpError.badRequest('Invalid request', { name: [taken.isActive ? 'Already in the list' : 'Already in the list, but hidden. Show it again instead'] });
}

const find = async (id: string) => {
  const row = await prisma.serviceListItem.findUnique({ where: { id } });
  if (!row) throw HttpError.notFound('Not found in the list');
  return row;
};
const entry = (actor: Actor, action: string, id: string, metadata: Record<string, string | boolean>) => ({ actorId: actor.sub, action: `settings.list_item_${action}`, entityType: 'service_list_item', entityId: id, metadata, ip: actor.ip });

export async function createItem(data: ServiceListItemData, actor: Actor) {
  await assertFree(data.type, data.name);
  return prisma.$transaction(async (tx) => {
    const row = await tx.serviceListItem.create({ data });
    await recordAudit(entry(actor, 'added', row.id, data), tx);
    return { id: row.id };
  });
}

export async function updateItem(id: string, data: ServiceListItemUpdate, actor: Actor) {
  const row = await find(id);
  if (data.name && data.name !== row.name) await assertFree(row.type, data.name, id);
  await prisma.$transaction(async (tx) => {
    await tx.serviceListItem.update({ where: { id }, data });
    await recordAudit(entry(actor, 'changed', id, { type: row.type, from: row.name, ...data }), tx);
  });
}

export async function deleteItem(id: string, actor: Actor) {
  const row = await find(id);
  await prisma.$transaction(async (tx) => {
    await tx.serviceListItem.delete({ where: { id } });
    await recordAudit(entry(actor, 'deleted', id, { type: row.type, name: row.name }), tx);
  });
}
