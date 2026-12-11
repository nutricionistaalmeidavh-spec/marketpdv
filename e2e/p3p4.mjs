// Capturas de P3 (celular, dispositivos) e P4 (sugestão, comissões, assistente, Pix) com API simulada.
// Uso: npm run screenshot:p3p4
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const PORT = 5199;
const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}/`;
const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const now = Date.now();
const API = {
  'GET /api/lan': { enabled: true, port: 4318, addresses: ['192.168.0.10'], hasCertificate: true, certificate: { validTo: null, daysLeft: 812, expired: false, expiringSoon: false } },
  'GET /api/devices': [
    { id: 'd1', name: 'Celular do estoque', role: 'movel', createdAt: now - 9e8, lastSeenAt: now - 6e5, revokedAt: null },
    { id: 'd2', name: 'Caixa 02', role: 'caixa', createdAt: now - 2e9, lastSeenAt: now - 3e4, revokedAt: null },
    { id: 'd3', name: 'Tablet antigo', role: 'movel', createdAt: now - 5e9, lastSeenAt: now - 4e9, revokedAt: now - 3e9 },
  ],
  'POST /api/command': { result: { code: 'a'.repeat(64), pin: '482913', expiresAt: now + 300_000, urls: ['https://192.168.0.10:4318/movel/#parear=' + 'a'.repeat(64)], lanEnabled: true } },
  'GET /api/compras/sugestao': [
    { productId: 'p03', name: 'Arroz Branco Tipo 1 5 kg', giroDiarioMilli: 6000, diasDeEstoque: 0, sugeridoMilli: 110_000, embalagens: 11, custoEstimado: 241_890, urgencia: 'ruptura', motivo: 'Vende 6/dia; estoque dura 0 dia(s), entrega em 3' },
    { productId: 'p02', name: 'Leite Integral Serrano 1 L', giroDiarioMilli: 18_400, diasDeEstoque: 2, sugeridoMilli: 312_000, embalagens: 26, custoEstimado: 121_368, urgencia: 'urgente', motivo: 'Vende 18,4/dia; estoque dura 2 dia(s), entrega em 2' },
    { productId: 'p01', name: 'Refrigerante Cola 2 L', giroDiarioMilli: 9200, diasDeEstoque: 6, sugeridoMilli: 120_000, embalagens: 20, custoEstimado: 71_880, urgencia: 'normal', motivo: 'Vende 9,2/dia; estoque dura 6 dia(s), entrega em 3' },
    { productId: 'p10', name: 'Detergente Neutro Brilho 500 ml', giroDiarioMilli: 3100, diasDeEstoque: 9, sugeridoMilli: 48_000, embalagens: 2, custoEstimado: 8_640, urgencia: 'normal', motivo: 'Vende 3,1/dia; estoque dura 9 dia(s), entrega em 3' },
  ],
  'GET /api/comissoes': [
    { sellerId: 's1', name: 'Ana Souza', vendas: 212, baseCents: 1_845_230, comissaoCents: 46_131, estornosCents: 1_250, aPagarCents: 44_881 },
    { sellerId: 's2', name: 'Bruno Lima', vendas: 167, baseCents: 1_302_990, comissaoCents: 32_575, estornosCents: 0, aPagarCents: 32_575 },
  ],
  'GET /api/ia': { enabled: true, hasKey: true, model: 'claude-opus-5-5' },
  'POST /api/ia/perguntar': { ok: true, text: 'O melhor dia foi sábado, 06/12: R$ 4.812,30 em 203 cupons. O arroz 5 kg está sem estoque e o leite dura só 2 dias; vale fechar o pedido desses dois hoje.' },
  'POST /api/pix/cobranca': { mode: 'dinamico', saleId: '154', amountCents: 5496, status: 'pendente', payload: '00020101021226770014br.gov.bcb.pix2555pix.psp.example/qr/v2/cob/MPx8d0c1f2a3b4c5d6e7f8a9b0c5204000053039865802BR5907MERCADO6008CAMPINAS62070503***6304ABCD' },
  'GET /lan/api/eu': { device: { id: 'd1', name: 'Celular do estoque', role: 'movel' }, user: { id: 'u', name: 'Carla (estoque)', effectivePermissions: ['stock'] } },
  'GET /lan/api/consulta': { id: 'p02', name: 'Leite Integral Serrano 1 L', price: 479, unit: 'un', stockMilli: 36_000, minMilli: 48_000, low: true },
  'POST /lan/api/parear': { ok: true, token: 'b'.repeat(64), role: 'movel' },
  'POST /lan/api/command': { result: { id: 'inv-1' }, replayed: false },
};

async function mock(page) {
  await page.route((u) => /^\/(lan\/)?api\//.test(u.pathname), (route) => {
    const u = new URL(route.request().url());
    const key = `${route.request().method()} ${u.pathname}`;
    if (key in API) return json(route, API[key]);
    return json(route, { error: 'não simulado: ' + key }, 404);
  });
  // WebSocket simulado: conecta e fica online.
  await page.addInitScript(() => {
    window.WebSocket = class {
      constructor() { this.readyState = 1; setTimeout(() => { this.onopen?.({}); this.onmessage?.({ data: JSON.stringify({ type: 'ready', revision: 1 }) }); }, 50); }
      send() {} close() {}
    };
  });
}

async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(base)).ok) return; } catch { /* subindo */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('vite não subiu');
}

try {
  await waitForServer();
  const browser = await chromium.launch();
  const desk = await browser.newPage({ viewport: { width: 1060, height: 760 }, deviceScaleFactor: 2 });
  await mock(desk);

  await desk.goto(base + 'e2e/paineis.html?p=dispositivos');
  await desk.getByText('Celular do estoque').waitFor();
  await desk.getByRole('button', { name: 'Gerar QR de pareamento' }).click();
  await desk.getByAltText('QR de pareamento').waitFor();
  assert.match(await desk.locator('.pn-pin').textContent(), /482 913/);
  await desk.screenshot({ path: 'docs/screenshots/p3-dispositivos.png', fullPage: true });

  await desk.goto(base + 'e2e/paineis.html?p=sugestao');
  await desk.getByText('Arroz Branco Tipo 1 5 kg').waitFor();
  await desk.screenshot({ path: 'docs/screenshots/p4-sugestao-compra.png', fullPage: true });

  await desk.goto(base + 'e2e/paineis.html?p=comissoes');
  await desk.getByText('Ana Souza').waitFor();
  await desk.screenshot({ path: 'docs/screenshots/p4-comissoes.png', fullPage: true });

  await desk.goto(base + 'e2e/paineis.html?p=assistente');
  await desk.getByRole('button', { name: 'Qual foi o melhor dia da semana?' }).click();
  await desk.getByText(/sábado/).waitFor();
  await desk.screenshot({ path: 'docs/screenshots/p4-assistente.png', fullPage: true });

  await desk.goto(base + 'e2e/paineis.html?p=pix');
  await desk.getByAltText(/QR Pix/).waitFor();
  await desk.screenshot({ path: 'docs/screenshots/p4-pix-dinamico.png', fullPage: true });

  const phone = await browser.newPage({ ...devices['Pixel 7'] });
  await mock(phone);
  await phone.goto(base + 'movel.html#parear=' + 'a'.repeat(64));
  await phone.getByText('Digite o PIN').waitFor();
  await phone.locator('.mv-pin').fill('482913');
  await phone.screenshot({ path: 'docs/screenshots/p3-celular-pareamento.png' });
  await phone.getByRole('button', { name: 'Parear' }).click();
  await phone.getByText('Online').waitFor();
  await phone.getByLabel('Código do produto').fill('7898080640018');
  await phone.getByLabel('Consultar').click();
  await phone.getByText('abaixo do mínimo').waitFor();
  await phone.screenshot({ path: 'docs/screenshots/p3-celular-consulta.png' });
  await phone.getByRole('tab', { name: 'Inventário' }).click();
  await phone.getByRole('button', { name: 'Começar contagem' }).click();
  for (let i = 0; i < 3; i++) {
    await phone.getByLabel('Código do produto').fill('7898080640018');
    await phone.getByLabel('Somar 1').click();
  }
  await phone.getByText('3 un').waitFor();
  await phone.screenshot({ path: 'docs/screenshots/p3-celular-inventario.png' });

  await browser.close();
  console.log('capturas P3/P4 ok');
} finally {
  server.kill();
}
