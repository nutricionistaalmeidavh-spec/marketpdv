// Edição Loja e Serviços com servidor real: trocar a edição, criar a OS, cobrar e conferir.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const dir = mkdtempSync(join(tmpdir(), 'marketpdv-servicos-'));
const base = 'http://127.0.0.1:4318';
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/main.ts'], { env: { ...process.env, MARKETPDV_DATA: dir, MARKETPDV_PORT: '4318', MARKETPDV_STATIC: resolve('dist') }, stdio: 'inherit' });
mkdirSync('artifacts', { recursive: true });
let browser;
try {
  for (let i = 0; ; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch { /* subindo */ } if (i === 100) throw Error('Servidor indisponível'); await new Promise((r) => setTimeout(r, 150)); }
  browser = await chromium.launch({ channel: process.env.E2E_CHANNEL || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const post = async (path, data) => { const r = await page.request.post(base + path, { data }); assert.ok(r.ok(), await r.text()); return r.json(); };
  const cmd = (action, data) => post('/api/command', { commandId: randomUUID(), action, data });
  await post('/api/auth/setup', { name: 'Dono', username: 'admin', password: 'senha-forte-123' });
  const p = { eans: [], detail: '', cost: 100, unit: 'un', minStock: 0, active: true };
  await cmd('product.save', { ...p, id: 'cam', code: '1', name: 'Câmera Bullet', category: 'Câmeras', price: 18990 });
  await cmd('product.save', { ...p, id: 'inst', code: '2', name: 'Instalação', category: 'Serviços', price: 12000, service: true });
  await cmd('stock.receive', { sku: 'cam', qty: 10000, unitCost: 9000 });
  await cmd('cash.open', { opening: 0 });

  await page.goto(base + '/'); await page.getByText('Câmera Bullet').first().waitFor();
  assert.equal(await page.getByRole('button', { name: /Ordens de serviço/ }).count(), 0, 'edição mercado não mostra OS');

  await page.goto(base + '/#/gestao/configuracoes'); await page.reload();
  await page.getByLabel('Nome da loja (sai no cupom)').fill('Loja Teste');
  await page.getByLabel('Edição').selectOption('servicos');
  await page.screenshot({ path: 'artifacts/configuracoes.png' });
  await page.locator('.op-form', { hasText: 'Edição' }).getByRole('button', { name: 'Salvar' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.edicao === 'servicos');

  await page.goto(base + '/'); await page.getByRole('button', { name: 'Ordens de serviço' }).click();
  await page.getByRole('button', { name: 'Nova OS' }).click();
  await page.getByLabel('Cliente', { exact: true }).last().fill('Padaria Aurora');
  await page.getByLabel('Serviço', { exact: true }).fill('Instalar 2 câmeras');
  await page.getByLabel('Técnico').fill('Rafael');
  await page.getByRole('button', { name: 'Pronta para cobrar' }).click();
  await page.getByText('Inclua peças ou serviços').waitFor();
  await page.getByLabel('Adicionar peça ou serviço').selectOption('cam');
  await page.getByLabel('Adicionar peça ou serviço').selectOption('inst');
  await page.getByLabel('Quantidade de Câmera Bullet').fill('2');
  await page.getByLabel('Quantidade de Instalação').fill('2');
  await page.screenshot({ path: 'artifacts/os-cadastro.png' });
  await page.getByRole('button', { name: 'Pronta para cobrar' }).click();
  await page.getByRole('button', { name: 'Cobrar no caixa' }).waitFor();
  assert.equal(await page.locator('.nav-count').textContent(), '1');
  await page.getByRole('button', { name: 'Cobrar no caixa' }).click();
  assert.match(await page.getByTestId('total').textContent(), /619,80/);
  await page.locator('.os-origin', { hasText: 'OS 1' }).waitFor();
  await page.reload(); await page.locator('.os-origin', { hasText: 'OS 1' }).waitFor();

  // A estrela não pode cobrir o nome do produto.
  await page.setViewportSize({ width: 1366, height: 768 });
  const overlap = await page.evaluate(() => [...document.querySelectorAll('.card')].some((c) => { const a = c.querySelector('.favorite-btn').getBoundingClientRect(), r = document.createRange(); r.selectNodeContents(c.querySelector('h4')); const b = r.getBoundingClientRect(), d = c.querySelector('.price').getBoundingClientRect(); return [b, d, c.querySelector('.card-info').getBoundingClientRect()].some((x) => a.left < x.right && a.right > x.left && a.top < x.bottom && a.bottom > x.top); }));
  assert.equal(overlap, false);

  await page.keyboard.press('F10'); await page.getByTestId('confirmar-pagamento').waitFor();
  await page.screenshot({ path: 'artifacts/os-pagamento.png' });
  await page.getByTestId('confirmar-pagamento').click();
  await page.getByText(/Venda Nº 000001 finalizada/).waitFor();
  const { orders } = await (await page.request.get(base + '/api/orders')).json();
  assert.deepEqual([orders[0].status, orders[0].saleNumber], ['faturada', 1]);
  const stock = await (await page.request.get(base + '/api/stock')).json();
  assert.deepEqual(stock.items.map((i) => [i.sku, i.qty]), [['cam', 8000]]);
  await page.keyboard.press('F11'); const receipt = await page.locator('#cupom').textContent();
  assert.match(receipt, /Loja Teste.*Ordem de serviço 1/s);
  assert.deepEqual(errors, []);
  console.log('Loja e Serviços: OK');
} finally { await browser?.close(); server.kill(); await new Promise((r) => server.once('exit', r)); rmSync(dir, { recursive: true, force: true }); }
