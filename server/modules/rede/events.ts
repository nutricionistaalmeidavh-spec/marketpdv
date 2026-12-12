// Barramento simples de "algo mudou". Comandos chamam emitChange depois de gravar; o servidor de
// tempo real repassa aos caixas e celulares conectados. Sem listener (LAN desligada), não faz nada.
export type Topic = 'produtos' | 'estoque' | 'precos' | 'caixas' | 'vendas' | 'dispositivos' | 'clientes' | 'configuracoes' | 'financeiro' | 'compras';

type Listener = (topics: Topic[]) => void;
const listeners = new Set<Listener>();

export function onChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emitChange(...topics: Topic[]): void {
  // O executor de comandos é síncrono: a transação já foi confirmada quando o evento sai do processo.
  queueMicrotask(() => {
    for (const fn of listeners) fn(topics);
  });
}
