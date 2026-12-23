// Dados de demonstração determinísticos para as telas de Gestão (e testes), com produtos fictícios.
// Substituídos pelas vendas reais do SQLite quando o servidor do P0 estiver ligado.
import { CATEGORIES as CATS, DEMO_SERVICOS, PRODUCTS } from '../../data/catalog.ts';
import { addDays, addMonths, type CivilDate } from '../financeiro/datas.ts';
import { createAccount, emptyFinance, generateRecurrences, saveRule, settle, type Ctx } from '../financeiro/contas.ts';
import type { BankState } from '../financeiro/ofx.ts';
import type { PayMethod, SaleRecord } from '../relatorios/tipos.ts';

const CATEGORY_LABEL = new Map(CATS.map((c) => [c.id, c.label]));
const OPERATORS = ['João Silva', 'Ana Souza', 'Pedro Lima'];
const COST_RATIO: Record<string, number> = {
  mercearia: 0.72, bebidas: 0.62, higiene: 0.58, limpeza: 0.6, frios: 0.66, padaria: 0.45, hortifruti: 0.5, congelados: 0.64, pet: 0.6,
};

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Vendas dos últimos `days` dias até `today` (inclusive). */
export function demoSales(today: CivilDate, days = 60, seed = 7): SaleRecord[] {
  const rand = rng(seed);
  const out: SaleRecord[] = [];
  let number = 1000;
  for (let d = days - 1; d >= 0; d--) {
    const day = addDays(today, -d);
    const weekday = new Date(day + 'T12:00:00Z').getUTCDay();
    const count = Math.round((DEMO_SERVICOS ? (weekday === 0 ? 0 : weekday === 6 ? 5 : 8) : weekday === 6 || weekday === 5 ? 34 : weekday === 0 ? 20 : 26) * (0.8 + rand() * 0.4));
    for (let k = 0; k < count; k++) {
      const hour = 7 + Math.floor(rand() * 14);
      const minute = Math.floor(rand() * 60);
      // Horário de Brasília (UTC-3)
      const at = new Date(Date.parse(day + 'T00:00:00Z') + ((hour + 3) * 60 + minute) * 60000).toISOString();
      const nLines = 1 + Math.floor(rand() * (DEMO_SERVICOS ? 2 : 6));
      const lines = [];
      for (let i = 0; i < nLines; i++) {
        // Produtos mais vendidos aparecem mais (distribuição enviesada pelo ranking).
        const p = PRODUCTS[Math.min(PRODUCTS.length - 1, Math.floor(rand() ** 1.8 * PRODUCTS.length))];
        const byWeight = p.detail === 'kg';
        const qtyMilli = byWeight ? 300 + Math.floor(rand() * 1700) : 1000 * (1 + Math.floor(rand() * (DEMO_SERVICOS ? 1 : 3)));
        const gross = Math.round((p.price * qtyMilli) / 1000);
        const noCost = p.id === 'p20'; // um produto sem custo cadastrado, para o aviso da DRE
        lines.push({
          productId: p.id,
          code: p.ean,
          name: p.name + ' ' + p.detail,
          category: CATEGORY_LABEL.get(p.category) ?? p.category,
          qtyMilli,
          unit: byWeight ? ('kg' as const) : ('un' as const),
          gross,
          cost: noCost ? null : Math.round(gross * (COST_RATIO[p.category] ?? (p.service ? 0.4 : 0.66))),
        });
      }
      const gross = lines.reduce((n, l) => n + l.gross, 0);
      const discount = rand() < 0.1 ? Math.round(gross * 0.05) : 0;
      const total = gross - discount;
      const r = rand();
      const method: PayMethod = r < 0.3 ? 'pix' : r < 0.55 ? 'dinheiro' : r < 0.8 ? 'debito' : r < 0.97 ? 'credito' : 'fiado';
      const installments = method === 'credito' && total > 8000 ? 3 : 1;
      const fee = method === 'debito' ? Math.round(total * 0.0099) : method === 'credito' ? Math.round(total * (installments > 1 ? 0.0349 : 0.0249)) : 0;
      out.push({
        id: 'demo-' + number,
        number: number++,
        at,
        operator: OPERATORS[Math.floor(rand() * OPERATORS.length)],
        register: 'Caixa 0' + (1 + Math.floor(rand() * 2)),
        customer: method === 'fiado' ? 'Maria Oliveira' : 'Consumidor final',
        status: rand() < 0.02 ? 'cancelada' : 'concluida',
        lines,
        discount,
        total,
        payments: [{ method, amount: total, ...(fee ? { fee } : {}), ...(installments > 1 ? { installments } : {}) }],
      });
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** Contas, recorrências e uma conta bancária de exemplo. */
export function demoFinance(today: CivilDate, ctx: Ctx): BankState {
  const s: BankState = { ...emptyFinance(), banks: [], bankEntries: [] };
  const month = today.slice(0, 8) + '01';
  const start = addMonths(month, -2);
  const rules: [string, string, 'operacional' | 'impostos', number, number][] = [
    ['Aluguel da loja', 'Imobiliária Central', 'operacional', 450000, 5],
    ['Energia elétrica', 'Distribuidora de Energia', 'operacional', 128000, 12],
    ['Folha de pagamento', 'Funcionários', 'operacional', 980000, 5],
    ['Internet e telefone', 'Provedor Net', 'operacional', 19990, 15],
    ['Simples Nacional', 'Receita Federal', 'impostos', 310000, 20],
  ];
  for (const [name, party, category, amount, day] of rules) {
    const due = start.slice(0, 8) + String(day).padStart(2, '0');
    saveRule(s, { id: 'regra-' + name, name, kind: 'pagar', category, party, amount, start: due, competence: due, costCenter: 'Loja' });
  }
  generateRecurrences(s, addMonths(today, 1), today, ctx);
  // Paga tudo que venceu antes do mês atual.
  for (const a of s.accounts) if (a.due < month) settle(s, { id: a.id, amount: a.amount, method: 'boleto' }, ctx);

  const [compra] = createAccount(
    s,
    { kind: 'pagar', category: 'mercadoria', name: DEMO_SERVICOS ? 'Câmeras e gravadores NF 4471' : 'Compra mercearia NF 4471', party: DEMO_SERVICOS ? 'Distribuidora Segurança Sul' : 'Atacadão Bom Preço', amount: 1689000, due: addDays(today, -3), installments: 3, splitTotal: true, requestId: 'demo-compra-1' },
    ctx,
  );
  settle(s, { id: compra.id, amount: 300000, method: 'pix' }, ctx);
  createAccount(s, { kind: 'pagar', category: 'mercadoria', name: DEMO_SERVICOS ? 'Cabos e fontes NF 8812' : 'Bebidas NF 8812', party: DEMO_SERVICOS ? 'Atacado Elétrico' : 'Distribuidora Gelada', amount: 742050, due: addDays(today, 6) }, ctx);
  createAccount(s, { kind: 'receber', category: 'fiado', name: 'Fiado do mês', party: 'Maria Oliveira', amount: 48790, due: addDays(today, -5) }, ctx);
  createAccount(s, { kind: 'receber', category: 'fiado', name: 'Fiado do mês', party: 'Carlos Pereira', amount: 23540, due: addDays(today, 10) }, ctx);
  createAccount(s, { kind: 'receber', category: 'outras_receitas', name: DEMO_SERVICOS ? 'Contrato de manutenção mensal' : 'Aluguel de espaço (geladeira parceira)', party: DEMO_SERVICOS ? 'Condomínio Ipê' : 'Sorvetes Polar', amount: 25000, due: addDays(today, 2) }, ctx);
  s.banks.push({ id: 'banco-1', name: 'Conta corrente', opening: 1250000, active: true });
  return s;
}

/** Contador simples para ids determinísticos em demonstração. */
export function demoCtx(now: string): Ctx {
  let n = 0;
  return { now, id: () => 'id-' + (++n).toString(36).padStart(5, '0') };
}
