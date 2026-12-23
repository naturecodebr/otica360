import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useApp } from '../../contexts/AppContext';
import { OpticalData, OpticalRepo, OpticalResult } from './repo';
import { createSupabaseOpticalRepo } from './supabaseRepo';
import { createDemoOpticalRepo } from './demoRepo';

const EMPTY: OpticalData = {
  prescriptions: [], labs: [], serviceOrders: [], installmentPlans: [],
  openSession: null, sessionMovements: [], recentSessions: [],
};

export function useOptical() {
  const { user, mode } = useAuth();
  const { getState, showToast } = useApp();
  const orgId = user?.organizationId ?? 'demo';

  const repo: OpticalRepo = useMemo(
    () => (mode === 'supabase' && user
      ? createSupabaseOpticalRepo(orgId)
      : createDemoOpticalRepo(orgId, () => getState().customers)),
    [mode, user, orgId, getState],
  );

  const [data, setData] = useState<OpticalData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    const res = await repo.load();
    if (mine !== seq.current) return;
    setLoading(false);
    if (res.ok && res.data) {
      setData(res.data);
      setError(null);
    } else {
      setError(res.error ?? 'Falha ao carregar.');
    }
  }, [repo]);

  useEffect(() => { reload(); }, [reload]);

  // Executa uma ação, mostra o erro do servidor e recarrega em caso de sucesso.
  const act = useCallback(async <T,>(fn: (r: OpticalRepo) => Promise<OpticalResult<T>>, success?: string): Promise<OpticalResult<T>> => {
    const res = await fn(repo);
    if (!res.ok) {
      showToast(res.error ?? 'Não foi possível concluir.');
      return res;
    }
    if (success) showToast(success);
    await reload();
    return res;
  }, [repo, reload, showToast]);

  return { repo, data, loading, error, reload, act, isDemo: mode !== 'supabase' };
}
