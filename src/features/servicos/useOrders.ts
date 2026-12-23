import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client.ts';
import type { Product } from '../../domain/types.ts';
import { useCommand } from '../shared/useCommand.ts';
import { demoOrders, demoRun } from './demo-ordens.ts';
import { DEFAULT_RULES, type FieldInfo, type OrderRules, type ServiceOrder } from './ordens.ts';

export interface Orders { list: ServiceOrder[]; rules: OrderRules; field: FieldInfo; ready: number; loadError: string; error: string; setError: (m: string) => void; busy: boolean; reload: () => Promise<void>; run: <R>(action: string, data: Record<string, unknown>) => Promise<R | null> }

const NO_FIELD: FieldInfo = { linked: false, technicians: [], types: [] };
export function useOrders(online: boolean, enabled: boolean, demo: ReadonlyMap<string, Product>): Orders {
  const [list, setList] = useState<ServiceOrder[]>(() => (online ? [] : demoOrders(demo)));
  const [rules, setRules] = useState(DEFAULT_RULES), [field, setField] = useState(NO_FIELD), [loadError, setLoadError] = useState('');
  const generation = useRef(0), cmd = useCommand(), { run: send, setError } = cmd;
  const reload = useCallback(async () => {
    if (!online || !enabled) return;
    const n = ++generation.current;
    try {
      const r = await api.get<{ orders: ServiceOrder[]; rules: OrderRules; field: FieldInfo }>('/api/orders');
      if (n !== generation.current) return;
      setList((old) => (JSON.stringify(old) === JSON.stringify(r.orders) ? old : r.orders));
      setRules(r.rules); setField((old) => (JSON.stringify(old) === JSON.stringify(r.field) ? old : r.field)); setLoadError('');
    } catch (e) { if (n === generation.current) setLoadError((e as Error).message); }
  }, [online, enabled]);
  useEffect(() => { void reload(); }, [reload]);
  const current = useRef(list); current.current = list;
  const run = useCallback(async <R,>(action: string, data: Record<string, unknown>): Promise<R | null> => {
    if (online) { const r = await send<R>(action, data); if (r !== null) await reload(); return r; }
    try { setError(''); setList(demoRun(current.current, action, data, demo)); return {} as R; } catch (e) { setError((e as Error).message); return null; }
  }, [online, send, reload, setError, demo]);
  const ready = useMemo(() => list.filter((o) => o.status === 'concluida' || o.field?.toReview || (o.status !== 'cancelada' && o.receipts.some((r) => r.accepted === null))).length, [list]);
  return { list, rules, field, ready, loadError, error: cmd.error, setError, busy: cmd.busy, reload, run };
}
