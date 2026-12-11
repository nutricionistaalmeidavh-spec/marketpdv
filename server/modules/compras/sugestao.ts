/**
 * Sugestão de compra pelo giro e estoque mínimo.
 * Tudo em milésimos (quantidade) e centavos (dinheiro); nada de ponto flutuante no resultado.
 *
 * Regra, para cada produto:
 *   giro diário = média ponderada (últimos 7 dias pesam `pesoRecente`, a janela inteira o resto),
 *                 contando só dias em que havia estoque (dia zerado não é "dia sem venda").
 *   alvo        = giro × (prazo do fornecedor + dias de cobertura) + estoque mínimo
 *   sugerido    = alvo − estoque atual − pedidos em aberto, arredondado PARA CIMA à embalagem.
 */

export interface ProdutoCompra {
  productId: string;
  name: string;
  /** Venda por dia, do mais antigo ao mais recente, em milésimos. */
  vendasDiarias: number[];
  /** Mesmo tamanho de vendasDiarias; true = o produto ficou sem estoque naquele dia. */
  diasSemEstoque?: boolean[];
  estoqueMilli: number;
  minimoMilli?: number;
  pedidoAbertoMilli?: number;
  /** Embalagem de compra (caixa com 12 = 12000). Padrão 1 un. */
  embalagemMilli?: number;
  custoUnitario?: number; // centavos por unidade inteira (1000 milésimos)
  prazoDias?: number;
  fornecedorId?: string;
}

export interface ParametrosSugestao {
  coberturaDias: number;
  prazoPadraoDias: number;
  pesoRecente: number; // 0..1
}

export const PARAMETROS_PADRAO: ParametrosSugestao = { coberturaDias: 14, prazoPadraoDias: 3, pesoRecente: 0.6 };

export type Urgencia = 'ruptura' | 'urgente' | 'normal';

export interface Sugestao {
  productId: string;
  name: string;
  fornecedorId?: string;
  giroDiarioMilli: number;
  diasDeEstoque: number | null; // null = sem giro
  sugeridoMilli: number;
  embalagens: number;
  custoEstimado: number | null;
  urgencia: Urgencia;
  motivo: string;
}

function media(vendas: number[], semEstoque: boolean[] | undefined, from: number): number | null {
  let soma = 0;
  let dias = 0;
  for (let i = from; i < vendas.length; i++) {
    if (semEstoque?.[i]) continue;
    soma += vendas[i];
    dias++;
  }
  return dias ? soma / dias : null;
}

export function giroDiario(p: Pick<ProdutoCompra, 'vendasDiarias' | 'diasSemEstoque'>, pesoRecente = PARAMETROS_PADRAO.pesoRecente): number {
  const v = p.vendasDiarias;
  if (!v.length) return 0;
  const total = media(v, p.diasSemEstoque, 0);
  const recente = media(v, p.diasSemEstoque, Math.max(0, v.length - 7));
  if (total == null) return 0;
  const g = recente == null ? total : recente * pesoRecente + total * (1 - pesoRecente);
  return Math.round(g);
}

function validar(p: ProdutoCompra) {
  const inteiro = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  if (!Array.isArray(p.vendasDiarias) || p.vendasDiarias.length > 366 || !p.vendasDiarias.every(inteiro))
    throw new Error(`Histórico de vendas inválido em ${p.productId}`);
  if (!Number.isSafeInteger(p.estoqueMilli)) throw new Error(`Estoque inválido em ${p.productId}`);
  for (const k of ['minimoMilli', 'pedidoAbertoMilli', 'prazoDias', 'custoUnitario'] as const)
    if (p[k] != null && !inteiro(p[k])) throw new Error(`${k} inválido em ${p.productId}`);
  if (p.embalagemMilli != null && (!Number.isSafeInteger(p.embalagemMilli) || p.embalagemMilli <= 0))
    throw new Error(`Embalagem inválida em ${p.productId}`);
}

export function sugerirCompra(produtos: ProdutoCompra[], params: Partial<ParametrosSugestao> = {}): Sugestao[] {
  const cfg = { ...PARAMETROS_PADRAO, ...params };
  if (!(cfg.pesoRecente >= 0 && cfg.pesoRecente <= 1)) throw new Error('Peso recente deve estar entre 0 e 1');
  const out: Sugestao[] = [];
  for (const p of produtos) {
    validar(p);
    const giro = giroDiario(p, cfg.pesoRecente);
    const prazo = p.prazoDias ?? cfg.prazoPadraoDias;
    const minimo = p.minimoMilli ?? 0;
    const disponivel = Math.max(0, p.estoqueMilli) + (p.pedidoAbertoMilli ?? 0);
    const alvo = giro * (prazo + cfg.coberturaDias) + minimo;
    const falta = alvo - disponivel;
    if (falta <= 0) continue;
    // Sem giro e acima do mínimo: não compra produto parado.
    if (giro === 0 && disponivel >= minimo) continue;
    const emb = p.embalagemMilli ?? 1000;
    const embalagens = Math.ceil(falta / emb);
    const sugerido = embalagens * emb;
    const diasDeEstoque = giro > 0 ? Math.floor(Math.max(0, p.estoqueMilli) / giro) : null;
    const urgencia: Urgencia =
      p.estoqueMilli <= 0 ? 'ruptura' : diasDeEstoque != null && diasDeEstoque <= prazo ? 'urgente' : p.estoqueMilli <= minimo ? 'urgente' : 'normal';
    const motivo =
      giro === 0
        ? 'Abaixo do estoque mínimo, sem vendas recentes'
        : `Vende ${fmtQtd(giro)}/dia; estoque dura ${diasDeEstoque} dia(s), entrega em ${prazo}`;
    out.push({
      productId: p.productId,
      name: p.name,
      fornecedorId: p.fornecedorId,
      giroDiarioMilli: giro,
      diasDeEstoque,
      sugeridoMilli: sugerido,
      embalagens,
      custoEstimado: p.custoUnitario != null ? Math.round((sugerido * p.custoUnitario) / 1000) : null,
      urgencia,
      motivo,
    });
  }
  const ordem: Urgencia[] = ['ruptura', 'urgente', 'normal'];
  return out.sort(
    (a, b) => ordem.indexOf(a.urgencia) - ordem.indexOf(b.urgencia) || (a.diasDeEstoque ?? 1e9) - (b.diasDeEstoque ?? 1e9) || a.name.localeCompare(b.name, 'pt-BR'),
  );
}

/** Agrupa por fornecedor para virar rascunho de pedido de compra. */
export function agruparPorFornecedor(s: Sugestao[]): Map<string, Sugestao[]> {
  const m = new Map<string, Sugestao[]>();
  for (const x of s) {
    const k = x.fornecedorId ?? 'sem-fornecedor';
    m.set(k, [...(m.get(k) ?? []), x]);
  }
  return m;
}

export function fmtQtd(milli: number): string {
  const v = milli / 1000;
  return v.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
}
