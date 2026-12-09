import { ROLES, type CatalogListQuery } from '@msm/shared';
import type { Actor } from './request-context.ts';
import { HttpError } from './http-error.ts';

export function catalogWhere(actor: Actor, query: CatalogListQuery): { OR?: { branchId: string | null }[]; branchId?: string | null } {
  const branchId = actor.branchId ?? query.branchId;
  if (query.scope === 'global') return { branchId: null };
  if (query.scope === 'branch') {
    if (!branchId) throw HttpError.badRequest('Select a branch');
    return { branchId };
  }
  return branchId ? { OR: [{ branchId: null }, { branchId }] } : { branchId: null };
}

/** Active parts a viewer sees in the catalogue: shared + their branch's, minus shared parts the branch hid. */
export function visiblePartsWhere(actor: Actor, query: CatalogListQuery) {
  const hidingBranch = query.scope === 'global' ? null : (actor.branchId ?? query.branchId ?? null);
  return {
    isActive: true,
    ...catalogWhere(actor, query),
    ...(hidingBranch ? { hiddenIn: { none: { branchId: hidingBranch } } } : {}),
  };
}

/** `store`: the list is one the branch storekeeper keeps too (brands, models, spare parts). */
type Options = { store?: boolean };

const editsBranchList = (actor: Actor, { store }: Options) =>
  actor.role === ROLES.BRANCH_MANAGER || (store === true && actor.role === ROLES.STOREKEEPER);

export function writeCatalogBranch(actor: Actor, requested?: string | null, options: Options = {}) {
  if (actor.role === ROLES.SUPER_ADMIN || actor.role === ROLES.CENTRAL_STOREKEEPER) return requested ?? null;
  if (editsBranchList(actor, options) && actor.branchId) return actor.branchId;
  throw HttpError.forbidden(options.store
    ? 'Only Super Admin, a storekeeper or the Branch Manager can edit this list'
    : 'Only Super Admin, Central Storekeeper, or Branch Manager can edit this list');
}

export function assertCatalogRow(actor: Actor, rowBranchId: string | null, options: Options = {}) {
  if (actor.role === ROLES.SUPER_ADMIN || actor.role === ROLES.CENTRAL_STOREKEEPER) return;
  if (editsBranchList(actor, options) && actor.branchId === rowBranchId && rowBranchId !== null) return;
  throw HttpError.forbidden('You can edit only your branch list');
}
