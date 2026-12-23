// O que o dono pede pelo celular. A loja decide: cada pedido é conferido contra o que vale agora e aplicado uma vez só.
import { transaction, type Db } from '../../db.ts';
import { audit } from '../../audit.ts';
import { AppError, check } from '../../errors.ts';
import { emitChange } from '../rede/events.ts';
import { createFromField } from '../servicos/campo.ts';
import { getOrder } from '../servicos/repo.ts';
import { authorizeOrder, setDiscount } from '../../commands/servicos.ts';
import { decideApproval } from '../../approvals.ts';
import { formatBRL } from '../../../src/domain/money.ts';
import { isInt } from '../../../src/features/shared/rules.ts';

export interface Request { id: string; tipo: string; quem: string; dados: unknown }
export interface Reply { id: string; aceito: boolean; texto: string }
const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
const slot = (v: unknown) => { const d = obj(v), quando = d.quando ?? null; check(typeof d.tecnico === 'string' && d.tecnico.length <= 80 && (quando === null || isInt(quando, 1, 8.64e15)), 'Pedido inválido'); return { tecnico: d.tecnico.trim(), quando }; };
const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'sem data');

function schedule(db: Db, d: Record<string, unknown>, who: string, now: number): string {
  check(typeof d.os === 'string', 'Pedido inválido');
  const next = slot(d.novo), seen = slot(d.antes), o = getOrder(db, d.os);
  check(o, 'Esta OS não existe mais na loja');
  check(['orcamento', 'autorizada', 'execucao'].includes(o.status), `A OS ${o.number} já foi concluída ou encerrada na loja`);
  if (o.technician === next.tecnico && o.scheduledAt === next.quando) return `OS ${o.number} já estava assim`;
  // Vale a primeira mudança que chegou; quem veio depois fica sabendo.
  check(o.technician === seen.tecnico && o.scheduledAt === seen.quando, `A OS ${o.number} já tinha sido mudada: ${o.technician || 'sem técnico'}, ${when(o.scheduledAt)}. Confira e agende de novo`);
  check(next.quando === null || next.quando === o.scheduledAt || next.quando > now, 'O horário já tinha passado quando o pedido chegou à loja');
  db.prepare('UPDATE service_orders SET technician = ?, scheduled_at = ?, updated_at = ? WHERE id = ?').run(next.tecnico, next.quando, now, o.id);
  audit(db, { at: now, action: 'order.schedule', userName: `App do dono: ${who}`, entity: 'os:' + o.number, detail: { tecnico: next.tecnico, quando: when(next.quando) } });
  return `OS ${o.number}: ${next.tecnico || 'sem técnico'}, ${when(next.quando)}`;
}
/** O dono viu um valor no celular. Se a loja mexeu no orçamento depois disso, ele precisa ver de novo. */
function sameQuote(db: Db, d: Record<string, unknown>) {
  const seen = obj(d.antes), o = typeof d.os === 'string' ? getOrder(db, d.os) : null;
  check(o, 'Esta OS não existe mais na loja');
  check(isInt(seen.total) && isInt(seen.desconto), 'Pedido inválido');
  check(o.status === 'orcamento', `A OS ${o.number} não está mais em orçamento`);
  check(o.total === seen.total && o.discount === seen.desconto, `O orçamento ${o.number} mudou na loja e agora é ${formatBRL(o.total)}. Confira e responda de novo`);
  return o;
}
function discount(db: Db, d: Record<string, unknown>, who: string, now: number): string {
  const o = sameQuote(db, d);
  check(isInt(d.desconto), 'Pedido inválido');
  const r = setDiscount(db, o.id, d.desconto, now);
  audit(db, { at: now, action: 'order.discount', userName: `App do dono: ${who}`, entity: 'os:' + o.number, detail: { desconto: r.discount, total: r.total } });
  return `OS ${o.number}: ${formatBRL(r.total)}`;
}
function authorize(db: Db, d: Record<string, unknown>, who: string, now: number): string {
  const o = sameQuote(db, d), by = typeof d.por === 'string' ? d.por.trim() : '';
  check(by && by.length <= 120 && ['loja', 'telefone', 'whatsapp', 'assinatura'].includes(d.como as string), 'Pedido inválido');
  const owner = db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1 ORDER BY created_at LIMIT 1").get() as { id: string } | undefined;
  check(owner, 'A loja não tem administrador ativo');
  const r = authorizeOrder(db, o.id, { by, how: d.como as 'loja', exception: d.semPagamento === true }, owner.id, now);
  audit(db, { at: now, action: 'order.authorize', userName: `App do dono: ${who}`, entity: 'os:' + o.number, detail: { autorizou: by, como: d.como, total: o.total, ...(r.missing ? { excecao: true, faltava: r.missing } : {}) } });
  return `OS ${o.number} autorizada${r.shortages.length ? `. Falta no estoque: ${r.shortages.map((s) => s.name).join(', ').slice(0, 200)}` : ''}`;
}
function decide(db: Db, d: Record<string, unknown>, who: string, now: number): string {
  check(typeof d.aprovacao === 'string' && typeof d.aceito === 'boolean', 'Pedido inválido');
  const text = decideApproval(db, { id: d.aprovacao, accept: d.aceito, note: typeof d.motivo === 'string' ? d.motivo.trim().slice(0, 200) : '', who }, now);
  audit(db, { at: now, action: d.aceito ? 'approval.accept' : 'approval.refuse', userName: `App do dono: ${who}`, entity: 'aprovacao:' + d.aprovacao });
  return text;
}
const KINDS: Record<string, (db: Db, d: Record<string, unknown>, who: string, now: number, id: string) => string> = { 'os.agendar': schedule, 'os.nova': createFromField, 'os.desconto': discount, 'os.autorizar': authorize, aprovacao: decide };

export function applyRequest(db: Db, r: Request, now: number): void {
  if (db.prepare('SELECT 1 FROM cloud_inbox WHERE id = ?').get(r.id)) { db.prepare('UPDATE cloud_inbox SET delivered = 0 WHERE id = ?').run(r.id); return; }
  const save = (ok: boolean, text: string) => db.prepare('INSERT INTO cloud_inbox(id,accepted,reply,at) VALUES(?,?,?,?)').run(r.id, ok ? 1 : 0, text.slice(0, 300), now);
  try {
    transaction(db, () => {
      const run = Object.hasOwn(KINDS, r.tipo) ? KINDS[r.tipo] : null;
      check(run, 'O PDV da loja precisa ser atualizado para aceitar este pedido');
      save(true, run(db, obj(r.dados), String(r.quem).slice(0, 80), now, r.id));
    });
    emitChange('vendas', 'estoque');
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    save(false, e.message);
  }
}
export const pendingReplies = (db: Db): Reply[] => (db.prepare('SELECT id,accepted,reply FROM cloud_inbox WHERE delivered = 0 ORDER BY at LIMIT 20').all() as { id: string; accepted: number; reply: string }[]).map((r) => ({ id: r.id, aceito: r.accepted === 1, texto: r.reply }));
export const markDelivered = (db: Db, ids: string[], now: number) => transaction(db, () => { const up = db.prepare('UPDATE cloud_inbox SET delivered = 1 WHERE id = ?'); for (const id of ids) up.run(id); db.prepare('DELETE FROM cloud_inbox WHERE delivered = 1 AND at < ?').run(now - 90 * 86_400_000); });
