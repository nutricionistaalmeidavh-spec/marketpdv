import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTef, createTefSimulator } from '../../server/modules/pagamentos/tef.ts';
import { ask, buildContext, redact, type AiProvider, type ResumoLoja } from '../../server/modules/ia/assistente.ts';

test('TEF: aguarda cartão, aprova, não cobra duas vezes e cancela', async () => {
  const tef = createTef(createTefSimulator());
  const r = { id: 'pag-00001', amountCents: 5496, method: 'credito' as const, installments: 3 };
  assert.equal((await tef.charge(r)).status, 'aguardando_cartao');
  const ok = await tef.refresh(r.id);
  assert.equal(ok.status, 'aprovada');
  assert.ok(ok.nsu);
  assert.equal((await tef.charge(r)).nsu, ok.nsu, 'reenvio devolve a mesma aprovação');
  assert.equal((await tef.cancel(r.id)).status, 'cancelada');
  await tef.charge({ id: 'pag-00002', amountCents: 1099, method: 'debito', installments: 1 });
  assert.equal((await tef.refresh('pag-00002')).status, 'negada');
  await assert.rejects(tef.charge({ ...r, id: 'pag-00003', method: 'debito' }), /Débito/);
  await assert.rejects(tef.charge({ ...r, id: 'pag-00004', installments: 13 }), /Parcelas/);
});

const resumo: ResumoLoja = {
  periodo: { de: '2026-12-01', ate: '2026-12-07' },
  vendasPorDia: [{ dia: '2026-12-01', totalCents: 123_456, cupons: 87 }],
  maisVendidos: [{ produto: 'Leite Integral', qtdMilli: 120_000, totalCents: 57_480 }],
  comissoes: [{ vendedor: 'Ana', aPagarCents: 4500 }],
};

test('IA: remove dados pessoais da pergunta e só manda resumo agregado', async () => {
  assert.equal(redact('cliente 529.982.247-25 tel (11) 98765-4321 ana@x.com'), 'cliente [CPF] tel [TELEFONE] [EMAIL]');
  const ctx = buildContext(resumo);
  assert.match(ctx, /R\$\s1\.234,56 em 87 cupons/);
  let sent: { system: string; question: string; context: string } | null = null;
  const fake: AiProvider = { name: 'fake', answer: async (i) => ((sent = i), 'Venda boa.') };
  const r = await ask({ enabled: true, provider: fake }, 'Quanto vendi? CPF 52998224725', resumo);
  assert.deepEqual(r, { ok: true, text: 'Venda boa.' });
  assert.equal(sent!.question, 'Quanto vendi? CPF [CPF]');
  assert.match(sent!.system, /Não invente/);
});

test('IA: desligada ou fora do ar não trava nada', async () => {
  assert.equal((await ask({ enabled: false, provider: null }, 'oi', resumo)).ok, false);
  const broken: AiProvider = { name: 'x', answer: async () => { throw new Error('rede'); } };
  const r = await ask({ enabled: true, provider: broken }, 'oi', resumo);
  assert.deepEqual(r, { ok: false, reason: 'Assistente indisponível agora (rede).' });
  assert.equal((await ask({ enabled: true, provider: broken }, 'x'.repeat(501), resumo)).ok, false);
});
