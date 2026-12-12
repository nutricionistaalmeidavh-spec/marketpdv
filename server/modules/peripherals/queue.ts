/**
 * Fila de impressão com reenvio conferido: cada cupom tem chave única (não imprime duas vezes
 * por reenvio da tela); falha ou queda no meio do envio vira "incerto" e só volta para a fila
 * depois que o operador confere o papel e informa o motivo. Reenvio nunca reabre a gaveta.
 * Portado de POSPDV server/peripherals/queue.js.
 */
import { check } from '../../../src/features/shared/rules.ts';
import type { DrawerPulse } from '../../../src/features/peripherals/escpos.ts';
import { drawerPulse } from '../../../src/features/peripherals/escpos.ts';
import type { PrinterProfile } from './transport.ts';

export type JobStatus = 'pendente' | 'enviando' | 'enviado' | 'incerto' | 'resolvido';

export interface PrintJob {
  id: string;
  key: string;
  printerId: string;
  bytes: number[];
  drawer: DrawerPulse | null;
  drawerOnly: boolean;
  status: JobStatus;
  attempts: number;
  createdAt: number;
  error?: string;
  retryReason?: string;
  resolution?: string;
}

export interface PrintQueue { jobs: PrintJob[] }

export function enqueue(
  q: PrintQueue,
  printer: PrinterProfile,
  p: { id: string; key: string; bytes: Uint8Array; drawer?: DrawerPulse | null; drawerOnly?: boolean },
  now: number,
): { queue: PrintQueue; job: PrintJob } {
  const existing = q.jobs.find((j) => j.key === p.key);
  if (existing) return { queue: q, job: existing };
  check(printer.active, 'Impressora inativa');
  check(!p.drawer || printer.drawer, 'Esta impressora não tem gaveta configurada');
  const job: PrintJob = {
    id: p.id,
    key: p.key,
    printerId: printer.id,
    bytes: [...p.bytes],
    drawer: p.drawer ?? null,
    drawerOnly: p.drawerOnly === true,
    status: 'pendente',
    attempts: 0,
    createdAt: now,
  };
  return { queue: { jobs: [...q.jobs, job] }, job };
}

const set = (q: PrintQueue, id: string, fn: (j: PrintJob) => PrintJob): PrintQueue => {
  check(q.jobs.some((j) => j.id === id), 'Trabalho de impressão inexistente');
  return { jobs: q.jobs.map((j) => (j.id === id ? fn(j) : j)) };
};

export const claim = (q: PrintQueue, id: string) =>
  set(q, id, (j) => {
    check(j.status === 'pendente', 'Trabalho indisponível');
    return { ...j, status: 'enviando', attempts: j.attempts + 1 };
  });

export const finish = (q: PrintQueue, id: string, ok: boolean, error = '') =>
  set(q, id, (j) => {
    check(j.status === 'enviando', 'Trabalho indisponível');
    return { ...j, status: ok ? 'enviado' : 'incerto', error: error.slice(0, 300) };
  });

/** Reenvio só depois de conferir o papel; nunca reabre a gaveta. */
export const retry = (q: PrintQueue, id: string, p: { confirmed: boolean; reason: string }) =>
  set(q, id, (j) => {
    check(j.status === 'incerto' && p.confirmed === true && p.reason?.trim(), 'Confira o papel e informe o motivo antes de reenviar');
    return { ...j, status: 'pendente', retryReason: p.reason.trim(), drawer: j.drawerOnly ? j.drawer : null };
  });

export const resolve = (q: PrintQueue, id: string, reason: string) =>
  set(q, id, (j) => {
    check(j.status === 'incerto' && reason?.trim(), 'Informe como o trabalho foi resolvido');
    return { ...j, status: 'resolvido', resolution: reason.trim() };
  });

/** Na inicialização: o que estava "enviando" quando o app caiu vira "incerto". */
export const recoverInterrupted = (q: PrintQueue): PrintQueue => ({
  jobs: q.jobs.map((j) => (j.status === 'enviando' ? { ...j, status: 'incerto', error: 'Envio interrompido; confira o papel antes de repetir' } : j)),
});

export function jobBytes(j: PrintJob): Uint8Array {
  if (j.drawerOnly) return drawerPulse(j.drawer!);
  const base = Uint8Array.from(j.bytes);
  if (!j.drawer) return base;
  const pulse = drawerPulse(j.drawer);
  const out = new Uint8Array(base.length + pulse.length);
  out.set(base);
  out.set(pulse, base.length);
  return out;
}

/** Processa a fila em ordem, um trabalho por vez. `store` lê e grava o estado (memória, SQLite...). */
export function queueWorker(
  store: { read(): PrintQueue; write(q: PrintQueue): void },
  printers: (id: string) => PrinterProfile | undefined,
  send: (p: PrinterProfile, bytes: Uint8Array) => Promise<void>,
) {
  let running = false;
  store.write(recoverInterrupted(store.read()));
  return async function kick(): Promise<void> {
    if (running) return;
    running = true;
    try {
      for (;;) {
        const j = store.read().jobs.find((x) => x.status === 'pendente');
        if (!j) break;
        store.write(claim(store.read(), j.id));
        let error = '';
        try {
          const p = printers(j.printerId);
          check(p, 'Impressora removida');
          await send(p, jobBytes(j));
        } catch (e) {
          error = (e as Error).message || 'Falha de envio';
        }
        store.write(finish(store.read(), j.id, !error, error));
      }
    } finally {
      running = false;
    }
  };
}
