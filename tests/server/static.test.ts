import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalServer, listen } from '../../server/http.ts';
import { freshDb } from './helpers.ts';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const update = require('../../electron/update.cjs');

test('app instalado: servidor entrega a tela, cai no index e não sai da pasta', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dist-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>MarketPDV</title>');
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)');
  writeFileSync(join(tmpdir(), 'segredo.txt'), 'x');
  const server = createLocalServer({ db: freshDb(), staticDir: dir });
  const port = await listen(server, 0);
  const get = (p: string) => fetch(`http://127.0.0.1:${port}${p}`);
  try {
    const home = await get('/');
    assert.match(home.headers.get('content-type')!, /text\/html/);
    assert.match(home.headers.get('content-security-policy')!, /default-src 'self'/);
    assert.match(await (await get('/assets/app.js')).text(), /console/);
    assert.match(await (await get('/gestao/qualquer')).text(), /MarketPDV/);
    assert.doesNotMatch(await (await get('/..%2Fsegredo.txt')).text(), /^x$/);
    assert.equal((await get('/api/nao-existe')).status, 404);
    assert.equal((await get('/api/health')).status, 200);
  } finally {
    server.close();
  }
});

test('atualização: compara versões e só aceita release oficial estável', () => {
  assert.equal(update.isNewer('v0.3.0', '0.2.9'), true);
  assert.equal(update.isNewer('v0.2.10', '0.2.9'), true);
  assert.equal(update.isNewer('v0.2.0', '0.2.0'), false);
  assert.throws(() => update.assetsFor({ tag_name: 'v1.0.0-beta', assets: [] }), /Release inválida/);
  const base = 'https://github.com/nutricionistaalmeidavh-spec/marketpdv/releases/download/v1.0.0/';
  const ok = update.assetsFor({
    tag_name: 'v1.0.0',
    assets: [
      { name: 'MarketPDV-Setup-1.0.0.exe', browser_download_url: base + 'MarketPDV-Setup-1.0.0.exe' },
      { name: 'SHA256SUMS.txt', browser_download_url: base + 'SHA256SUMS.txt' },
    ],
  });
  assert.equal(ok.installer.name, 'MarketPDV-Setup-1.0.0.exe');
  assert.throws(() => update.assetsFor({ tag_name: 'v1.0.0', assets: [{ name: 'MarketPDV-Setup-1.0.0.exe', browser_download_url: 'https://evil.example/x.exe' }] }), /ausente/);
});
