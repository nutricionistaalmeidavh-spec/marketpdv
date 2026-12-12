/**
 * Assistente IA OPCIONAL, desligado por padrão, em nuvem e substituível.
 *
 * - A loja liga em Configurações e cola a própria chave do provedor; sem chave, nada sai da máquina.
 * - O provedor é uma interface (`AiProvider`): trocar de fornecedor é trocar o adaptador.
 * - Só vai para a nuvem um RESUMO agregado (vendas por dia, produtos mais vendidos, sugestões de
 *   compra, comissões totais). Nunca cliente, CPF, telefone, e-mail ou cupom individual;
 *   `redact` ainda limpa o texto da pergunta antes de enviar.
 * - O assistente só responde. Não executa venda, ajuste de estoque nem pedido de compra.
 */

export interface AiProvider {
  readonly name: string;
  answer(input: { system: string; question: string; context: string }): Promise<string>;
}

export interface ResumoLoja {
  periodo: { de: string; ate: string };
  vendasPorDia: { dia: string; totalCents: number; cupons: number }[];
  maisVendidos: { produto: string; qtdMilli: number; totalCents: number }[];
  sugestoesCompra?: { produto: string; sugeridoMilli: number; urgencia: string; motivo: string }[];
  comissoes?: { vendedor: string; aPagarCents: number }[];
  formasPagamento?: { forma: string; totalCents: number }[];
}

export const SYSTEM_PROMPT = `Você é o assistente de gestão do MarketPDV, um sistema de frente de caixa para mercados pequenos no Brasil.
Responda em português do Brasil, em frases curtas, para um dono de mercado sem formação técnica.
Use apenas os números do resumo fornecido. Se o resumo não tiver o dado, diga que não tem e indique qual relatório do sistema abrir.
Valores em reais no formato R$ 1.234,56. Não invente produtos, clientes ou valores.
Você só orienta: não diga que executou vendas, ajustes, pedidos ou pagamentos.`;

const PATTERNS: [RegExp, string][] = [
  [/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[CPF]'],
  [/\b[0-9A-Z]{2}\.?[0-9A-Z]{3}\.?[0-9A-Z]{3}\/?[0-9A-Z]{4}-?\d{2}\b/g, '[CNPJ]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]'],
  [/(?:\+?55\s?)?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}\b/g, '[TELEFONE]'],
  [/\b(?:\d[ -]?){13,19}\b/g, '[CARTAO]'],
];

/** Remove dados pessoais que o operador possa ter digitado na pergunta. */
export function redact(text: string): string {
  let t = String(text ?? '');
  for (const [re, rep] of PATTERNS) t = t.replace(re, rep);
  return t;
}

const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const qtd = (m: number) => (m / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });

/** Resumo em texto, limitado em tamanho. Só aceita os campos agregados do tipo ResumoLoja. */
export function buildContext(r: ResumoLoja): string {
  const linhas = [`Período: ${r.periodo.de} a ${r.periodo.ate}`, '', 'Vendas por dia:'];
  for (const d of r.vendasPorDia.slice(-62)) linhas.push(`- ${d.dia}: ${brl(d.totalCents)} em ${d.cupons} cupons`);
  linhas.push('', 'Mais vendidos:');
  for (const p of r.maisVendidos.slice(0, 30)) linhas.push(`- ${redact(p.produto)}: ${qtd(p.qtdMilli)} un/kg, ${brl(p.totalCents)}`);
  if (r.formasPagamento?.length) {
    linhas.push('', 'Formas de pagamento:');
    for (const f of r.formasPagamento) linhas.push(`- ${f.forma}: ${brl(f.totalCents)}`);
  }
  if (r.sugestoesCompra?.length) {
    linhas.push('', 'Sugestões de compra:');
    for (const s of r.sugestoesCompra.slice(0, 30)) linhas.push(`- ${redact(s.produto)}: comprar ${qtd(s.sugeridoMilli)} (${s.urgencia}) ${s.motivo}`);
  }
  if (r.comissoes?.length) {
    linhas.push('', 'Comissões a pagar:');
    for (const c of r.comissoes.slice(0, 30)) linhas.push(`- ${redact(c.vendedor)}: ${brl(c.aPagarCents)}`);
  }
  return linhas.join('\n').slice(0, 20_000);
}

export interface AssistantConfig {
  enabled: boolean;
  provider: AiProvider | null;
}

export async function ask(cfg: AssistantConfig, question: string, resumo: ResumoLoja): Promise<{ ok: true; text: string } | { ok: false; reason: string }> {
  if (!cfg.enabled || !cfg.provider) return { ok: false, reason: 'Assistente desligado. Ative em Configurações > Assistente IA.' };
  const q = redact(question).trim();
  if (!q || q.length > 500) return { ok: false, reason: 'Pergunta deve ter de 1 a 500 caracteres' };
  try {
    const text = await cfg.provider.answer({ system: SYSTEM_PROMPT, question: q, context: buildContext(resumo) });
    return { ok: true, text: text.trim() || 'Sem resposta.' };
  } catch (e) {
    // Falha da nuvem nunca trava o PDV: só avisa.
    return { ok: false, reason: `Assistente indisponível agora (${(e as Error).message}).` };
  }
}
