// Gera capturas da tela do caixa e roda um fluxo de venda ponta a ponta.
// Uso: npm run build && npm run screenshot
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const PORT = 4173;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}/`;

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(base)).ok) return; } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('servidor não subiu');
}

try {
  await waitForServer();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 2 });

  // 1) Tela igual à imagem de referência (venda de demonstração).
  await page.goto(`${base}?demo=1`);
  await page.getByTestId('total').waitFor();
  assert.equal(await page.getByTestId('total').textContent(), 'R$ 54,96');
  await page.screenshot({ path: 'docs/screenshots/caixa.png' });

  // 2) Fluxo: bipar código, aplicar desconto, pagar em dinheiro com troco.
  await page.evaluate(() => localStorage.clear());
  await page.goto(base);
  await page.locator('#ean').fill('7891000243218');
  await page.keyboard.press('Enter');
  await page.getByLabel('Adicionar Arroz Branco Tipo 1').click();
  assert.equal(await page.getByTestId('total').textContent(), 'R$ 36,89');
  await page.keyboard.press('F10');
  await page.locator('#recebido').fill('50,00');
  await page.getByText('Troco:').waitFor();
  await page.screenshot({ path: 'docs/screenshots/pagamento.png' });
  await page.getByRole('button', { name: 'Confirmar e finalizar' }).click();
  await page.getByText('finalizada. Troco: R$ 13,11').waitFor();
  assert.equal(await page.getByTestId('total').textContent(), 'R$ 0,00');

  // 3) Celular.
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await phone.goto(`${base}?demo=1`);
  await phone.screenshot({ path: 'docs/screenshots/caixa-celular.png', fullPage: true });

  await browser.close();
  console.log('ok: capturas em docs/screenshots/');
} finally {
  server.kill();
}
