import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bps, comissaoDaVenda, estornoDaDevolucao, resumoComissoes, type Vendedor } from '../../server/modules/comissoes/comissao.ts';

const ana: Vendedor = { id: 'ana', name: 'Ana', rateBps: 250, porCategoria: { bebidas: 100 } };

test('comissão por taxa e por categoria, arredondando meio para cima', () => {
  assert.equal(bps(199, 250), 5); // 4,975 → 5
  const l = comissaoDaVenda(ana, 'v1', [
    { category: 'mercearia', netCents: 10_000 },
    { category: 'bebidas', netCents: 5000 },
    { category: 'mercearia', netCents: 2000 },
  ])!;
  assert.equal(l.baseCents, 17_000);
  assert.equal(l.amountCents, 300 + 50);
  assert.equal(comissaoDaVenda({ ...ana, active: false }, 'v2', [{ category: 'x', netCents: 100 }]), null);
  assert.equal(comissaoDaVenda({ ...ana, rateBps: 0, porCategoria: undefined }, 'v3', [{ category: 'x', netCents: 100 }]), null);
  assert.throws(() => comissaoDaVenda({ ...ana, rateBps: 10_001 }, 'v', []), /Percentual/);
});

test('estorno proporcional nunca passa da comissão original', () => {
  const l = comissaoDaVenda(ana, 'v1', [{ category: 'mercearia', netCents: 10_000 }])!; // 250
  const e1 = estornoDaDevolucao(l, 0, 4000, 'd1')!;
  assert.equal(e1.amountCents, -100);
  const e2 = estornoDaDevolucao(l, 100, 10_000, 'd2')!;
  assert.equal(e2.amountCents, -150);
  assert.equal(estornoDaDevolucao(l, 250, 1000, 'd3'), null);
  const r = resumoComissoes([ana], [l, e1, e2]);
  assert.deepEqual(r[0], { sellerId: 'ana', name: 'Ana', vendas: 1, baseCents: 0, comissaoCents: 250, estornosCents: 250, aPagarCents: 0 });
});
