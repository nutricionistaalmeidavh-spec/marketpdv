import { useCallback, useRef, useState } from 'react';
import { ApiError, command, newCommandId } from '../../api/client.ts';
import { useSession } from '../../auth/AuthGate.tsx';

/** Executa um comando por vez, pede aprovação quando o servidor exige e reenvia com o mesmo identificador se a rede falhar. */
export function useCommand() {
  const { requestApproval } = useSession();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const lock = useRef(false), pending = useRef<{ key: string; id: string } | null>(null);
  const run = useCallback(async <R,>(action: string, data: Record<string, unknown>): Promise<R | null> => {
    if (lock.current) return null;
    lock.current = true; setBusy(true); setError('');
    const key = JSON.stringify([action, data]);
    if (pending.current?.key !== key) pending.current = { key, id: newCommandId() };
    const { id } = pending.current;
    try {
      let result: R;
      try { result = await command<R>(action, data, id); } catch (e) {
        if (!(e instanceof ApiError) || !e.needsApproval) throw e;
        const approval = await requestApproval(e.message, { action, data });
        if (!approval) throw new Error('Operação não autorizada');
        result = await command<R>(action, { ...data, approval }, id);
      }
      pending.current = null;
      return result;
    } catch (e) {
      if (e instanceof ApiError && e.status !== 0 && e.status < 500) pending.current = null;
      setError((e as Error).message);
      return null;
    } finally { lock.current = false; setBusy(false); }
  }, [requestApproval]);
  return { run, busy, error, setError };
}
export type Command = ReturnType<typeof useCommand>;
