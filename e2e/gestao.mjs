// Fluxo e capturas da área de Gestão (P2). Uso: npm run build && npm run screenshot:gestao
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = 4174;
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}/`;
const OFX = fileURLToPath(new URL('../tests/fixtures/extrato.ofx', import.meta.url));

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(base)).ok) return; } catch { /* subindo */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('servidor não subiu');
}

try {
  await waitForServer();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // 1) Caixa -> Relatórios abre a Gestão.
  await page.goto(`${base}?demo=1`);
  await page.getByRole('button', { name: 'Relatórios' }).click();
  await page.getByRole('heading', { name: 'Painel' }).waitFor();

  // 2) Demonstração: painel, contas, DRE, relatórios.
  await page.getByRole('button', { name: 'Dispensar primeiros passos' }).click();
  await page.getByText('Faturamento líquido').waitFor();
  await page.screenshot({ path: 'docs/screenshots/gestao-painel.png' });
  await page.getByRole('button', { name: 'Contas', exact: true }).click();
  await page.getByRole('region', { name: 'Vencidas' }).waitFor();
  await page.screenshot({ path: 'docs/screenshots/gestao-contas.png' });
  await page.getByRole('button', { name: 'DRE', exact: true }).click();
  await page.getByText('Resultado do período').waitFor();
  await page.screenshot({ path: 'docs/screenshots/gestao-dre.png' });
  await page.getByRole('button', { name: 'Relatórios', exact: true }).click();
  await page.getByRole('button', { name: 'Mês anterior' }).click();
  await page.getByText('Classe A').waitFor();
  await page.screenshot({ path: 'docs/screenshots/gestao-relatorios.png' });

  // 3) Instalação nova: onboarding, conta parcelada, baixa parcial, banco, OFX e conciliação.
  await page.goto(`${base}#/gestao/painel`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByText('Primeiros passos na Gestão').waitFor();
  await page.getByText('0 de 5').waitFor();
  await page.getByRole('button', { name: /Lance a primeira conta/ }).click();
  await page.getByRole('button', { name: 'Lançar a primeira conta' }).click();
  await page.getByRole('button', { name: 'A receber', exact: true }).last().click();
  await page.getByRole('textbox', { name: 'Descrição' }).fill('Fiado de dezembro');
  await page.getByRole('textbox', { name: 'Cliente' }).fill('Maria');
  await page.getByLabel('Valor (R$)').fill('487,90');
  await page.getByLabel('Vencimento').fill('2026-12-05');
  await page.getByRole('button', { name: 'Lançar', exact: true }).click();
  await page.getByText('Conta lançada').waitFor();
  await page.getByRole('button', { name: 'Nova conta' }).click();
  await page.getByRole('textbox', { name: 'Descrição' }).fill('Compra NF 10');
  await page.getByRole('combobox', { name: 'Categoria' }).selectOption('mercadoria');
  await page.getByLabel('Valor (R$)').fill('900,00');
  await page.getByLabel('Parcelas').fill('3');
  await page.getByRole('button', { name: 'Lançar', exact: true }).click();
  await page.getByText('3 parcelas lançadas').waitFor();
  assert.equal(await page.locator('.kan-card').count(), 4);
  await page.locator('.kan-card', { hasText: 'Compra NF 10 (1/3)' }).getByRole('button', { name: 'Pagar' }).click();
  await page.getByLabel('Valor (R$)').fill('100,00');
  await page.getByText('ficam R$ 200,00 em aberto').waitFor();
  await page.getByRole('button', { name: 'Confirmar baixa' }).click();
  await page.getByRole('region', { name: 'Parciais' }).getByText('Compra NF 10 (1/3)').waitFor();

  await page.getByRole('button', { name: 'Conciliação', exact: true }).click();
  await page.getByLabel('Saldo inicial (R$)').fill('1000,00');
  await page.getByRole('button', { name: 'Cadastrar' }).click();
  await page.getByLabel('Arquivo OFX').setInputFiles(OFX);
  await page.getByText('3 lançamentos importados').waitFor();
  await page.getByLabel('Arquivo OFX').setInputFiles(OFX);
  await page.getByText('0 lançamentos importados, 3 já existiam').waitFor();
  const pix = page.locator('tr', { hasText: 'PIX RECEBIDO' });
  await pix.getByRole('button', { name: 'Conciliar' }).click();
  await page.getByText('Conciliado', { exact: true }).waitFor();
  await page.screenshot({ path: 'docs/screenshots/gestao-conciliacao.png' });
  await page.getByText('3 de 5').waitFor();

  // 4) Persistência: recarregar mantém tudo.
  await page.reload();
  await page.getByRole('button', { name: 'Contas', exact: true }).click();
  await page.getByRole('region', { name: 'Liquidadas' }).getByText('Fiado de dezembro').waitFor();
  assert.equal(await page.getByRole('region', { name: 'Liquidadas' }).locator('.kan-card').count(), 1);

  // 5) Celular.
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await mobile.goto(`${base}?demo=1#/gestao/painel`);
  await mobile.getByText('Faturamento líquido').waitFor();
  await mobile.screenshot({ path: 'docs/screenshots/gestao-celular.png', fullPage: false });

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('gestao: fluxo ok, capturas em docs/screenshots/gestao-*.png');
} finally {
  server.kill();
}
