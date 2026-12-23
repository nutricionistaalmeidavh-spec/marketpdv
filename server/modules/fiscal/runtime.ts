// Um motor e uma fila por processo. Os testes trocam o motor por um de mentira.
import type { Db } from '../../db.ts';
import { createEngine, type Engine } from './motor.ts';
import { createFiscalQueue } from './fila.ts';

let engine: Engine | null = null, current: (() => Db) | null = null, queue: ReturnType<typeof createFiscalQueue> | null = null;
export const fiscalEngine = (db: Db): Engine => (engine ??= createEngine(() => current?.() ?? db));
export function setEngine(e: Engine | null) { engine = e; queue = null; }
export function fiscalQueue(db: Db) { return (queue ??= createFiscalQueue({ db: () => current?.() ?? db, engine: fiscalEngine(db) })); }
/** Chamado uma vez pelo servidor: a fila anda sozinha, inclusive para o que ficou de ontem. */
export function startFiscal(db: () => Db) {
  current = db; engine = null; queue = null;
  const timer = setInterval(() => { if (db().isOpen) fiscalQueue(db()).tick().catch((e) => console.error('Nota fiscal:', (e as Error).message)); }, 1500);
  return { stop: () => { clearInterval(timer); queue?.stop(); }, busy: () => queue?.busy() ?? false };
}
