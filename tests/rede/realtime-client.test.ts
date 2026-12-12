import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backoffDelay, connectRealtime, type SocketLike } from '../../src/features/rede/realtime-client.ts';

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: string[] = [];
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  send(d: string) {
    this.sent.push(d);
  }
  close() {}
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  msg(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  drop(code = 1006, reason = '') {
    this.onclose?.({ code, reason });
  }
}

function harness(token: string | null = 'tok') {
  const sockets: FakeSocket[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const changes: unknown[] = [];
  const statuses: string[] = [];
  const client = connectRealtime({
    url: 'wss://192.168.0.10:3211/ws/movel',
    token,
    onChange: (t, r) => changes.push([t, r]),
    onStatus: (s) => statuses.push(s),
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    clearTimer: () => {},
    random: () => 0.5,
  });
  return { client, sockets, timers, changes, statuses };
}

test('backoff cresce, tem teto e jitter', () => {
  assert.equal(backoffDelay(0, 500, 15_000, () => 0), 250);
  assert.equal(backoffDelay(0, 500, 15_000, () => 1), 500);
  assert.equal(backoffDelay(3, 500, 15_000, () => 1), 4000);
  assert.equal(backoffDelay(50, 500, 15_000, () => 1), 15_000);
});

test('cliente: autentica, aplica avisos em ordem e pede recarga completa quando pula revisão', () => {
  const h = harness();
  const s = h.sockets[0];
  s.open();
  assert.deepEqual(JSON.parse(s.sent[0]), { type: 'auth', token: 'tok' });
  s.msg({ type: 'ready', revision: 5 });
  s.msg({ type: 'changed', revision: 6, topics: ['estoque'] });
  s.msg({ type: 'changed', revision: 9, topics: ['precos'] });
  s.msg({ type: 'heartbeat', revision: 9 });
  assert.deepEqual(h.changes, [['tudo', 5], [['estoque'], 6], ['tudo', 9]]);
  assert.equal(h.client.status, 'online');
});

test('cliente: reconecta com backoff e recarrega o que perdeu offline', () => {
  const h = harness();
  h.sockets[0].open();
  h.sockets[0].msg({ type: 'ready', revision: 1 });
  h.sockets[0].drop();
  assert.equal(h.client.status, 'offline');
  assert.equal(h.timers.length, 1);
  h.timers[0].fn();
  h.sockets[1].open();
  h.sockets[1].msg({ type: 'ready', revision: 4 });
  assert.deepEqual(h.changes.at(-1), ['tudo', 4]);
  h.sockets[1].drop();
  h.sockets[1].drop; // segundo atraso volta ao início porque o ready zerou as tentativas
  assert.equal(h.timers[1].ms, h.timers[0].ms);
});

test('cliente: credencial revogada para de tentar; stop encerra', () => {
  const h = harness();
  h.sockets[0].open();
  h.sockets[0].drop(1008, 'Credential revoked');
  assert.equal(h.client.status, 'revogado');
  assert.equal(h.timers.length, 0);
  const g = harness(null);
  g.sockets[0].open();
  assert.equal(g.sockets[0].sent.length, 0, 'caixa principal usa sessão local, sem token');
  g.client.stop();
  g.sockets[0].drop();
  assert.equal(g.timers.length, 0);
});
