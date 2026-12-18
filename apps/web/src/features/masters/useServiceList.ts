import { useQuery } from '@tanstack/react-query';
import { byDuration, type ServiceListItemDto, type ServiceListType } from '@msm/shared';
import { api } from '@/lib/api-client';

export const serviceListsKey = ['settings', 'lists'];
export const useServiceLists = () => useQuery({ queryKey: serviceListsKey, queryFn: () => api.get<ServiceListItemDto[]>('/settings/lists'), staleTime: 60_000 });

/** Choices of one Service dropdown. `current` stays in the list even when it was hidden or deleted there meanwhile. */
export function useServiceList(type: ServiceListType, current?: string | null) {
  const { data } = useServiceLists();
  const names = (data ?? []).filter((o) => o.type === type && o.isActive).map((o) => o.name);
  if (current && !names.includes(current)) names.push(current);
  return type === 'EXPENSE' ? names : names.sort(byDuration);
}
