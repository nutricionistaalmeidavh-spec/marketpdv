import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { drawerPulse, pair, receiptBytes, receiptText, toPrintable } from '../../src/features/peripherals/escpos.ts';
import { parseScaleFrame, stableCapture } from '../../src/features/peripherals/scale.ts';
import { claim, enqueue, finish, jobBytes, queueWorker, retry, type PrintQueue } from '../../server/modules/peripherals/queue.ts';
import { privateHost, sendTcp, validatePrinter, type PrinterProfile } from '../../server/modules/peripherals/transport.ts';

const receipt = {
  store: { name: 'Mercado Bom Preço', document: 'CNPJ 11.222.333/0001-81' },
  number: 154,
  at: new Date('2026-12-11T15:30:00Z'),
  operator: 'João',
  lines: [{ name: 'Arroz Tipo 1 5 kg', qty: 1000, unit: 'un' as const, price: 2790, total: 2790 }, { name: 'Banana prata', qty: 1250, unit: 'kg' as const, price: 699, total: 874 }],
  subtotal: 3664, discount: 0, total: 3664,
  payments: [{ label: 'Dinheiro', amount: 5000 }], change: 1336,
};

test('cupom 58 mm e 80 mm respeita a largura e não tem acento', () => {
  for (const [paper, cols] of [['58mm', 32], ['80mm', 48]] as const) {
    const lines = receiptText(receipt, paper);
    assert.ok(lines.every((l) => l.length <= cols), paper);
    assert.ok(lines.some((l) => l.includes('CUPOM NAO FISCAL')));
    assert.ok(lines.some((l) => /Troco\s+13,36$/.test(l)));
    assert.ok(lines.some((l) => l.includes('1,250kg x 6,99')));
  }
  assert.equal(toPrintable('Pão de açúcar – ç'), 'Pao de acucar - c');
  assert.equal(pair('Total', '10,00', 20).length, 20);
});

test('bytes ESC/POS: init, corte e gaveta ao final', () => {
  const b = receiptBytes(['Teste'], { drawer: { pin: 0, on: 25, off: 250 } });
  assert.deepEqual([...b.slice(0, 2)], [0x1b, 0x40]);
  assert.deepEqual([...b.slice(-5)], [0x1b, 0x70, 0, 25, 250]);
  assert.throws(() => drawerPulse({ pin: 0, on: 0, off: 1 }), /inválido/);
});

test('balança: quadros e duas leituras estáveis', () => {
  assert.deepEqual(parseScaleFrame('\x02001250\x03', 'generica'), { stable: true, status: 'ok', grams: 1250 });
  assert.equal(parseScaleFrame('1,250 kg').grams, 1250);
  assert.equal(parseScaleFrame('ST,GS,  0.735kg').grams, 735);
  assert.equal(parseScaleFrame('I').status, 'unstable');
  assert.equal(parseScaleFrame('-0.010').status, 'negative');
  assert.throws(() => parseScaleFrame('abc'), /não reconhecido/);
  const cap = stableCapture(2);
  assert.equal(cap(parseScaleFrame('1250')), null);
  assert.equal(cap(parseScaleFrame('I')), null);
  assert.equal(cap(parseScaleFrame('1251')), null);
  assert.equal(cap(parseScaleFrame('1252'))?.grams, 1252);
});

const printer: PrinterProfile = { id: 'p1', name: 'Caixa', transport: 'tcp', host: '127.0.0.1', port: 9100, paper: '80mm', drawer: true, active: true };

test('perfil de impressora aceita só IP privado e caminhos conhecidos', () => {
  assert.ok(privateHost('192.168.0.50'));
  assert.ok(!privateHost('8.8.8.8'));
  assert.throws(() => validatePrinter({ ...printer, host: '8.8.8.8' }), /rede local/);
  assert.throws(() => validatePrinter({ ...printer, transport: 'device', path: '/etc/passwd' }), /USB/);
  assert.doesNotThrow(() => validatePrinter({ ...printer, transport: 'device', path: '/dev/usb/lp0' }));
});

test('fila: chave única, falha vira incerto, reenvio conferido sem reabrir gaveta', async () => {
  let q: PrintQueue = { jobs: [] };
  ({ queue: q } = enqueue(q, printer, { id: 'j1', key: 'venda:1', bytes: receiptBytes(['x']), drawer: { pin: 0, on: 25, off: 250 } }, 1));
  ({ queue: q } = enqueue(q, printer, { id: 'j2', key: 'venda:1', bytes: receiptBytes(['x']) }, 2));
  assert.equal(q.jobs.length, 1);
  assert.deepEqual([...jobBytes(q.jobs[0]).slice(-5)], [0x1b, 0x70, 0, 25, 250]);
  q = finish(claim(q, 'j1'), 'j1', false, 'sem papel');
  assert.equal(q.jobs[0].status, 'incerto');
  assert.throws(() => retry(q, 'j1', { confirmed: false, reason: 'x' }), /Confira/);
  q = retry(q, 'j1', { confirmed: true, reason: 'Papel trocado, cupom não saiu' });
  assert.equal(q.jobs[0].drawer, null);

  // worker envia por TCP para um servidor local
  const received: Buffer[] = [];
  const srv = createServer((s) => s.on('data', (d) => received.push(d)));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  let state = q;
  const kick = queueWorker({ read: () => state, write: (v) => (state = v) }, () => ({ ...printer, port }), (p, b) => sendTcp(p.host!, p.port!, b));
  await kick();
  await new Promise((r) => setTimeout(r, 50));
  srv.close();
  assert.equal(state.jobs[0].status, 'enviado');
  assert.deepEqual([...Buffer.concat(received).subarray(0, 2)], [0x1b, 0x40]);
});
