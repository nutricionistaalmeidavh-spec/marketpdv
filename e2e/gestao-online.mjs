// Gestão com o servidor local: venda real no caixa aparece no painel, conta lançada vai para o
// SQLite e a exportação XLSX sai do servidor. Uso: npm run e2e:gestao-online
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const data = mkdtempSync(join(tmpdir(), 'mpdv-gestao-'));
const api = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/main.ts'], { env: { ...process.env, MARKETPDV_DATA: data, MARKETPDV_PORT: '4317' }, stdio: 'ignore' });
const web = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '5173', '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' });
const base = 'http://127.0.0.1:5173/';
const PASS = 'senha-forte-123';

async function waitFor(url) {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url)).ok) return; } catch { /* subindo */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('não subiu: ' + url);
}

try {
  await waitFor('http://127.0.0.1:4317/api/health');
  await waitFor(base);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(base);
  await page.getByLabel('Seu nome').fill('Victor');
  await page.getByLabel('Login').fill('victor');
  await page.getByLabel('Senha', { exact: true }).fill(PASS);
  await page.getByLabel('Confirme a senha').fill(PASS);
  await page.getByRole('button', { name: 'Criar administrador' }).click();
  await page.getByTestId('total').waitFor();
  const ean = await page.evaluate(async () => (await import('/src/data/catalog.ts')).PRODUCTS[0].ean);
  await page.locator('#ean').fill(ean);
  await page.locator('#ean').press('Enter');
  await page.keyboard.press('F10');
  await page.locator('#recebido').fill('100,00');
  await page.getByRole('button', { name: /Confirmar e finalizar/ }).click();
  await page.getByRole('status').filter({ hasText: 'finalizada' }).waitFor();

  await page.getByRole('button', { name: 'Relatórios' }).click();
  await page.getByRole('button', { name: 'Dispensar primeiros passos' }).click();
  await page.locator('.kpi', { hasText: 'Vendas' }).getByText('1', { exact: true }).waitFor();
  assert.equal(await page.locator('.demo-banner').count(), 0);

  await page.getByRole('button', { name: 'Contas', exact: true }).click();
  await page.getByRole('button', { name: 'Lançar a primeira conta' }).click();
  await page.getByRole('textbox', { name: 'Descrição' }).fill('Energia elétrica');
  await page.getByLabel('Valor (R$)').fill('128,00');
  await page.getByRole('button', { name: 'Lançar', exact: true }).click();
  await page.getByText('Conta lançada').waitFor();
  const fin = await page.evaluate(async () => (await fetch('/api/financeiro')).json());
  assert.equal(fin.accounts.length, 1);
  assert.equal(fin.accounts[0].amount, 12800);

  await page.getByRole('button', { name: 'Relatórios', exact: true }).click();
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Excel (XLSX)' }).click();
  assert.match((await dl).suggestedFilename(), /\.xlsx$/);

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('gestao online: ok');
} finally {
  api.kill();
  web.kill();
  rmSync(data, { recursive: true, force: true });
}
