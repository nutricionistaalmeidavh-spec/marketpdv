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

  // Regra de pagamento da loja e o estoquista.
  await page.getByLabel('Pagamento para autorizar').selectOption('entrada');
  await page.locator('.op-form', { hasText: 'Pagamento para autorizar' }).getByRole('button', { name: 'Salvar' }).click();
  await page.goto(base + '/#/gestao/usuarios'); await page.getByRole('button', { name: 'Nova pessoa' }).click();
  await page.getByLabel('Nome', { exact: true }).fill('Léo'); await page.getByLabel('Login').fill('leo'); await page.getByLabel('Acesso').selectOption('stock'); await page.getByLabel('Senha').fill('senha-do-leo-123');
  await page.screenshot({ path: 'artifacts/pessoas.png' });
  await page.getByRole('button', { name: 'Salvar' }).click(); await page.getByRole('cell', { name: 'Estoquista' }).waitFor();

  await page.goto(base + '/'); await page.getByRole('button', { name: 'Ordens de serviço' }).click();
  await page.getByRole('button', { name: 'Nova OS' }).click();
  await page.getByLabel('Cliente', { exact: true }).last().fill('Padaria Aurora');
  await page.getByLabel('Telefone').fill('16 99999-0000');
  await page.getByLabel('Serviço', { exact: true }).fill('Instalar 2 câmeras');
  await page.getByLabel('Técnico').fill('Rafael');
  await page.getByLabel('Data e hora').fill('2027-01-05T09:00');
  await page.getByLabel('Adicionar peça ou serviço').selectOption('cam');
  await page.getByLabel('Adicionar peça ou serviço').selectOption('inst');
  await page.getByLabel('Quantidade de Câmera Bullet').fill('2');
  await page.getByLabel('Quantidade de Instalação').fill('2');
  await page.screenshot({ path: 'artifacts/os-cadastro.png' });
  await page.getByRole('button', { name: 'Salvar orçamento' }).click();
  const zap = decodeURIComponent(await page.getByRole('link', { name: 'Enviar por WhatsApp' }).getAttribute('href'));
  assert.match(zap, /wa\.me\/5516999990000.*Orçamento 1.*2 x Câmera Bullet: R\$ 379,80.*Total: R\$ 619,80/s);
  await page.getByRole('button', { name: 'Autorizar serviço' }).click();
  await page.getByText('Falta receber R$ 309,90').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Autorizar', exact: true }).isDisabled(), true);
  await page.screenshot({ path: 'artifacts/os-autorizar.png' });
  await page.getByRole('button', { name: 'Voltar' }).click();
  await page.getByRole('button', { name: 'Receber sinal' }).click(); await page.getByRole('button', { name: 'Confirmar recebimento' }).click();
  await page.getByText('Sinal recebido').waitFor();
  await page.getByRole('button', { name: 'Autorizar serviço' }).click(); await page.getByRole('button', { name: 'Autorizar', exact: true }).click();
  await page.getByText('Aguardando retirada das peças').waitFor();
  await page.screenshot({ path: 'artifacts/os-detalhe.png' });
  const saldo = async () => { const i = (await (await page.request.get(base + '/api/stock')).json()).items[0]; return [i.qty, i.reserved]; };
  assert.deepEqual(await saldo(), [10000, 2000], 'autorizar reserva sem baixar');

  // Estoquista, no celular: cai direto na aba dele, não vê preço, bipa e entrega.
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }), leo = await ctx.newPage(); leo.on('pageerror', (e) => errors.push('léo: ' + e.message));
  await leo.goto(base + '/'); await leo.getByLabel('Login').fill('leo'); await leo.getByLabel('Senha').fill('senha-do-leo-123'); await leo.getByRole('button', { name: 'Entrar' }).click();
  await leo.getByRole('heading', { name: 'Separação de peças' }).waitFor(); await leo.getByText('OS 1 · Padaria Aurora').waitFor();
  assert.doesNotMatch(await leo.locator('body').innerText(), /R\$/);
  await leo.screenshot({ path: 'artifacts/estoquista-lista.png' });
  await leo.getByRole('button', { name: 'Separar', exact: true }).click();
  const leitor = leo.getByLabel('Leitor de código');
  await leitor.fill('9'); await leitor.press('Enter'); await leo.getByText('não é de uma peça pendente').waitFor();
  for (let i = 0; i < 2; i++) { await leitor.fill('1'); await leitor.press('Enter'); }
  assert.equal(await leo.getByLabel('Quantidade de Câmera Bullet').inputValue(), '2');
  await leo.screenshot({ path: 'artifacts/estoquista-separar.png' });
  await leo.getByRole('button', { name: 'Salvar separação' }).click(); await leo.getByRole('button', { name: /^Separadas/ }).click();
  await leo.screenshot({ path: 'artifacts/estoquista.png' });
  assert.equal(await leo.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'sem rolagem lateral');
  await leo.getByRole('button', { name: 'Entregar ao técnico' }).click(); await leo.getByRole('button', { name: 'Confirmar saída' }).click();
  await leo.getByText('peças entregues a Rafael').waitFor(); await ctx.close();
  assert.deepEqual(await saldo(), [8000, 0], 'a retirada dá baixa');

  await page.getByRole('button', { name: 'Concluir serviço' }).click();
  await page.getByRole('button', { name: 'Cobrar no caixa' }).click();
  assert.match(await page.getByTestId('total').textContent(), /309,90/);
  await page.locator('.os-origin', { hasText: 'OS 1' }).waitFor();
  await page.reload(); await page.locator('.os-origin', { hasText: 'OS 1' }).waitFor();  await page.locator('.card').nth(1).waitFor();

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
  await page.goto(base + '/#/gestao/estoque'); await page.getByRole('columnheader', { name: 'Reservado' }).waitFor(); await page.goto(base + '/');  await page.getByRole('button', { name: 'Ordens de serviço' }).waitFor();
  await page.keyboard.press('F11'); const receipt = await page.locator('#cupom').textContent();
  assert.match(receipt, /Loja Teste.*Ordem de serviço 1/s);
  assert.deepEqual(errors, []);
  console.log('Loja e Serviços: OK');
} finally { await browser?.close(); server.kill(); await new Promise((r) => server.once('exit', r)); rmSync(dir, { recursive: true, force: true }); }
