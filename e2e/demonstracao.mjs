// Demonstração: entra como cada pessoa e abre as telas principais, sem erro e com dados.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base = 'http://127.0.0.1:4327', server = spawn(process.execPath, ['scripts/demo.cjs'], { env: { ...process.env, MARKETPDV_PORT: '4327' }, stdio: 'inherit' });
mkdirSync('artifacts', { recursive: true });
let browser;
try {
  for (let i = 0; ; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch { /* subindo */ } if (i === 150) throw Error('Servidor indisponível'); await new Promise((r) => setTimeout(r, 200)); }
  browser = await chromium.launch({ channel: process.env.E2E_CHANNEL || undefined });
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 } }), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (n) => { await page.waitForTimeout(500); await page.screenshot({ path: `artifacts/demo-${n}.png` }); };
  await page.goto(base); await page.getByRole('button', { name: /Dona da loja/ }).waitFor(); await shot('entrada'); await page.getByRole('button', { name: /Dona da loja/ }).click();
  await page.getByRole('button', { name: /Ordens de serviço/ }).click(); await page.getByText('Conferir atendimento').waitFor(); await shot('ordens'); await page.getByRole('button', { name: /OS \d+ · Padaria Aurora/ }).first().click(); await page.getByText(/Lucro estimado/).click(); await shot('os');
  for (const [t, text] of [['resultado-os', 'Lucro das OS'], ['comissoes', 'Rafael Nunes'], ['contratos', 'Condomínio Ipê'], ['painel', 'Painel'], ['dre', 'Resultado do período'], ['estoque', 'Câmera'], ['separacao', 'Clínica Vida']]) { await page.goto(base + '/#/gestao/' + t); await page.getByText(text).locator('visible=true').first().waitFor(); await shot(t); }
  await page.request.post(base + '/api/auth/logout', { data: {} }); await page.goto(base); await page.reload(); await page.getByRole('button', { name: /Estoquista/ }).click(); await page.getByRole('heading', { name: 'Separação de peças' }).waitFor(); await shot('estoquista');
  assert.deepEqual(errors, []); console.log('Demonstração: OK');
} finally { await browser?.close(); server.kill('SIGTERM'); }
