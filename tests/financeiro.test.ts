import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addMonths, isCivil } from '../src/features/financeiro/datas.ts';
import { allocateCents, RuleError } from '../src/features/financeiro/erros.ts';
import {
  addInterest, balanceOf, board, cancelAccount, cashForecast, createAccount, editInstallment, emptyFinance,
  filterAccounts, generateRecurrences, projectedFlow, saveRule, settle, statusOf,
} from '../src/features/financeiro/contas.ts';
import { bankBalance, ignoreEntry, importOfx, parseOfx, reconcile, suggestMatches, type BankState } from '../src/features/financeiro/ofx.ts';
import { cardForecast, cardSchedule } from '../src/features/financeiro/cartao.ts';
import { buildDre } from '../src/features/financeiro/dre.ts';
import { demoCtx, demoFinance, demoSales } from '../src/features/gestao/demo.ts';
import { dayInStore } from '../src/features/relatorios/analise.ts';
import type { SaleRecord } from '../src/features/relatorios/tipos.ts';

const ctx = () => demoCtx('2026-12-11T15:00:00.000Z');
const OFX = readFileSync(new URL('./fixtures/extrato.ofx', import.meta.url), 'utf8');

test('addMonths preserva o dia e respeita o fim do mês', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonths('2026-11-15', 3), '2027-02-15');
  assert.ok(isCivil('2026-02-28') && !isCivil('2026-02-30') && !isCivil('26-1-1'));
});

test('allocateCents não perde centavos', () => {
  assert.deepEqual(allocateCents([1, 1, 1], 100), [34, 33, 33]);
  assert.equal(allocateCents([3, 7, 11], 999).reduce((a, b) => a + b), 999);
});

test('conta parcelada divide o total, é idempotente e rejeita reenvio divergente', () => {
  const s = emptyFinance();
  const c = ctx();
  const input = { kind: 'pagar' as const, category: 'mercadoria' as const, name: 'NF 1', amount: 10000, due: '2026-12-31', installments: 3, splitTotal: true, requestId: 'r1' };
  const parts = createAccount(s, input, c);
  assert.deepEqual(parts.map((a) => [a.amount, a.due]), [[3334, '2026-12-31'], [3333, '2027-01-31'], [3333, '2027-02-28']]);
  assert.equal(createAccount(s, input, c)[0].id, parts[0].id);
  assert.equal(s.accounts.length, 3);
  assert.throws(() => createAccount(s, { ...input, amount: 9000 }, c), RuleError);
  assert.throws(() => createAccount(s, { ...input, requestId: undefined }, c), /Identificador/);
});

test('baixa parcial, saldo, status e bloqueio acima do saldo', () => {
  const s = emptyFinance();
  const c = ctx();
  const [a] = createAccount(s, { kind: 'receber', category: 'fiado', name: 'Fiado', amount: 5000, due: '2026-12-01' }, c);
  assert.equal(statusOf(a, '2026-12-11'), 'vencida');
  settle(s, { id: a.id, amount: 2000, method: 'pix', settlementId: 'b1' }, c);
  settle(s, { id: a.id, amount: 2000, method: 'pix', settlementId: 'b1' }, c); // reenvio
  assert.equal(balanceOf(a), 3000);
  assert.equal(statusOf(a, '2026-12-11'), 'parcial');
  assert.throws(() => settle(s, { id: a.id, amount: 3001, method: 'pix' }, c), /acima do saldo/);
  assert.throws(() => cancelAccount(s, { id: a.id, reason: 'erro' }), /baixa/);
  settle(s, { id: a.id, amount: 3000, method: 'dinheiro' }, c);
  assert.equal(statusOf(a, '2026-12-11'), 'liquidada');
});

test('cancelamento exige motivo e zera saldo; edição só no mesmo mês', () => {
  const s = emptyFinance();
  const [a] = createAccount(s, { kind: 'pagar', category: 'operacional', name: 'Luz', amount: 9000, due: '2026-12-10' }, ctx());
  assert.throws(() => editInstallment(s, { id: a.id, amount: 9100, due: '2027-01-02' }), /mês original/);
  editInstallment(s, { id: a.id, amount: 9100, due: '2026-12-12' });
  assert.throws(() => cancelAccount(s, { id: a.id, reason: ' ' }), /motivo/);
  cancelAccount(s, { id: a.id, reason: 'Lançada em duplicidade' });
  assert.equal(balanceOf(a), 0);
  assert.equal(statusOf(a, '2026-12-11'), 'cancelada');
});

test('juros viram conta vinculada e idempotente', () => {
  const s = emptyFinance();
  const c = ctx();
  const [a] = createAccount(s, { kind: 'pagar', category: 'operacional', name: 'Água', amount: 8000, due: '2026-12-01' }, c);
  const j = addInterest(s, { id: a.id, amount: 160, reason: 'Multa 2%', requestId: 'j1' }, c);
  assert.equal(addInterest(s, { id: a.id, amount: 160, reason: 'Multa 2%', requestId: 'j1' }, c).id, j.id);
  assert.equal(j.interestOf, a.id);
  assert.equal(a.amount, 8000);
});

test('recorrência gera uma vez por mês, respeita limite e pausa', () => {
  const s = emptyFinance();
  const c = ctx();
  saveRule(s, { id: 'aluguel', name: 'Aluguel', kind: 'pagar', category: 'operacional', party: 'Imob', amount: 450000, start: '2026-10-31', competence: '2026-10-01', costCenter: '' });
  assert.equal(generateRecurrences(s, '2026-12-31', '2026-12-11', c), 3);
  assert.equal(generateRecurrences(s, '2026-12-31', '2026-12-11', c), 0);
  assert.deepEqual(s.accounts.map((a) => a.due), ['2026-10-31', '2026-11-30', '2026-12-31']);
  assert.throws(() => generateRecurrences(s, '2028-01-01', '2026-12-11', c), /12 meses/);
  s.rules[0].active = false;
  assert.equal(generateRecurrences(s, '2027-03-31', '2026-12-11', c), 0);
});

test('quadro, filtro, fluxo projetado e previsão de caixa', () => {
  const s = demoFinance('2026-12-11', ctx());
  const b = board(s.accounts, '2026-12-11');
  assert.ok(b.vencida.length >= 1 && b.a_vencer.length >= 1 && b.liquidada.length >= 1 && b.parcial.length === 1);
  assert.ok(filterAccounts(s.accounts, { q: 'maria' }, '2026-12-11').every((a) => a.party === 'Maria Oliveira'));
  const flow = projectedFlow(s.accounts);
  assert.equal(flow.saldo, flow.receber - flow.pagar);
  const f = cashForecast(s.accounts, '2026-12-11', '2027-01-31', 100000);
  assert.ok(f.length > 0);
  assert.equal(f.at(-1)!.balance, 100000 + f.reduce((n, d) => n + d.in - d.out, 0));
  assert.equal(f[0].date, '2026-12-11'); // atrasadas entram no primeiro dia
});

test('OFX SGML: valores em centavos, vírgula aceita, sem tags de fechamento', () => {
  const st = parseOfx(OFX);
  assert.equal(st.bankId, '0341');
  assert.deepEqual(st.transactions.map((t) => [t.fitid, t.date, t.amount]), [
    ['A001', '2026-12-05', -450000],
    ['A002', '2026-12-06', 48790],
    ['A003', '2026-12-07', -1290],
  ]);
  assert.equal(st.transactions[1].description, 'PIX RECEBIDO MARIA OLIVEIRA');
  assert.throws(() => parseOfx('<OFX></OFX>'), /sem transações/);
  assert.throws(() => parseOfx(OFX.replace('<FITID>A002', '<FITID>A001')), /duplicada/);
  const xml = '<OFX><BANKACCTFROM><ACCTID>1</ACCTID></BANKACCTFROM><STMTTRN><DTPOSTED>20261201</DTPOSTED><TRNAMT>10.5</TRNAMT><FITID>X1</FITID><MEMO>A &amp; B</MEMO></STMTTRN></OFX>';
  assert.deepEqual(parseOfx(xml).transactions[0], { fitid: 'X1', date: '2026-12-01', amount: 1050, description: 'A & B' });
});

test('importação OFX é idempotente e a conciliação dá baixa na conta', () => {
  const c = ctx();
  const s: BankState = { ...emptyFinance(), banks: [{ id: 'b', name: 'CC', opening: 0, active: true }], bankEntries: [] };
  const [fiado] = createAccount(s, { kind: 'receber', category: 'fiado', name: 'Fiado', party: 'Maria', amount: 48790, due: '2026-12-05' }, c);
  const [outra] = createAccount(s, { kind: 'receber', category: 'fiado', name: 'Fiado', party: 'Carlos', amount: 90000, due: '2026-12-25' }, c);
  assert.deepEqual(importOfx(s, { bankId: 'b', raw: OFX }, c), { imported: 3, skipped: 0 });
  assert.deepEqual(importOfx(s, { bankId: 'b', raw: OFX }, c), { imported: 0, skipped: 3 });
  assert.throws(() => importOfx(s, { bankId: 'b', raw: OFX.replace('487.90', '487.91') }, c), /diverge/);
  const pix = s.bankEntries.find((e) => e.fitid === 'A002')!;
  const sug = suggestMatches(s, pix.id);
  assert.equal(sug[0].account.id, fiado.id);
  assert.ok(sug[0].exact && sug.some((x) => x.account.id === outra.id));
  assert.throws(() => reconcile(s, { entryId: s.bankEntries[0].id, accountId: fiado.id }, c), /incompatível/);
  reconcile(s, { entryId: pix.id, accountId: fiado.id }, c);
  reconcile(s, { entryId: pix.id, accountId: fiado.id }, c);
  assert.equal(balanceOf(fiado), 0);
  assert.equal(fiado.settlements.length, 1);
  ignoreEntry(s, { entryId: s.bankEntries[2].id, note: 'Tarifa bancária' });
  assert.equal(bankBalance(s, 'b'), -450000 + 48790 - 1290);
});

test('previsão de cartão: débito D+1, crédito parcelado mensal, sem perder centavos', () => {
  const sale: SaleRecord = {
    id: 's', number: 7, at: '2026-12-11T15:00:00Z', operator: 'x', register: 'c', customer: 'c', status: 'concluida', lines: [], discount: 0, total: 20000,
    payments: [{ method: 'credito', amount: 10001, fee: 349, installments: 3 }, { method: 'debito', amount: 9999, fee: 99 }],
  };
  const rows = cardSchedule(sale, '2026-12-11');
  assert.deepEqual(rows.map((r) => [r.method, r.due, r.gross]), [
    ['credito', '2027-01-11', 3334], ['credito', '2027-02-11', 3334], ['credito', '2027-03-11', 3333], ['debito', '2026-12-12', 9999],
  ]);
  assert.equal(rows.filter((r) => r.method === 'credito').reduce((n, r) => n + r.net, 0), 10001 - 349);
  assert.deepEqual(cardSchedule({ ...sale, status: 'cancelada' }, '2026-12-11'), []);
  const f = cardForecast([sale], '2026-12-12', dayInStore);
  assert.equal(f.totalNet, 10001 - 349 + 9999 - 99);
  assert.equal(f.days[0].date, '2026-12-12');
});

test('DRE: CMV, taxas e despesas por competência; mercadoria e investimento fora', () => {
  const sales = demoSales('2026-12-11', 30);
  const s = demoFinance('2026-12-11', ctx());
  createAccount(s, { kind: 'pagar', category: 'investimento', name: 'Balança nova', amount: 250000, due: '2026-12-02' }, ctx());
  const period = { from: '2026-12-01', to: '2026-12-31' };
  const dre = buildDre({ sales, accounts: s.accounts, losses: 5000, period });
  const v = Object.fromEntries(dre.lines.map((l) => [l.id, l.value]));
  assert.equal(v.liquida, v.bruta + v.descontos + v.devolucoes);
  assert.equal(v.lucro_bruto, v.liquida + v.cmv + v.perdas);
  assert.equal(v.resultado, v.lucro_bruto + v.taxas + v.impostos + v.operacionais + v.outras_despesas + v.outras_receitas);
  assert.equal(v.operacionais, -(450000 + 128000 + 980000 + 19990));
  assert.equal(v.impostos, -310000);
  assert.equal(v.perdas, -5000);
  assert.ok(dre.missingCost > 0 && dre.warnings.some((w) => w.includes('sem custo')));
  assert.ok(dre.warnings.some((w) => w.includes('mercadoria')));
  assert.equal(dre.lines.find((l) => l.id === 'liquida')!.pct, 100);
});
