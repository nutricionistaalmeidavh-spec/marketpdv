import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agruparPorFornecedor, giroDiario, sugerirCompra, type ProdutoCompra } from '../../server/modules/compras/sugestao.ts';

const base = (o: Partial<ProdutoCompra>): ProdutoCompra => ({ productId: 'p', name: 'Produto', vendasDiarias: [], estoqueMilli: 0, ...o });

test('giro: pondera os últimos 7 dias e ignora dias sem estoque', () => {
  const v = [...Array(21).fill(1000), ...Array(7).fill(3000)];
  // total = (21*1 + 7*3)/28 = 1,5 un; recente = 3 un; 0,6*3 + 0,4*1,5 = 2,4 un
  assert.equal(giroDiario({ vendasDiarias: v }), 2400);
  // dia zerado por ruptura não puxa o giro para baixo
  assert.equal(giroDiario({ vendasDiarias: [2000, 0, 2000], diasSemEstoque: [false, true, false] }, 0), 2000);
  assert.equal(giroDiario({ vendasDiarias: [] }), 0);
});

test('sugestão arredonda para a embalagem, desconta pedido aberto e ordena por urgência', () => {
  const s = sugerirCompra(
    [
      base({ productId: 'leite', name: 'Leite', vendasDiarias: Array(28).fill(12_000), estoqueMilli: 30_000, minimoMilli: 12_000, embalagemMilli: 12_000, custoUnitario: 389, prazoDias: 2, fornecedorId: 'f1' }),
      base({ productId: 'arroz', name: 'Arroz', vendasDiarias: Array(28).fill(2000), estoqueMilli: 0, embalagemMilli: 10_000, fornecedorId: 'f2' }),
      base({ productId: 'sabao', name: 'Sabão', vendasDiarias: Array(28).fill(1000), estoqueMilli: 100_000 }),
      base({ productId: 'parado', name: 'Parado', vendasDiarias: Array(28).fill(0), estoqueMilli: 5000, minimoMilli: 2000 }),
      base({ productId: 'minimo', name: 'Pilha', vendasDiarias: Array(28).fill(0), estoqueMilli: 1000, minimoMilli: 6000 }),
      base({ productId: 'aberto', name: 'Café', vendasDiarias: Array(28).fill(1000), estoqueMilli: 2000, pedidoAbertoMilli: 20_000 }),
    ],
    { coberturaDias: 14, prazoPadraoDias: 3 },
  );
  assert.deepEqual(s.map((x) => x.productId), ['arroz', 'leite', 'minimo']);
  const leite = s.find((x) => x.productId === 'leite')!;
  // alvo = 12 × (2 + 14) + 12 = 204 un; falta 174 → 15 caixas de 12 = 180 un
  assert.equal(leite.sugeridoMilli, 180_000);
  assert.equal(leite.embalagens, 15);
  assert.equal(leite.custoEstimado, 180 * 389);
  assert.equal(leite.urgencia, 'urgente');
  assert.equal(s[0].urgencia, 'ruptura');
  assert.equal(s.find((x) => x.productId === 'minimo')!.sugeridoMilli, 5000);
  assert.deepEqual([...agruparPorFornecedor(s).keys()], ['f2', 'f1', 'sem-fornecedor']);
});

test('sugestão recusa dados inválidos', () => {
  assert.throws(() => sugerirCompra([base({ vendasDiarias: [1.5] })]), /Histórico/);
  assert.throws(() => sugerirCompra([base({ embalagemMilli: 0 })]), /Embalagem/);
  assert.throws(() => sugerirCompra([], { pesoRecente: 2 }), /Peso/);
});
