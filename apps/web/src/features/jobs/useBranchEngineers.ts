import { useQueries } from '@tanstack/react-query';
import type { EngineerWorkloadDto } from '@msm/shared';
import { api } from '@/lib/api-client';

/** Engineers of each given branch, as filter options (with the branch code when several branches are ticked). */
export function useBranchEngineers(branchIds: string[], branchCode: (id: string) => string | undefined, enabled = true) {
  const lists = useQueries({
    queries: branchIds.map((b) => ({
      queryKey: ['engineers', b],
      queryFn: () => api.get<EngineerWorkloadDto[]>(`/jobs/engineers?branchId=${b}`),
      enabled,
    })),
  });
  const engineers = lists.flatMap((q) => q.data ?? []);
  const options = lists.flatMap((q, i) =>
    (q.data ?? []).map((e) => ({ value: e.id, label: branchIds.length > 1 ? `${e.name} (${branchCode(branchIds[i]!) ?? ''})` : e.name })),
  );
  return { engineers, options };
}
