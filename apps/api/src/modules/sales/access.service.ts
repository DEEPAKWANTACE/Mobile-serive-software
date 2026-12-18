import { cleanSalesAccess, ROLES, SALES_CONFIG_ROLES, SALES_PERMISSION_KEYS, salesAccessFor, salesAccessMatrix, type Role, type SalesAccess, type SalesAccessSaved, type SalesPermission } from '@msm/shared';
import { HttpError } from '../../lib/http-error.ts';
import { prisma } from '../../lib/prisma.ts';
import { audit, type Actor } from './core.ts';
import { DEFAULTS } from './settings.service.ts';

const saved = async () => ((await prisma.salesSettings.findUnique({ where: { id: 'default' }, select: { access: true } }))?.access ?? null) as SalesAccessSaved | null;

/** Read on every Sales request, so a change by the Super Admin works at once. */
export const accessOf = async (role: Role): Promise<ReadonlySet<SalesPermission>> => new Set(salesAccessFor(role, role === ROLES.SUPER_ADMIN ? null : await saved()));

const superAdminOnly = (actor: Actor) => {
  if (actor.role !== ROLES.SUPER_ADMIN) throw HttpError.forbidden('Only the Super Admin can change role settings');
};

export async function getAccess(actor: Actor): Promise<SalesAccess> {
  superAdminOnly(actor);
  return salesAccessMatrix(await saved());
}

export async function updateAccess(data: SalesAccess, actor: Actor): Promise<SalesAccess> {
  superAdminOnly(actor);
  const before = salesAccessMatrix(await saved());
  const roles = Object.fromEntries(SALES_CONFIG_ROLES.map((r) => [r, cleanSalesAccess(r, data[r])])) as SalesAccess;
  const access = { roles, known: SALES_PERMISSION_KEYS };
  const changes = Object.fromEntries(
    SALES_CONFIG_ROLES.map((r) => [r, { on: roles[r].filter((k) => !before[r].includes(k)), off: before[r].filter((k) => !roles[r].includes(k)) }] as const).filter(([, c]) => c.on.length || c.off.length),
  );
  await prisma.$transaction(async (tx) => {
    await tx.salesSettings.upsert({ where: { id: 'default' }, create: { id: 'default', ...DEFAULTS, access }, update: { access } });
    await audit(tx, actor, null, 'role_settings_changed', 'sales_settings', 'access', changes);
  });
  return roles;
}
