// Fluxo ponta a ponta com o servidor local: primeiro acesso, venda gravada no banco,
// sair e entrar de novo. Uso: npm run e2e:auth (gera docs/screenshots/login*.png).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const data = mkdtempSync(join(tmpdir(), 'mpdv-e2e-'));
const api = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/main.ts'], {
  env: { ...process.env, MARKETPDV_DATA: data, MARKETPDV_PORT: '4317' },
  stdio: 'ignore',
});
const web = spawn('npx', ['vite', '--port', '5173', '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' });
const base = 'http://127.0.0.1:5173/';

async function waitFor(url) {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url)).ok) return; } catch { /* subindo */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('não subiu: ' + url);
}

const PASS = 'senha-forte-123';
try {
  await waitFor('http://127.0.0.1:4317/api/health');
  await waitFor(base);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 2 });

  await page.goto(base);
  await page.getByRole('heading', { name: 'Primeiro acesso' }).waitFor();
  await page.screenshot({ path: 'docs/screenshots/primeiro-acesso.png' });
  await page.getByLabel('Seu nome').fill('Victor Almeida');
  await page.getByLabel('Login').fill('victor');
  await page.getByLabel('Senha', { exact: true }).fill(PASS);
  await page.getByLabel('Confirme a senha').fill(PASS);
  await page.getByRole('button', { name: 'Criar administrador' }).click();

  await page.getByTestId('total').waitFor();
  assert.ok((await page.locator('.operator').textContent()).includes('Victor Almeida'));

  // P1: vender exige caixa aberto. Abre com R$ 100,00 de fundo de troco.
  await page.getByRole('heading', { name: 'Abrir caixa' }).waitFor();
  await page.screenshot({ path: 'docs/screenshots/abrir-caixa.png' });
  await page.getByLabel('Fundo de troco').fill('100,00');
  await page.getByRole('button', { name: 'Abrir caixa' }).click();
  await page.getByRole('status').filter({ hasText: 'Caixa aberto' }).waitFor();

  // Venda pelo leitor de código de barras e pagamento em dinheiro.
  const scanner = page.locator('#ean');
  const ean = await page.evaluate(async () => (await import('/src/data/catalog.ts')).PRODUCTS[0].ean);
  await scanner.fill(ean);
  await scanner.press('Enter');
  await page.keyboard.press('F10');
  await page.locator('#recebido').fill('100,00');
  await page.getByRole('button', { name: /Confirmar e finalizar/ }).click();
  await page.getByRole('status').filter({ hasText: 'Nº 000001 finalizada' }).waitFor();

  const last = await page.evaluate(async () => (await fetch('/api/sales/last')).json());
  assert.equal(last.sale.number, 1);
  assert.equal(last.nextNumber, 2);

  // P1: pagamento misto (R$ 10 no Pix com QR + restante no débito).
  await scanner.fill(ean);
  await scanner.press('Enter');
  await scanner.fill(ean);
  await scanner.press('Enter');
  await page.keyboard.press('F10');
  await page.getByRole('radio', { name: 'Pix' }).click();
  await page.locator('#valor-forma').fill('10,00');
  await page.getByRole('button', { name: 'Lançar forma de pagamento' }).click();
  await page.getByTestId('pix-payload').waitFor();
  await page.getByRole('radio', { name: 'Débito' }).click();
  await page.getByRole('button', { name: 'Lançar forma de pagamento' }).click();
  await page.screenshot({ path: 'docs/screenshots/pagamento-misto.png' });
  await page.getByRole('button', { name: /Confirmar e finalizar/ }).click();
  await page.getByRole('status').filter({ hasText: 'Nº 000002 finalizada' }).waitFor();
  const second = await page.evaluate(async () => (await fetch('/api/sales/last')).json());
  assert.deepEqual(second.sale.payments.map((p) => p.method), ['pix', 'debito']);

  // P1: sangria e fechamento com contagem por cédula.
  await page.keyboard.press('F12');
  await page.getByRole('button', { name: 'Sangria' }).click();
  await page.getByLabel('Valor').fill('50,00');
  await page.getByRole('button', { name: 'Registrar' }).click();
  await page.getByRole('status').filter({ hasText: 'Sangria de R$ 50,00' }).waitFor();
  const cur = await page.evaluate(async () => (await fetch('/api/cash/current')).json());
  const expected = cur.summary.expectedCash;
  await page.keyboard.press('F12');
  await page.getByRole('button', { name: 'Fechar caixa' }).click();
  // conta em notas de R$ 1,00 (moeda) para bater com o esperado, menos R$ 1,00 de diferença
  // conta tudo em moedas de 1 centavo, faltando R$ 1,00
  await page.getByLabel('Quantidade de R$ 0,01').fill(String(expected - 100));
  await page.screenshot({ path: 'docs/screenshots/fechar-caixa.png' });
  await page.getByRole('button', { name: 'Fechar caixa' }).last().click();
  await page.getByTestId('diferenca').waitFor();
  assert.equal((await page.getByTestId('diferenca').textContent()).replace(/\s/g, ' '), '-R$ 1,00');
  await page.screenshot({ path: 'docs/screenshots/caixa-fechado.png' });
  await page.getByRole('button', { name: 'Concluir' }).click();
  await page.getByRole('heading', { name: 'Abrir caixa' }).waitFor();

  // Sair (caixa fechado) e entrar de novo.
  await page.getByRole('button', { name: 'Sair' }).click();
  await page.getByRole('heading', { name: 'Entrar' }).waitFor();
  await page.screenshot({ path: 'docs/screenshots/login.png' });
  await page.getByLabel('Login').fill('victor');
  await page.getByLabel('Senha').fill('errada-123456');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByRole('alert').filter({ hasText: 'Login ou senha inválidos' }).waitFor();
  await page.getByLabel('Senha').fill(PASS);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByTestId('total').waitFor();

  await browser.close();
  console.log('fluxo com login ok');
} finally {
  api.kill();
  web.kill();
  rmSync(data, { recursive: true, force: true });
}
