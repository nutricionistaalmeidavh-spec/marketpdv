// P4 Diferenciais: vendedores e comissão, configuração de Pix dinâmico/TEF e do assistente IA.
import { randomUUID } from 'node:crypto';
import { registerCommand } from '../commands.ts';
import { getSetting, setSetting, type Db } from '../db.ts';
import { check, ruleError } from '../errors.ts';
import {
  comissaoDaVenda,
  estornoDaDevolucao,
  validarVendedor,
  type ItemVenda,
  type LancamentoComissao,
  type Vendedor,
} from '../modules/comissoes/comissao.ts';
import { normalizePixConfig } from '../modules/pagamentos/pix.ts';
import {configurePoint,pointConfig} from '../modules/pagamentos/point.ts';
import { resetPaymentRuntime } from '../modules/pagamentos/runtime.ts';

const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw ruleError('Dados inválidos');
  return v as Record<string, unknown>;
};

interface SellerRow {
  id: string;
  name: string;
  user_id: string | null;
  rate_bps: number;
  category_rates: string | null;
  active: number;
}
const toSeller = (r: SellerRow): Vendedor & { userId: string | null } => ({
  id: r.id,
  name: r.name,
  rateBps: r.rate_bps,
  porCategoria: r.category_rates ? JSON.parse(r.category_rates) : undefined,
  active: r.active === 1,
  userId: r.user_id,
});
export const listSellers = (db: Db) => (db.prepare('SELECT * FROM sellers ORDER BY name').all() as unknown as SellerRow[]).map(toSeller);
const getSeller = (db: Db, id: string) => {
  const r = db.prepare('SELECT * FROM sellers WHERE id = ?').get(id) as SellerRow | undefined;
  return r ? toSeller(r) : null;
};

registerCommand({
  action: 'seller.save',
  permission: 'finance',
  parse: (v) => {
    const d = obj(v);
    const porCategoria = d.porCategoria == null ? undefined : (obj(d.porCategoria) as Record<string, number>);
    const s: Vendedor & { userId: string | null } = {
      id: typeof d.id === 'string' && d.id ? d.id : '',
      name: typeof d.name === 'string' ? d.name.trim() : '',
      rateBps: d.rateBps as number,
      porCategoria,
      active: d.active !== false,
      userId: typeof d.userId === 'string' ? d.userId : null,
    };
    try {
      validarVendedor(s);
    } catch (e) {
      throw ruleError((e as Error).message);
    }
    return s;
  },
  run: ({ db, now }, s) => {
    const cats = s.porCategoria && Object.keys(s.porCategoria).length ? JSON.stringify(s.porCategoria) : null;
    if (s.id) {
      check(getSeller(db, s.id), 'Vendedor não encontrado');
      // Muda só daqui para frente: lançamentos já gravados guardam o valor calculado na venda.
      db.prepare('UPDATE sellers SET name = ?, user_id = ?, rate_bps = ?, category_rates = ?, active = ? WHERE id = ?').run(
        s.name, s.userId, s.rateBps, cats, s.active ? 1 : 0, s.id,
      );
      return getSeller(db, s.id)!;
    }
    const id = randomUUID();
    db.prepare('INSERT INTO sellers(id,name,user_id,rate_bps,category_rates,active,created_at) VALUES(?,?,?,?,?,?,?)').run(
      id, s.name, s.userId, s.rateBps, cats, s.active ? 1 : 0, now,
    );
    return getSeller(db, id)!;
  },
  entity: (_d, r) => r.id,
  auditDetail: (_d, r) => ({ name: r.name, rateBps: r.rateBps }),
});

/**
 * Para o comando de finalizar venda (P1): grava a comissão dentro da MESMA transação da venda.
 * Idempotente pela chave única (venda, tipo, referência).
 */
export function lancarComissaoVenda(db: Db, p: { saleId: string; sellerId: string; itens: ItemVenda[]; now: number }): LancamentoComissao | null {
  const v = getSeller(db, p.sellerId);
  check(v, 'Vendedor não encontrado');
  const l = comissaoDaVenda(v, p.saleId, p.itens);
  if (!l) return null;
  db.prepare(
    "INSERT OR IGNORE INTO commission_entries(id,seller_id,sale_id,kind,base_cents,amount_cents,reference,created_at) VALUES(?,?,?,?,?,?,'',?)",
  ).run(randomUUID(), l.sellerId, l.saleId, 'venda', l.baseCents, l.amountCents, p.now);
  return l;
}

/** Para o comando de devolução (P1): estorno proporcional, nunca acima da comissão original. */
export function estornarComissao(db: Db, p: { saleId: string; devolucaoId: string; devolvidoCents: number; now: number }): LancamentoComissao | null {
  const o = db.prepare("SELECT seller_id, base_cents, amount_cents FROM commission_entries WHERE sale_id = ? AND kind = 'venda'").get(p.saleId) as
    | { seller_id: string; base_cents: number; amount_cents: number }
    | undefined;
  if (!o) return null;
  const ja = (db.prepare("SELECT COALESCE(-SUM(amount_cents),0) n FROM commission_entries WHERE sale_id = ? AND kind = 'estorno'").get(p.saleId) as { n: number }).n;
  const e = estornoDaDevolucao(
    { sellerId: o.seller_id, saleId: p.saleId, kind: 'venda', baseCents: o.base_cents, amountCents: o.amount_cents, reference: null },
    ja,
    p.devolvidoCents,
    p.devolucaoId,
  );
  if (!e) return null;
  db.prepare('INSERT OR IGNORE INTO commission_entries(id,seller_id,sale_id,kind,base_cents,amount_cents,reference,created_at) VALUES(?,?,?,?,?,?,?,?)').run(
    randomUUID(), e.sellerId, e.saleId, 'estorno', e.baseCents, e.amountCents, p.devolucaoId, p.now,
  );
  return e;
}

export function commissionEntries(db: Db, from: number, to: number): LancamentoComissao[] {
  return (db.prepare('SELECT seller_id, sale_id, kind, base_cents, amount_cents, reference FROM commission_entries WHERE created_at >= ? AND created_at < ? ORDER BY created_at').all(from, to) as {
    seller_id: string; sale_id: string; kind: 'venda' | 'estorno'; base_cents: number; amount_cents: number; reference: string;
  }[]).map((r) => ({ sellerId: r.seller_id, saleId: r.sale_id, kind: r.kind, baseCents: r.base_cents, amountCents: r.amount_cents, reference: r.reference || null }));
}

// ---- Pagamentos integrados (opcionais) ----

export interface PaymentSettings {
  pix: ReturnType<typeof normalizePixConfig> | null;
  pixDinamico: { enabled: boolean; baseUrl: string; clientId: string; clientSecret: string; cert: string; key: string; ca?: string } | null;
  tef: { provider: 'simulador' } | null;
}
const assertPixIdle=(db:Db)=>check(!db.prepare("SELECT 1 FROM checkout_pix WHERE sale_id IS NULL AND status NOT IN ('cancelado') LIMIT 1").get(),'Resolva cobranças Pix em andamento antes de alterar configurações');
export const paymentSettings = (db: Db): PaymentSettings => getSetting<PaymentSettings>(db, 'pagamentos', { pix: null, pixDinamico: null, tef: null });

registerCommand({
  action: 'pagamentos.configurar',
  permission: 'settings',
  parse: (v) => {
    const d = obj(v);
    let pix = null;
    try {
      pix = d.pix == null ? null : normalizePixConfig(d.pix);
    } catch (e) {
      throw ruleError((e as Error).message);
    }
    let pixDinamico: PaymentSettings['pixDinamico'] = null;
    if (d.pixDinamico != null) {
      const p = obj(d.pixDinamico);
      check(pix, 'Configure a chave Pix antes do Pix dinâmico');
      check(typeof p.baseUrl === 'string' && /^https:\/\/[^\s]+$/.test(p.baseUrl) && p.baseUrl.length <= 200, 'URL do PSP deve começar com https://');
      for (const k of ['clientId', 'clientSecret', 'cert', 'key'] as const) check(typeof p[k] === 'string' && (p[k] as string).length > 0 && (p[k] as string).length <= 32_000, `Campo ${k} do PSP inválido`);
      pixDinamico = {
        enabled: p.enabled !== false,
        baseUrl: p.baseUrl as string,
        clientId: p.clientId as string,
        clientSecret: p.clientSecret as string,
        cert: p.cert as string,
        key: p.key as string,
        ca: typeof p.ca === 'string' ? p.ca : undefined,
      };
    }
    check(d.tef == null || (obj(d.tef).provider === 'simulador'), 'Provedor TEF não suportado nesta versão');
    return { pix, pixDinamico, tef: d.tef == null ? null : { provider: 'simulador' as const } };
  },
  run: ({ db }, d) => {
    assertPixIdle(db);
    setSetting(db, 'pagamentos', d);
    resetPaymentRuntime(db);
    return { pix: d.pix, pixDinamico: d.pixDinamico ? { enabled: d.pixDinamico.enabled, baseUrl: d.pixDinamico.baseUrl } : null, tef: d.tef };
  },
  // Segredos do PSP nunca vão para a auditoria.
  auditDetail: (d) => ({ pix: !!d.pix, pixDinamico: !!d.pixDinamico?.enabled, tef: d.tef?.provider ?? null }),
});

// ---- Assistente IA (opcional) ----

export interface AiSettings {
  enabled: boolean;
  apiKey: string | null;
  model: string;
}
export const aiSettings = (db: Db): AiSettings => getSetting<AiSettings>(db, 'ia', { enabled: false, apiKey: null, model: 'claude-opus-5-5' });

registerCommand({
  action: 'ia.configurar',
  permission: 'settings',
  parse: (v) => {
    const d = obj(v);
    check(typeof d.enabled === 'boolean', 'Informe se o assistente fica ligado');
    check(d.apiKey === undefined || d.apiKey === null || (typeof d.apiKey === 'string' && d.apiKey.length >= 20 && d.apiKey.length <= 300), 'Chave de API inválida');
    check(d.model === undefined || (typeof d.model === 'string' && /^[a-z0-9.-]{3,60}$/.test(d.model)), 'Modelo inválido');
    return { enabled: d.enabled as boolean, apiKey: d.apiKey as string | null | undefined, model: d.model as string | undefined };
  },
  run: ({ db }, d) => {
    const prev = aiSettings(db);
    const next: AiSettings = { enabled: d.enabled, apiKey: d.apiKey === undefined ? prev.apiKey : d.apiKey, model: d.model ?? prev.model };
    check(!next.enabled || next.apiKey, 'Cole a chave de API para ligar o assistente');
    setSetting(db, 'ia', next);
    return { enabled: next.enabled, hasKey: !!next.apiKey, model: next.model };
  },
  auditDetail: (_d, r) => r,
});

registerCommand({action:'pagamentos.pix',permission:'settings',parse:(v)=>{try{return {pix:normalizePixConfig(obj(v).pix)};}catch(e){throw ruleError((e as Error).message);}},run:({db},d)=>{assertPixIdle(db);const old=paymentSettings(db);setSetting(db,'pagamentos',{...old,pix:d.pix});resetPaymentRuntime(db);return {pix:d.pix};},auditDetail:()=>({pix:true})});

registerCommand({action:'point.configure',permission:'settings',parse:v=>{const d=obj(v);return {enabled:d.enabled===true,terminal:String(d.terminal??''),token:typeof d.token==='string'&&d.token?d.token:undefined};},run:({db},d)=>{const old=pointConfig(db);const next={...d,token:d.token??old.token};configurePoint(db,next);return {enabled:next.enabled,terminal:next.terminal,hasToken:!!next.token};},auditDetail:(_d,r)=>({enabled:r.enabled,terminal:r.terminal})});

registerCommand({action:'pagamentos.pixDinamico',permission:'settings',parse:v=>{const d=obj(v);return {enabled:d.enabled===true,baseUrl:String(d.baseUrl??''),clientId:String(d.clientId??''),clientSecret:String(d.clientSecret??''),cert:String(d.cert??''),key:String(d.key??''),ca:String(d.ca??'')};},run:({db},d)=>{assertPixIdle(db);const old=paymentSettings(db);if(!d.enabled){setSetting(db,'pagamentos',{...old,pixDinamico:null});resetPaymentRuntime(db);return {enabled:false};}check(old.pix,'Configure antes a chave Pix');let url:URL;try{url=new URL(d.baseUrl);}catch{throw ruleError('URL PSP inválida');}check(url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash&&d.baseUrl.length<=200,'Use URL HTTPS do PSP');const p={...d,clientId:d.clientId||old.pixDinamico?.clientId||'',clientSecret:d.clientSecret||old.pixDinamico?.clientSecret||'',cert:d.cert||old.pixDinamico?.cert||'',key:d.key||old.pixDinamico?.key||'',ca:d.ca||old.pixDinamico?.ca||undefined};for(const k of ['clientId','clientSecret','cert','key'] as const)check(p[k].length>0&&p[k].length<=32000,'Preencha '+k);check(!p.ca||p.ca.length<=32000,'CA excede limite');setSetting(db,'pagamentos',{...old,pixDinamico:p});resetPaymentRuntime(db);return {enabled:true};},auditDetail:(_d,r)=>r});
