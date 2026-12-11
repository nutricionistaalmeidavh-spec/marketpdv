import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDynamicPix, buildStaticPix, crc16, normalizePixConfig, parseBrCode } from '../../server/modules/pagamentos/pix.ts';
import { createBcbPixGateway, createPixCharges, parseValor, txidForSale, webhookSecretOk, type HttpCall, type PixGateway } from '../../server/modules/pagamentos/pix-dinamico.ts';

const config = { type: 'email' as const, key: 'Loja@Exemplo.com', name: 'Mercado São José', city: 'São Paulo' };

test('BR Code estático: CRC16-CCITT, campos e normalização', () => {
  assert.equal(crc16('123456789'), '29B1');
  const p = buildStaticPix(config, 5496, 'VENDA154');
  const f = parseBrCode(p);
  assert.equal(f.get('54'), '54.96');
  assert.equal(f.get('59'), 'MERCADO SAO JOSE');
  assert.equal(f.get('60'), 'SAO PAULO');
  assert.match(f.get('26')!, /br\.gov\.bcb\.pix.*loja@exemplo\.com/);
  assert.throws(() => parseBrCode(p.slice(0, -1) + '0'), /CRC/);
  assert.throws(() => normalizePixConfig({ ...config, type: 'cpf', key: '111.111.111-11' }), /Chave Pix inválida/);
  assert.equal(normalizePixConfig({ ...config, type: 'cpf', key: '529.982.247-25' }).key, '52998224725');
  assert.throws(() => buildStaticPix(config, 0), /Valor/);
});

test('BR Code dinâmico: uso único, location sem https e sem valor fixo', () => {
  const p = buildDynamicPix('https://pix.banco.example/qr/v2/cobv/9d36b84f', 'Mercado', 'Campinas');
  const f = parseBrCode(p);
  assert.equal(f.get('01'), '12');
  assert.equal(f.has('54'), false);
  assert.match(f.get('26')!, /25\d\dpix\.banco\.example\/qr\/v2\/cobv\/9d36b84f/);
  assert.throws(() => buildDynamicPix('javascript:alert(1)', 'M', 'C'), /Location/);
});

test('txid determinístico por venda e no formato da API Pix', () => {
  assert.equal(txidForSale('v1'), txidForSale('v1'));
  assert.notEqual(txidForSale('v1'), txidForSale('v1', 1));
  assert.match(txidForSale('v1'), /^[A-Za-z0-9]{26,35}$/);
  assert.equal(parseValor('12.34'), 1234);
  assert.throws(() => parseValor('12,34'), /inválido/);
  assert.equal(webhookSecretOk('abc', 'abc'), true);
  assert.equal(webhookSecretOk('abd', 'abc'), false);
});

function fakeGateway(opts: { fail?: boolean } = {}) {
  const charges = new Map<string, { amount: number; status: string; paid?: number }>();
  const g: PixGateway & { pay: (txid: string, cents: number) => void; creates: number } = {
    name: 'fake',
    creates: 0,
    async create(i) {
      g.creates++;
      if (opts.fail) throw new Error('timeout');
      charges.set(i.txid, { amount: i.amountCents, status: 'ATIVA' });
      return { txid: i.txid, status: 'ATIVA', location: `pix.psp.example/qr/${i.txid}` };
    },
    async get(txid) {
      const c = charges.get(txid)!;
      return { txid, status: c.status as 'ATIVA', location: '', paidCents: c.paid, endToEndId: c.paid ? 'E123' : undefined };
    },
    pay(txid, cents) {
      const c = charges.get(txid)!;
      c.status = 'CONCLUIDA';
      c.paid = cents;
    },
  };
  return g;
}

test('cobrança dinâmica: idempotente por venda, confirma por consulta e por webhook só uma vez', async () => {
  const gw = fakeGateway();
  const paid: string[] = [];
  const pix = createPixCharges({ config, gateway: gw, onPaid: (c) => paid.push(c.saleId) });
  const c1 = await pix.create('v1', 1000);
  const again = await pix.create('v1', 1000);
  assert.equal(c1, again);
  assert.equal(gw.creates, 1);
  assert.equal(c1.mode, 'dinamico');
  assert.equal(parseBrCode(c1.payload).get('01'), '12');
  assert.equal((await pix.poll('v1'))!.status, 'pendente');
  gw.pay(c1.txid, 1000);
  assert.equal((await pix.poll('v1'))!.status, 'pago');

  const c2 = await pix.create('v2', 2500);
  pix.webhook([{ endToEndId: 'E1', txid: c2.txid, valor: '25.00' }]);
  pix.webhook([{ endToEndId: 'E1', txid: c2.txid, valor: '25.00' }]);
  pix.webhook([{ endToEndId: 'E9', txid: 'desconhecido', valor: '1.00' }]);
  assert.deepEqual(paid, ['v1', 'v2']);

  const c3 = await pix.create('v3', 3000);
  assert.throws(() => pix.webhook([{ endToEndId: 'E2', txid: c3.txid, valor: '29.99' }]), /difere/);
});

test('PSP fora do ar: cai no Pix estático com confirmação manual, sem travar o caixa', async () => {
  const pix = createPixCharges({ config, gateway: fakeGateway({ fail: true }) });
  const c = await pix.create('v1', 1990);
  assert.equal(c.mode, 'estatico');
  assert.match((c as { reason: string }).reason, /PSP indisponível/);
  assert.equal(parseBrCode(c.payload).get('54'), '19.90');
  assert.equal(pix.confirmManual('v1').status, 'pago');
  const semPsp = createPixCharges({ config, gateway: null });
  assert.equal((await semPsp.create('v9', 100)).mode, 'estatico');
});

test('adaptador API Pix (BCB): OAuth com cache e PUT /v2/cob/{txid}', async () => {
  const calls: { method: string; path: string; headers: Record<string, string>; body?: string }[] = [];
  const http: HttpCall = async (r) => {
    calls.push(r);
    if (r.path === '/oauth/token') return { status: 200, body: JSON.stringify({ access_token: 'tok', expires_in: 3600 }) };
    if (r.method === 'PUT') return { status: 201, body: JSON.stringify({ txid: r.path.split('/').pop(), status: 'ATIVA', loc: { location: 'pix.psp.example/qr/abc' }, pixCopiaECola: buildDynamicPix('pix.psp.example/qr/abc', 'M', 'C') }) };
    return { status: 200, body: JSON.stringify({ txid: 'x', status: 'CONCLUIDA', pix: [{ endToEndId: 'E77', valor: '10.00' }] }) };
  };
  const gw = createBcbPixGateway({ http, clientId: 'id', clientSecret: 'segredo' });
  const txid = txidForSale('v1');
  const c = await gw.create({ txid, amountCents: 1000, expiresInSec: 600, key: 'loja@exemplo.com' });
  assert.equal(c.status, 'ATIVA');
  const put = calls.find((x) => x.method === 'PUT')!;
  assert.equal(put.path, `/v2/cob/${txid}`);
  assert.deepEqual(JSON.parse(put.body!), { calendario: { expiracao: 600 }, valor: { original: '10.00' }, chave: 'loja@exemplo.com' });
  assert.equal(put.headers.authorization, 'Bearer tok');
  const g = await gw.get(txid);
  assert.deepEqual([g.status, g.paidCents, g.endToEndId], ['CONCLUIDA', 1000, 'E77']);
  assert.equal(calls.filter((x) => x.path === '/oauth/token').length, 1, 'token reaproveitado');
  await assert.rejects(gw.create({ txid: 'curto', amountCents: 1, expiresInSec: 1, key: 'k' }), /txid/);
});
