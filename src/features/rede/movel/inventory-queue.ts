export interface Pending {
  commandId: string;
  action: string;
  data: unknown;
}
type StoragePort = { getItem(key: string): string | null; setItem(key: string, value: string): void };
/** Persistir ANTES do envio, preservar a ordem e remover somente após confirmação do servidor. */
export function createInventoryQueue(storage: StoragePort, key: string, send: (p: Pending) => Promise<unknown>, isOffline: (error: unknown) => boolean) {
  const all = (): Pending[] => {
    const raw = JSON.parse(storage.getItem(key) ?? '[]');
    if (!Array.isArray(raw) || raw.some(p => !p || typeof p.commandId !== 'string' || typeof p.action !== 'string'))
      throw new Error('Fila de inventário inválida. Preserve os dados e solicite suporte.');
    return raw;
  };
  const save = (pending: Pending[]) => storage.setItem(key, JSON.stringify(pending));
  let running: Promise<number> | null = null;
  const push = (p: Pending) => {
    const pending = all();
    const prior = pending.find(x => x.commandId === p.commandId);
    if (prior) {
      if (JSON.stringify(prior) !== JSON.stringify(p)) throw new Error('Identificador de contagem já utilizado');
      return;
    }
    save([...pending, p]);
  };
  const flush = (): Promise<number> => {
    if (running) return running;
    const task = async () => {
      let sent = 0;
      for (;;) {
        const p = all()[0];
        if (!p) return sent;
        try { await send(p); }
        catch (e) { if (isOffline(e)) return sent; throw e; }
        save(all().filter(x => x.commandId !== p.commandId));
        sent++;
      }
    };
    running = task().finally(() => { running = null; });
    return running;
  };
  return { all, push, flush };
}
