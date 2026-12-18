import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate, Outlet } from 'react-router';
import { byDuration, ROLES, SALES_ROLES, type SalesOptionDto, type SalesOptionType, type SalesPermission } from '@msm/shared';
import { salesNavFor } from '@/components/layout/navigation';
import { useAuth } from '@/features/auth/auth-context';
import { api } from '@/lib/api-client';
import { useSales } from './common';

/** What the signed-in user may see and do in Sales (Sales Role Settings). Empty until it is known. */
export function useSalesAccess() {
  const { user } = useAuth();
  const enabled = !!user && SALES_ROLES.includes(user.role);
  const { data, isPending } = useQuery({
    queryKey: ['sales', 'access', user?.role],
    queryFn: () => api.get<{ can: SalesPermission[] }>('/sales/access'),
    enabled,
    staleTime: 60_000,
    // A change by the Super Admin reaches open screens within a few minutes.
    refetchInterval: 300_000,
  });
  const can = useMemo<ReadonlySet<SalesPermission>>(() => new Set(data?.can), [data]);
  return { can, isLoading: enabled && isPending, isSuperAdmin: user?.role === ROLES.SUPER_ADMIN };
}

/** Route guard: the page needs one of these permissions. `superAdmin` = not a permission that can be given. */
export function SalesCan({ need = [], superAdmin }: { need?: SalesPermission[]; superAdmin?: boolean }) {
  const { can, isLoading, isSuperAdmin } = useSalesAccess();
  if (isLoading) return <p className="p-6 text-center text-sm text-slate-500">Loading…</p>;
  if (superAdmin ? isSuperAdmin : need.some((k) => can.has(k))) return <Outlet />;
  // No dashboard: start on the first page the role has.
  const first = need.includes('dashboard') ? salesNavFor(can, isSuperAdmin)[0]?.items[0]?.to : undefined;
  if (first) return <Navigate to={first} replace />;
  return (
    <div className="p-8">
      <h1 className="text-xl font-semibold">Access denied</h1>
      <p className="mt-2 text-slate-600">Your role does not have access to this page. The Super Admin can change this in Sales Role Settings.</p>
    </div>
  );
}

/** Names for a dropdown from Sales Masters. `parent` = the brand, for models. */
export function useSalesOptions() {
  const { data } = useSales<SalesOptionDto[]>('options');
  return (type: SalesOptionType, parent?: string) =>
    (data ?? [])
      .filter((o) => o.type === type && o.isActive && (!parent || o.parent.toLowerCase() === parent.trim().toLowerCase()))
      .sort((a, b) => (type === 'WARRANTY' ? byDuration(a.name, b.name) : 0))
      .map((o) => ({ value: o.name, ...(type === 'MODEL' && !parent && { hint: o.parent }) }));
}
