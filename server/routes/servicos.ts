import { registerRoute } from '../routes.ts';
import { storeProfile } from '../commands/servicos.ts';
import { listOrders, orderRules, pickingOrders, reservedBySku, shelfQty } from '../modules/servicos/repo.ts';
import { AppError } from '../errors.ts';
import { approvalsOn, fieldInfo } from '../modules/servicos/campo.ts';
import { listContracts } from '../modules/servicos/contratos.ts';
import { findWarranties } from '../modules/servicos/garantia.ts';
import { readPhoto } from '../modules/nuvem/fotos.ts';
import { loadCatalog } from '../modules/p1/repo.ts';
import { partStates } from '../../src/features/servicos/ordens.ts';
import { check } from '../errors.ts';
import { requestApproval } from '../commands.ts';
import { cancelApproval, readApproval } from '../approvals.ts';
import { nudgeBridge } from '../modules/nuvem/ponte.ts';
import { orderProfit, profitReport } from '../modules/servicos/lucro.ts';
import { getOrder } from '../modules/servicos/repo.ts';
import type { PickingData } from '../../src/features/servicos/separacao.ts';

registerRoute({ method: 'GET', path: '/api/store', handler: ({ db }) => storeProfile(db) });
registerRoute({ method: 'GET', path: '/api/orders', permission: 'sale', handler: ({ db }) => ({ orders: listOrders(db), rules: orderRules(db), field: fieldInfo(db) }) });
registerRoute({ method: 'GET', path: '/api/warranties', permission: 'sale', handler: ({ db, url }) => ({ hits: findWarranties(db, (url.searchParams.get('q') ?? '').slice(0, 120)) }) });
registerRoute({ method: 'GET', path: '/api/contracts', permission: 'finance', handler: ({ db }) => ({ contracts: listContracts(db), field: fieldInfo(db) }) });
/** Foto como texto (data:), para servir também o caixa em rede, que se identifica por cabeçalho. */
registerRoute({
  method: 'GET', path: '/api/orders/photo', permission: 'sale',
  handler: ({ db, url }) => { const p = readPhoto(db, url.searchParams.get('id') ?? ''); if (!p) throw new AppError(404, 'A foto ainda não chegou ao PC da loja'); return { src: `data:${p.type};base64,${p.body.toString('base64')}` }; },
});

/** Visão do estoquista: só o necessário para separar. Sem preço, telefone nem valores. */
registerRoute({
  method: 'GET', path: '/api/picking', permission: 'picking',
  handler: ({ db }): PickingData => {
    const orders = pickingOrders(db);
    const catalog = new Map(loadCatalog(db, [...new Set(orders.flatMap((o) => [...o.items.map((i) => i.productId), ...o.parts.map((p) => p.sku)]))]).map((p) => [p.id, p]));
    const reserved = reservedBySku(db);
    return {
      orders: orders.map((o) => ({
        id: o.id, number: o.number, kind: o.kind, status: o.status, customer: o.customer, technician: o.technician, description: o.description, scheduledAt: o.scheduledAt, unpaid: o.paid < o.total,
        parts: partStates(o, (id) => !!catalog.get(id) && !catalog.get(id)!.service), moves: o.moves,
      })),
      products: [...catalog.values()].filter((p) => !p.service).map((p) => ({ sku: p.id, code: p.code, eans: p.eans, name: [p.name, p.detail].filter(Boolean).join(' '), unit: p.unit, shelf: shelfQty(db, p.id), reserved: reserved.get(p.id) ?? 0 })),
    };
  },
});

const DAY = /^\d{4}-\d{2}-\d{2}$/;
registerRoute({
  method: 'GET', path: '/api/orders/profit', permission: 'reports',
  handler: ({ db, url }) => {
    const id = url.searchParams.get('id');
    if (id) { const o = getOrder(db, id); check(o, 'Ordem de serviço não encontrada'); return orderProfit(db, o); }
    const from = url.searchParams.get('de') ?? '', to = url.searchParams.get('ate') ?? '';
    check(DAY.test(from) && DAY.test(to) && from <= to, 'Período inválido');
    return { rows: profitReport(db, Date.parse(from + 'T00:00:00-03:00'), Date.parse(to + 'T00:00:00-03:00') + 86_400_000) };
  },
});

// ---------------- Aprovação pelo celular do dono ----------------
registerRoute({
  method: 'POST', path: '/api/approvals',
  handler: ({ db, body, user }) => {
    check(approvalsOn(db), 'O app do dono não está ligado ou precisa ser atualizado');
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>, r = requestApproval(db, user!, { action: b.action, data: b.data });
    nudgeBridge();
    return r;
  },
});
registerRoute({ method: 'GET', path: '/api/approvals', handler: ({ db, url, user }) => (url.searchParams.has('id') ? readApproval(db, url.searchParams.get('id')!, user!.id, Date.now()) : { on: approvalsOn(db) }) });
registerRoute({ method: 'POST', path: '/api/approvals/cancel', handler: ({ db, body, user }) => { cancelApproval(db, String((body as { id?: unknown })?.id ?? ''), user!.id, Date.now()); nudgeBridge(); return { ok: true }; } });
