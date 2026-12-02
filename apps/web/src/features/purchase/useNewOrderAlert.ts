import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ROLES, type CentralOverviewDto } from '@msm/shared';
import { useAuth } from '@/features/auth/auth-context';
import { api } from '@/lib/api-client';

function beep() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
    osc.onended = () => void ctx.close();
  } catch {
    /* sound is optional (autoplay policy) */
  }
}

/**
 * For the warehouse storekeeper: polls the pending-PO count (shown as a badge in the sidebar) and,
 * when new branch orders arrive, shows a toast and plays a short beep.
 */
export function useNewOrderAlert() {
  const { user } = useAuth();
  const enabled = user?.role === ROLES.CENTRAL_STOREKEEPER;
  const q = useQuery({
    queryKey: ['central', 'overview'],
    queryFn: () => api.get<CentralOverviewDto>('/central/overview'),
    enabled,
    refetchInterval: 30_000,
  });
  const count = q.data?.newOrders ?? 0;
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (!enabled || q.data === undefined) return;
    if (seen.current !== null && count > seen.current) {
      toast.info(`${count - seen.current} new purchase order${count - seen.current === 1 ? '' : 's'} from branches`, { duration: 8000 });
      beep();
    }
    seen.current = count;
  }, [count, enabled, q.data]);
  return enabled ? count : 0;
}
