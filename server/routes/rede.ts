// Leituras de P3 (rede) e P4 (diferenciais).
import { registerRoute } from '../routes.ts';
import { check } from '../errors.ts';
import { createDeviceStore } from '../modules/rede/devices.ts';
import { publicLan } from '../modules/rede/lan-config.ts';
import { consolidate, lookup } from '../modules/rede/inventario.ts';
import { countsOf } from '../commands/rede.ts';
import { port } from '../modules/ports.ts';
import { sugerirCompra } from '../modules/compras/sugestao.ts';
import { resumoComissoes } from '../modules/comissoes/comissao.ts';
import { aiSettings, commissionEntries, listSellers, paymentSettings } from '../commands/diferenciais.ts';
import { ask } from '../modules/ia/assistente.ts';
import { createAnthropicProvider } from '../modules/ia/anthropic.ts';
import {createCheckoutPix,pollCheckoutPix,dynamicEnabled} from '../modules/pagamentos/checkout-pix.ts';
import {pointEnabled,pointConfig,createPoint,pollPoint,cancelPoint} from '../modules/pagamentos/point.ts';
import { paymentRuntime } from '../modules/pagamentos/runtime.ts';
import { AppError } from '../errors.ts';
import { mayCharge } from '../modules/pagamentos/liberado.ts';
import { listTechnicians, technicianPay } from '../modules/servicos/lucro.ts';

const day = /^\d{4}-\d{2}-\d{2}$/;
const ms = (d: string) => Date.parse(d + 'T00:00:00-03:00');

registerRoute({ method: 'GET', path: '/api/devices', permission: 'settings', handler: ({ db }) => createDeviceStore(db).list() });
registerRoute({ method: 'GET', path: '/api/lan', permission: 'settings', handler: ({ db }) => publicLan(db) });

registerRoute({
  method: 'GET',
  path: '/api/produtos/consulta',
  permission: 'sale',
  handler: ({ db, url }) => {
    try {
      return lookup(url.searchParams.get('codigo'), port('products')(db), (id) => port('stock')(db, id));
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError(400, (e as Error).message);
    }
  },
});

registerRoute({
  method: 'GET',
  path: '/api/inventario',
  permission: 'stock',
  handler: ({ db, url }) => {
    const id = url.searchParams.get('id') ?? '';
    const s = db.prepare('SELECT * FROM inventory_sessions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    check(s, 'Contagem não encontrada');
    const counts = countsOf(db, id);
    return { ...s, result: s.result ? JSON.parse(s.result as string) : null, totals: Object.fromEntries(consolidate(counts)), entries: counts.length };
  },
});

registerRoute({
  method: 'GET',
  path: '/api/compras/sugestao',
  permission: 'stock',
  handler: ({ db, url }) => {
    const dias = Number(url.searchParams.get('dias') ?? 28);
    const cobertura = Number(url.searchParams.get('cobertura') ?? 14);
    check(Number.isInteger(dias) && dias >= 7 && dias <= 180, 'Janela de 7 a 180 dias');
    check(Number.isInteger(cobertura) && cobertura >= 1 && cobertura <= 90, 'Cobertura de 1 a 90 dias');
    return sugerirCompra(port('purchaseInputs')(db, dias), { coberturaDias: cobertura });
  },
});

registerRoute({ method: 'GET', path: '/api/vendedores', permission: 'finance', handler: ({ db }) => listSellers(db) });

registerRoute({
  method: 'GET',
  path: '/api/comissoes',
  permission: 'reports',
  handler: ({ db, url }) => {
    const de = url.searchParams.get('de') ?? '';
    const ate = url.searchParams.get('ate') ?? '';
    check(day.test(de) && day.test(ate) && de <= ate, 'Período inválido');
    return resumoComissoes(listSellers(db), commissionEntries(db, ms(de), ms(ate) + 86_400_000));
  },
});

registerRoute({ method: 'GET', path: '/api/tecnicos', permission: 'reports', handler: ({ db }) => ({ technicians: listTechnicians(db), names: (db.prepare("SELECT DISTINCT technician n FROM service_orders WHERE technician <> '' ORDER BY n COLLATE NOCASE LIMIT 200").all() as { n: string }[]).map((r) => r.n) }) });
registerRoute({
  method: 'GET', path: '/api/comissoes/tecnicos', permission: 'reports',
  handler: ({ db, url }) => { const de = url.searchParams.get('de') ?? '', ate = url.searchParams.get('ate') ?? ''; check(day.test(de) && day.test(ate) && de <= ate, 'Período inválido'); return { pay: technicianPay(db, ms(de), ms(ate) + 86_400_000) }; },
});
registerRoute({
  method: 'GET',
  path: '/api/pagamentos',
  permission: 'settings',
  handler: ({ db }) => {
    const s = paymentSettings(db);
    return { pix: s.pix, pixDinamico: s.pixDinamico ? { enabled: s.pixDinamico.enabled, baseUrl: s.pixDinamico.baseUrl } : null, tef: s.tef };
  },
});

// Pix dinâmico e TEF falam com sistemas externos (assíncrono), por isso são rotas e não comandos.
// Não gravam venda: o pagamento confirmado entra na venda pelo comando de finalizar (P1).
registerRoute({
  method: 'POST',
  path: '/api/pix/cobranca',
  permission: 'sale',
  handler: async ({ db, body,user }) => {
    const b = body as { saleId?: unknown; amountCents?: unknown };
    check(typeof b.saleId === 'string' && b.saleId.length <= 64, 'Venda inválida');
    check(Number.isSafeInteger(b.amountCents) && (b.amountCents as number) > 0, 'Valor inválido');
    mayCharge(db,b.saleId);
    if(dynamicEnabled(db))return createCheckoutPix(db,user!.id,b.saleId,b.amountCents as number);
    const pix = paymentRuntime(db).pix;
    check(pix, 'Pix não configurado');
    return pix.create(b.saleId, b.amountCents as number);
  },
});
registerRoute({
  method: 'GET',
  path: '/api/pix/cobranca',
  permission: 'sale',
  handler: async ({ db, url,user }) => {
    const id=url.searchParams.get('venda')??'';
    if(dynamicEnabled(db)||db.prepare('SELECT 1 FROM checkout_pix WHERE id=?').get(id))return pollCheckoutPix(db,user!.id,id);
    const pix = paymentRuntime(db).pix;
    check(pix, 'Pix não configurado');
    return pix.poll(url.searchParams.get('venda') ?? '');
  },
});
registerRoute({
  method: 'POST',
  path: '/api/tef/iniciar',
  permission: 'sale',
  handler: async ({ db, body }) => {
    const tef = paymentRuntime(db).tef;
    check(tef, 'TEF não configurado');
    mayCharge(db, '');
    try {
      return await tef.charge(body as never);
    } catch (e) {
      throw new AppError(400, (e as Error).message);
    }
  },
});
registerRoute({
  method: 'GET',
  path: '/api/tef/status',
  permission: 'sale',
  handler: async ({ db, url }) => {
    const tef = paymentRuntime(db).tef;
    check(tef, 'TEF não configurado');
    return tef.refresh(url.searchParams.get('id') ?? '');
  },
});
registerRoute({
  method: 'POST',
  path: '/api/tef/cancelar',
  permission: 'cancel',
  handler: async ({ db, body }) => {
    const tef = paymentRuntime(db).tef;
    check(tef, 'TEF não configurado');
    return tef.cancel(String((body as { id?: unknown }).id ?? ''));
  },
});

registerRoute({ method: 'GET', path: '/api/ia', permission: 'reports', handler: ({ db }) => { const s = aiSettings(db); return { enabled: s.enabled, hasKey: !!s.apiKey, model: s.model }; } });
registerRoute({
  method: 'POST',
  path: '/api/ia/perguntar',
  permission: 'reports',
  handler: async ({ db, body }) => {
    const b = body as { pergunta?: unknown; de?: unknown; ate?: unknown };
    check(typeof b.pergunta === 'string', 'Pergunta inválida');
    check(typeof b.de === 'string' && day.test(b.de) && typeof b.ate === 'string' && day.test(b.ate), 'Período inválido');
    const s = aiSettings(db);
    const provider = s.enabled && s.apiKey ? createAnthropicProvider({ apiKey: s.apiKey, model: s.model }) : null;
    return ask({ enabled: s.enabled, provider }, b.pergunta, port('storeSummary')(db, b.de, b.ate));
  },
});

// Configuração pública ao operador: nunca expõe credenciais do PSP.
registerRoute({method:'GET',path:'/api/checkout-settings',permission:'sale',handler:({db})=>({pix:paymentSettings(db).pix,pixDynamic:dynamicEnabled(db),point:pointEnabled(db)})});

registerRoute({method:'GET',path:'/api/point/config',permission:'settings',handler:({db})=>{const c=pointConfig(db);return {enabled:c.enabled,terminal:c.terminal,hasToken:!!c.token};}});
registerRoute({method:'POST',path:'/api/point/start',permission:'sale',handler:({db,user,body})=>{mayCharge(db,String((body as {id?:unknown})?.id??''));return createPoint(db,user!.id,body as Parameters<typeof createPoint>[2]);}});
registerRoute({method:'GET',path:'/api/point/status',permission:'sale',handler:({db,user,url})=>pollPoint(db,user!.id,url.searchParams.get('id')??'')});
registerRoute({method:'POST',path:'/api/point/cancel',permission:'cancel',handler:({db,user,body})=>cancelPoint(db,user!.id,String((body as {id?:string})?.id??''))});
