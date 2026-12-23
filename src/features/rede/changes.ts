/** Aviso local de que algo mudou no servidor, para telas que recarregam a própria leitura. */
const listeners = new Set<() => void>();
export const onRealtime = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const announceChange = () => { for (const fn of listeners) fn(); };
