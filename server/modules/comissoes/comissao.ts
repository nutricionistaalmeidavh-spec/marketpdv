/**
 * Comissão por vendedor (portado de POSPDV server/commissions.js, trocando garçom por vendedor).
 * Base = valor líquido dos itens (depois de desconto), por categoria quando há taxa específica.
 * Arredondamento meio-para-cima em BigInt, como no POSPDV, para não perder centavo em venda grande.
 */

export interface Vendedor {
  id: string;
  name: string;
  rateBps: number; // 250 = 2,5%
  porCategoria?: Record<string, number>;
  active?: boolean;
}

export interface ItemVenda {
  category: string;
  /** Valor líquido do item já com o rateio do desconto, em centavos. */
  netCents: number;
}

export interface LancamentoComissao {
  sellerId: string;
  saleId: string;
  kind: 'venda' | 'estorno';
  baseCents: number;
  amountCents: number;
  reference: string | null;
}

export const bps = (base: number, rate: number) => Number((BigInt(base) * BigInt(rate) + 5000n) / 10000n);

function checkRate(r: number) {
  if (!Number.isSafeInteger(r) || r < 0 || r > 10_000) throw new Error('Percentual de comissão inválido (0 a 100%)');
}

export function validarVendedor(v: Vendedor): Vendedor {
  if (!v.name?.trim() || v.name.length > 80) throw new Error('Nome do vendedor inválido');
  checkRate(v.rateBps);
  for (const r of Object.values(v.porCategoria ?? {})) checkRate(r);
  return v;
}

/** Comissão de uma venda. Soma por taxa para arredondar uma vez por taxa, não por item. */
export function comissaoDaVenda(v: Vendedor, saleId: string, itens: ItemVenda[]): LancamentoComissao | null {
  validarVendedor(v);
  if (v.active === false) return null;
  const porTaxa = new Map<number, number>();
  for (const i of itens) {
    if (!Number.isSafeInteger(i.netCents) || i.netCents < 0) throw new Error('Valor de item inválido');
    const rate = v.porCategoria?.[i.category] ?? v.rateBps;
    porTaxa.set(rate, (porTaxa.get(rate) ?? 0) + i.netCents);
  }
  let base = 0;
  let amount = 0;
  for (const [rate, b] of porTaxa) {
    base += b;
    amount += bps(b, rate);
  }
  if (!amount) return null;
  return { sellerId: v.id, saleId, kind: 'venda', baseCents: base, amountCents: amount, reference: null };
}

/**
 * Estorno proporcional na devolução. Nunca estorna mais que a comissão original,
 * mesmo somando várias devoluções parciais da mesma venda.
 */
export function estornoDaDevolucao(
  original: LancamentoComissao,
  jaEstornadoCents: number,
  devolvidoCents: number,
  devolucaoId: string,
): LancamentoComissao | null {
  if (!Number.isSafeInteger(devolvidoCents) || devolvidoCents <= 0) throw new Error('Valor devolvido inválido');
  if (original.baseCents <= 0) return null;
  const proporcional = Number(
    (BigInt(original.amountCents) * BigInt(Math.min(devolvidoCents, original.baseCents)) + BigInt(original.baseCents) / 2n) /
      BigInt(original.baseCents),
  );
  const valor = Math.min(proporcional, original.amountCents - jaEstornadoCents);
  if (valor <= 0) return null;
  return {
    sellerId: original.sellerId,
    saleId: original.saleId,
    kind: 'estorno',
    // Base estornada na mesma proporção do valor, para o relatório fechar em zero na devolução total.
    baseCents: -Math.round((original.baseCents * valor) / original.amountCents),
    amountCents: -valor,
    reference: devolucaoId,
  };
}

export interface ResumoVendedor {
  sellerId: string;
  name: string;
  vendas: number;
  baseCents: number;
  comissaoCents: number;
  estornosCents: number;
  aPagarCents: number;
}

/** Relatório do período: o que cada vendedor tem a receber. */
export function resumoComissoes(vendedores: Vendedor[], lancamentos: LancamentoComissao[]): ResumoVendedor[] {
  const nome = new Map(vendedores.map((v) => [v.id, v.name]));
  const m = new Map<string, ResumoVendedor>();
  for (const l of lancamentos) {
    const r =
      m.get(l.sellerId) ??
      { sellerId: l.sellerId, name: nome.get(l.sellerId) ?? '(removido)', vendas: 0, baseCents: 0, comissaoCents: 0, estornosCents: 0, aPagarCents: 0 };
    r.baseCents += l.baseCents;
    if (l.kind === 'venda') {
      r.vendas++;
      r.comissaoCents += l.amountCents;
    } else r.estornosCents += -l.amountCents;
    r.aPagarCents = r.comissaoCents - r.estornosCents;
    m.set(l.sellerId, r);
  }
  return [...m.values()].sort((a, b) => b.aPagarCents - a.aPagarCents);
}
