/**
 * TEF (cartão integrado à maquininha). Integração OPCIONAL e por adaptador:
 * cada credenciadora/gerenciador (SiTef, PayGo, Stone, Cielo LIO...) entra implementando
 * `TefProvider`. Aqui ficam a máquina de estados, a idempotência e um simulador para testes e demo.
 * Nenhum adaptador real está homologado ([H] no roadmap).
 */

export type TefMethod = 'credito' | 'debito';
export type TefStatus = 'iniciada' | 'aguardando_cartao' | 'aprovada' | 'negada' | 'cancelada' | 'erro';

export interface TefRequest {
  id: string; // commandId da venda/pagamento: reenvio não cobra duas vezes
  amountCents: number;
  method: TefMethod;
  installments: number;
}

export interface TefResult {
  id: string;
  status: TefStatus;
  authorization?: string;
  nsu?: string;
  brand?: string;
  message?: string;
  receipt?: string; // comprovante do cliente, texto da credenciadora
}

export interface TefProvider {
  readonly name: string;
  start(r: TefRequest): Promise<TefResult>;
  status(id: string): Promise<TefResult>;
  cancel(id: string): Promise<TefResult>;
}

const FINAL: TefStatus[] = ['aprovada', 'negada', 'cancelada', 'erro'];
export const isFinal = (s: TefStatus) => FINAL.includes(s);

export function validateTef(r: TefRequest): TefRequest {
  if (typeof r.id !== 'string' || r.id.length < 8 || r.id.length > 64) throw new Error('commandId inválido');
  if (!Number.isSafeInteger(r.amountCents) || r.amountCents <= 0) throw new Error('Valor inválido');
  if (r.method !== 'credito' && r.method !== 'debito') throw new Error('Modalidade inválida');
  if (!Number.isInteger(r.installments) || r.installments < 1 || r.installments > 12) throw new Error('Parcelas de 1 a 12');
  if (r.method === 'debito' && r.installments !== 1) throw new Error('Débito é sempre à vista');
  return r;
}

/** Orquestra o provider: guarda o resultado por id e nunca reinicia uma transação já aprovada. */
export function createTef(provider: TefProvider) {
  const tx = new Map<string, TefResult>();
  return {
    provider: provider.name,
    async charge(r: TefRequest): Promise<TefResult> {
      validateTef(r);
      const prev = tx.get(r.id);
      if (prev && (prev.status === 'aprovada' || !isFinal(prev.status))) return prev.status === 'aprovada' ? prev : this.refresh(r.id);
      const res = await provider.start(r);
      tx.set(r.id, res);
      return res;
    },
    async refresh(id: string): Promise<TefResult> {
      const prev = tx.get(id);
      if (!prev) throw new Error('Transação TEF desconhecida');
      if (isFinal(prev.status)) return prev;
      const res = await provider.status(id);
      tx.set(id, res);
      return res;
    },
    /** Cancelamento (estorno) da transação, por exemplo quando a venda é cancelada. */
    async cancel(id: string): Promise<TefResult> {
      const prev = tx.get(id);
      if (!prev) throw new Error('Transação TEF desconhecida');
      if (prev.status === 'cancelada') return prev;
      const res = await provider.cancel(id);
      tx.set(id, res);
      return res;
    },
  };
}

/** Simulador: aprova valores normais, nega centavos terminados em 99, demora um "status" para responder. */
export function createTefSimulator(): TefProvider {
  const state = new Map<string, { r: TefRequest; polls: number; cancelled: boolean }>();
  let nsu = 1000;
  const result = (id: string): TefResult => {
    const s = state.get(id);
    if (!s) return { id, status: 'erro', message: 'Transação não encontrada' };
    if (s.cancelled) return { id, status: 'cancelada', message: 'Transação cancelada' };
    if (s.polls < 1) return { id, status: 'aguardando_cartao', message: 'Insira ou aproxime o cartão' };
    if (s.r.amountCents % 100 === 99) return { id, status: 'negada', message: 'Transação negada (simulador)' };
    return {
      id,
      status: 'aprovada',
      authorization: String(100000 + (s.r.amountCents % 900000)),
      nsu: String(++nsu),
      brand: s.r.method === 'debito' ? 'DEBITO SIMULADO' : 'CREDITO SIMULADO',
      receipt: `SIMULADOR TEF\n${s.r.method.toUpperCase()} ${s.r.installments}x\nVALOR ${(s.r.amountCents / 100).toFixed(2)}`,
    };
  };
  return {
    name: 'Simulador',
    async start(r) {
      state.set(r.id, { r, polls: 0, cancelled: false });
      return result(r.id);
    },
    async status(id) {
      const s = state.get(id);
      if (s) s.polls++;
      return result(id);
    },
    async cancel(id) {
      const s = state.get(id);
      if (s) s.cancelled = true;
      return result(id);
    },
  };
}
