// Ordens de serviço no caixa: lista, cadastro, autorização, sinal, peças e cobrança.
import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight, MessageCircle, Pencil, Plus, Trash2 } from 'lucide-react';
import { Modal } from '../../components/Modal.tsx';
import { newCommandId } from '../../api/client.ts';
import { formatBRL, parseBRL } from '../../domain/money.ts';
import type { Product } from '../../domain/types.ts';
import { METHOD_LABEL } from '../cash/shift.ts';
import { NICHES, type NicheId } from '../edicao/ramos.ts';
import { ProfitBox } from './ResultadoOs.tsx';
import { AUTH_HOW, checkDiscount, conflictsOf, COVERAGE_LABEL, FIELD_LABEL, KIND_LABEL, lineValue, ORDER_LABEL, orderTotal, partStates, pendingReceipts, qtyText, requiredToAuthorize, validateOrder, type AuthHow, type OrderKind, type ServiceOrder } from './ordens.ts';
import { Agenda } from './Agenda.tsx';
import { FieldSection, HowField, Review } from './Atendimento.tsx';
import { Garantias } from './Garantias.tsx';
import { dateBR, milli, nameOf, StepModal, when } from './partes.tsx';
import type { WarrantyHit } from '../../../server/modules/servicos/garantia.ts';
import { quoteLink } from './mensagem.ts';
import type { Orders } from './useOrders.ts';

interface Props { orders: Orders; storeName: string; niche?: NicheId; catalog: Product[]; byId: Map<string, Product>; customers: string[]; online: boolean; can: (permission: string) => boolean; onCharge: (o: ServiceOrder) => void; onClose: () => void }
type View = { kind: 'list' } | { kind: 'form' | 'detail' | 'authorize' | 'pay' | 'refund' | 'deliver' | 'cancel' | 'review' | 'serials' | 'discount'; id: string | null; claim?: WarrantyHit };


export function OrdersDialog(props: Props) {
  const { orders, byId, catalog, customers, onClose } = props;
  const [view, setView] = useState<View>({ kind: 'list' }), [tab, setTab] = useState<'abertas' | 'agenda' | 'encerradas' | 'garantias'>('abertas'), [filter, setFilter] = useState('');
  const { setError } = orders;
  useEffect(() => setError(''), [view, setError]);
  const order = view.kind !== 'list' && view.id ? orders.list.find((o) => o.id === view.id) ?? null : null;
  const detail = (id: string) => setView({ kind: 'detail', id }), list = () => setView({ kind: 'list' });
  if (view.kind === 'form') return <OrderForm key={view.id ?? 'new'} niche={props.niche} order={order} claim={view.claim} orders={orders} catalog={catalog} byId={byId} customers={customers} onBack={() => (order ? detail(order.id) : list())} onSaved={detail} />;
  if (order) {
    const back = () => detail(order.id), p = { order, orders, onBack: back };
    if (view.kind === 'authorize') return <Authorize {...p} canExcept />;
    if (view.kind === 'pay' || view.kind === 'refund') return <Money {...p} refund={view.kind === 'refund'} />;
    if (view.kind === 'deliver') return <Deliver {...p} byId={byId} />;
    if (view.kind === 'review' && order.field?.toReview) return <Review {...p} catalog={catalog} byId={byId} />;
    if (view.kind === 'serials') return <Serials {...p} byId={byId} />;
    if (view.kind === 'discount') return <Discount {...p} />;
    if (view.kind === 'cancel') return <Cancel {...p} onDone={list} />;
    return <Detail {...props} order={order} go={(kind) => setView({ kind, id: order.id })} onBack={list} />;
  }
  const q = filter.trim().toLowerCase(), closed = tab === 'encerradas', rank = { concluida: 0, orcamento: 1, autorizada: 2, execucao: 3, faturada: 4, cancelada: 4 };
  const shown = orders.list.filter((o) => (o.status === 'faturada' || o.status === 'cancelada') === closed && (!q || `${o.number} ${o.customer} ${o.technician} ${o.description} ${o.equipment}`.toLowerCase().includes(q))).sort((a, b) => Number(!!b.field?.toReview || pendingReceipts(b).length > 0) - Number(!!a.field?.toReview || pendingReceipts(a).length > 0) || rank[a.status] - rank[b.status] || b.number - a.number);
  return (
    <Modal title="Ordens de serviço" width={tab === 'agenda' ? 1180 : 760} onClose={onClose}>
      <div className="os-bar">
        <div className="segmented">{([['abertas', 'Em andamento'], ['agenda', 'Agenda'], ['encerradas', 'Encerradas'], ['garantias', 'Garantias']] as const).map(([k, n]) => <button key={k} className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}>{n}</button>)}</div>
        {(tab === 'abertas' || closed) && <input className="os-search" aria-label="Buscar OS" placeholder="Buscar cliente, técnico ou número" value={filter} onChange={(e) => setFilter(e.target.value)} />}
        <button className="btn primary" data-autofocus onClick={() => setView({ kind: 'form', id: null })}><Plus size={15} />Nova OS</button>
      </div>
      {orders.loadError && <p className="os-error" role="alert">{orders.loadError}</p>}
      {tab === 'agenda' ? <Agenda list={orders.list} field={orders.field} onOpen={detail} /> : tab === 'garantias' ? <Garantias online={props.online} onClaim={(h) => setView({ kind: 'form', id: null, claim: h })} /> : <>
      {!shown.length && <p className="muted">{q ? 'Nada encontrado com essa busca.' : closed ? 'Nenhuma ordem encerrada.' : 'Nenhuma ordem em andamento. Toque em Nova OS para começar.'}</p>}
      <ul className="os-list">
        {shown.map((o) => (
          <li key={o.id}>
            <button className="os-card" onClick={() => detail(o.id)}>
              <span><strong>OS {o.number} · {o.customer}</strong><span className={'os-tag ' + o.status}>{o.status === 'faturada' && !o.saleId ? 'Encerrada sem cobrança' : ORDER_LABEL[o.status]}</span>{o.coverage && <span className="os-tag">{COVERAGE_LABEL[o.coverage]}</span>}
                {(o.field?.toReview || pendingReceipts(o).length > 0) && !closed ? <span className="os-tag wait">{o.field?.toReview ? 'Conferir atendimento' : 'Conferir dinheiro'}</span> : o.field && !closed && o.field.status !== 'concluida' && <span className="os-tag">{FIELD_LABEL[o.field.status]}</span>}
                <small>{[o.description, o.kind === 'bancada' ? o.equipment : o.technician && `Técnico: ${o.technician}`, when(o.scheduledAt), o.saleNumber && `Venda ${o.saleNumber}`].filter(Boolean).join(' · ')}</small></span>
              <span className="os-side"><strong>{formatBRL(o.total)}</strong>{o.paid > 0 && o.status !== 'faturada' && <small>Sinal: {formatBRL(o.paid)}</small>}</span>
              <ChevronRight size={18} aria-hidden />
            </button>
          </li>
        ))}
      </ul></>}
    </Modal>
  );
}

function Detail({ order: o, orders, storeName, byId, can, online, onCharge, go, onBack }: Props & { order: ServiceOrder; go: (k: 'form' | 'authorize' | 'pay' | 'refund' | 'deliver' | 'cancel' | 'review' | 'serials' | 'discount') => void; onBack: () => void }) {
  const states = new Map(partStates(o, (id) => !!byId.get(id) && !byId.get(id)!.service).map((s) => [s.sku, s]));
  const open = o.status !== 'faturada' && o.status !== 'cancelada', working = o.status === 'autorizada' || o.status === 'execucao';
  const waiting = working && [...states.values()].some((s) => s.left > 0), link = quoteLink(o, storeName, (id) => nameOf(byId.get(id)));
  let main: ReactNode = null;
  if (o.status === 'orcamento') main = <button className="btn primary" disabled={!o.items.length} onClick={() => go('authorize')}>Autorizar serviço</button>;
  else if (o.field?.toReview && can('picking')) main = <button className="btn primary" onClick={() => go('review')}>Conferir atendimento</button>;
  else if (waiting && can('picking')) main = <button className="btn primary" onClick={() => go('deliver')}>Entregar peças</button>;
  else if (working) main = <button className="btn primary" disabled={orders.busy || waiting || !!o.field?.toReview} onClick={() => void orders.run('order.complete', { id: o.id })}>Concluir serviço</button>;
  else if (o.status === 'concluida') main = <button className="btn primary" onClick={() => onCharge(o)}>Cobrar no caixa</button>;
  return (
    <Modal title={`OS ${o.number} · ${o.customer}`} width={760} onClose={onBack} footer={<><button className="btn" onClick={onBack}>Voltar</button>{main}</>}>
      <div className="os-head"><span className={'os-tag ' + o.status}>{ORDER_LABEL[o.status]}</span><span className="os-tag">{KIND_LABEL[o.kind]}</span>{o.coverage && <span className="os-tag">{COVERAGE_LABEL[o.coverage]}{o.coverageRef ? `: ${o.coverage === 'garantia' ? 'OS' : 'contrato'} ${o.coverageRef.number}` : ''}</span>}
        {o.field && <span className="os-tag">{FIELD_LABEL[o.field.status]}</span>}
        {waiting && <span className="os-tag wait">Aguardando retirada das peças</span>}</div>
      <dl className="os-facts">
        <div className="wide"><dt>Serviço</dt><dd>{o.description}</dd></div>
        {o.equipment && <div className="wide"><dt>Aparelho</dt><dd>{o.equipment}</dd></div>}
        {o.address && <div className="wide"><dt>Endereço</dt><dd>{o.address}</dd></div>}
        {o.phone && <div><dt>Telefone</dt><dd>{o.phone}</dd></div>}
        {o.technician && <div><dt>Técnico</dt><dd>{o.technician}</dd></div>}
        {o.scheduledAt && <div><dt>Agendado</dt><dd>{when(o.scheduledAt)}</dd></div>}
        {o.auth && <div><dt>Autorizado por</dt><dd>{o.auth.by}, {AUTH_HOW[o.auth.how].toLowerCase()}, {when(o.auth.at)}</dd></div>}
      </dl>
      {working && o.kind === 'campo' && orders.field.linked && o.field && o.field.status !== 'concluida' && !waiting && <p className="muted">O técnico ainda não concluiu no celular. Se você concluir aqui, o atendimento dele é encerrado.</p>}
      <table className="os-table"><thead><tr><th>Item</th><th>Qtd.</th><th>Peça</th><th className="num">Valor</th></tr></thead><tbody>
        {o.items.map((i) => { const s = states.get(i.productId); return <tr key={i.productId}><td>{nameOf(byId.get(i.productId))}{o.serials.some((x) => x.sku === i.productId) && <small className="os-sub">Série: {o.serials.filter((x) => x.sku === i.productId).map((x) => x.serial).join(', ')}</small>}{o.warranties.filter((w) => w.sku === i.productId).map((w) => <small key={w.sku} className="os-sub">Garantia até {dateBR(w.until)}</small>)}</td><td>{qtyText(i.qty)}</td>
          <td>{!s ? 'Serviço' : !o.auth ? 'Reserva ao autorizar' : !s.left ? 'Com o técnico' : s.out ? `${qtyText(s.out)} com o técnico, ${qtyText(s.left)} reservado` : 'Reservado'}</td><td className="num">{formatBRL(lineValue(i.price, i.qty))}</td></tr>; })}
      </tbody></table>
      <div className="os-sum">{o.discount > 0 && <><span>Valor cheio</span><strong>{formatBRL(orderTotal(o.items))}</strong><span>Desconto</span><strong>{formatBRL(-o.discount)}</strong></>}<span>Total</span><strong>{formatBRL(o.total)}</strong>{o.paid > 0 && <><span>Sinal recebido</span><strong>{formatBRL(o.paid)}</strong><span>Falta receber</span><strong>{formatBRL(o.total - o.paid)}</strong></>}</div>
      {online && can('reports') && o.items.length > 0 && <ProfitBox id={o.id} stamp={o.updatedAt} />}
      <FieldSection order={o} orders={orders} online={online} can={can} />
      {o.moves.length > 0 && <details className="os-moves"><summary>Movimentação das peças</summary><ul>{o.moves.map((m, n) => <li key={n}>{when(m.at)}: {m.kind === 'saida' ? 'saiu com' : 'voltou de'} {m.person}, {m.items.map((i) => `${qtyText(i.qty)} ${nameOf(byId.get(i.sku))}`).join(', ')} ({m.userName})</li>)}</ul></details>}
      {open && <div className="os-actions">
        {o.status !== 'concluida' && <button className="btn" onClick={() => go('form')}><Pencil size={14} />Editar</button>}
        {o.status === 'concluida' && <button className="btn" disabled={orders.busy} onClick={() => void orders.run('order.reopen', { id: o.id })}>Reabrir serviço</button>}
        {states.size > 0 && can('picking') && <button className="btn" onClick={() => go('serials')}>Números de série</button>}
        {link && <a className="btn" href={link} target="_blank" rel="noreferrer"><MessageCircle size={14} />Enviar por WhatsApp</a>}
        {o.items.length > 0 && o.coverage !== 'garantia' && can('sale') && <button className="btn" onClick={() => go('discount')}>{o.discount ? 'Mudar desconto' : 'Dar desconto'}</button>}
        {o.total > o.paid && can('cash') && <button className="btn" onClick={() => go('pay')}>Receber sinal</button>}
        {o.paid > 0 && can('cancel') && <button className="btn" onClick={() => go('refund')}>Devolver sinal</button>}
        {can('cancel') && <button className="btn danger" onClick={() => go('cancel')}>Cancelar OS</button>}
      </div>}
      {o.status === 'faturada' && !o.saleId && <div className="os-actions"><button className="btn" disabled={orders.busy} onClick={() => void orders.run('order.reopen', { id: o.id })}>Reabrir serviço</button></div>}
      {orders.error && <p className="os-error" role="alert">{orders.error}</p>}
    </Modal>
  );
}

interface Step { order: ServiceOrder; orders: Orders; onBack: () => void }
function Authorize({ order: o, orders, onBack }: Step & { canExcept: boolean }) {
  const [by, setBy] = useState(o.customer), [how, setHow] = useState<AuthHow>('loja'), [exception, setException] = useState(false), [short, setShort] = useState<{ name: string; qty: number }[] | null>(null);
  const missing = Math.max(0, requiredToAuthorize(orders.rules, o.total) - o.paid);
  if (short) return <Modal title={`OS ${o.number} autorizada`} onClose={onBack} footer={<button className="btn primary" data-autofocus onClick={onBack}>Entendi</button>}><p>Faltam peças no estoque para esta OS:</p><ul>{short.map((s) => <li key={s.name}>{qtyText(s.qty)} de {s.name}</li>)}</ul><p className="muted">Elas também aparecem para o estoquista em “Em falta”.</p></Modal>;
  return <StepModal title={`Autorizar OS ${o.number}`} orders={orders} onBack={onBack} action="Autorizar" disabled={!by.trim() || (missing > 0 && !exception)} onSubmit={() => void orders.run<{ shortages?: { name: string; qty: number }[] }>('order.authorize', { id: o.id, by, how, exception }).then((r) => { if (!r) return; if (r.shortages?.length) setShort(r.shortages); else onBack(); })}>
    <p className="wide">Total de <b>{formatBRL(o.total)}</b>. As peças ficam reservadas e só saem do estoque quando o técnico retirar.</p>
    <label>Quem autorizou<input data-autofocus value={by} maxLength={120} onChange={(e) => setBy(e.target.value)} /></label>
    <HowField how={how} set={setHow} />
    {missing > 0 && <div className="wide os-warn"><p>A loja exige pagamento antes de autorizar. Falta receber <b>{formatBRL(missing)}</b>.</p><label className="os-check"><input type="checkbox" checked={exception} onChange={(e) => setException(e.target.checked)} />Autorizar sem esse pagamento (precisa do gerente e fica registrado)</label></div>}
  </StepModal>;
}

function Money({ order: o, orders, onBack, refund }: Step & { refund: boolean }) {
  const limit = refund ? o.paid : o.total - o.paid, suggested = refund ? o.paid : Math.max(0, requiredToAuthorize(orders.rules, o.total) - o.paid) || limit;
  const [method, setMethod] = useState<'dinheiro' | 'pix' | 'debito' | 'credito'>('dinheiro'), [text, setText] = useState(() => formatBRL(suggested)), [confirmed, setConfirmed] = useState(false);
  const amount = parseBRL(text) ?? 0, electronic = method !== 'dinheiro';
  return <StepModal title={`${refund ? 'Devolver' : 'Receber'} sinal da OS ${o.number}`} orders={orders} onBack={onBack} action={refund ? 'Confirmar devolução' : 'Confirmar recebimento'} danger={refund} disabled={amount <= 0 || amount > limit || (electronic && !confirmed)}
    onSubmit={() => void orders.run(refund ? 'order.refund' : 'order.pay', { id: o.id, method, amount, ...(refund ? { confirmed } : {}) }).then((r) => r && onBack())}>
    <p className="wide">{refund ? `Já recebido: ${formatBRL(o.paid)}` : `Falta receber: ${formatBRL(limit)}`}. O valor {refund ? 'sai do' : 'entra no'} seu caixa agora.</p>
    <label>Valor<input data-autofocus inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} /></label>
    <label>Forma<select value={method} onChange={(e) => { setMethod(e.target.value as typeof method); setConfirmed(false); }}>{(['dinheiro', 'pix', 'debito', 'credito'] as const).map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}</select></label>
    {electronic && <label className="wide os-check"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />{refund ? 'Já estornei no banco ou na maquininha' : 'Conferi o pagamento no banco ou na maquininha'}</label>}
  </StepModal>;
}

function Discount({ order: o, orders, onBack }: Step) {
  const gross = orderTotal(o.items), [text, setText] = useState(() => (o.discount ? formatBRL(o.discount) : '')), percent = /^\s*(\d{1,2}(?:[.,]\d+)?)\s*%\s*$/.exec(text);
  const value = percent ? Math.round((gross * Number(percent[1].replace(',', '.'))) / 100) : text.trim() ? parseBRL(text) : 0;
  let problem = ''; try { if (value === null) problem = 'Use um valor como 50,00 ou 10%'; else checkDiscount(o, value); } catch (e) { problem = (e as Error).message; }
  return <StepModal title={`Desconto na OS ${o.number}`} orders={orders} onBack={onBack} action={value ? 'Aplicar desconto' : 'Tirar desconto'} disabled={!!problem || value === o.discount} onSubmit={() => void orders.run('order.discount', { id: o.id, discount: value }).then((r) => r && onBack())}>
    <label className="wide">Desconto em reais ou em %<input data-autofocus inputMode="text" placeholder="50,00 ou 10%" value={text} onChange={(e) => setText(e.target.value)} /></label>
    <div className="os-sum wide"><span>Valor cheio</span><strong>{formatBRL(gross)}</strong><span>Desconto</span><strong>{formatBRL(-(value ?? 0))}</strong><span>Fica por</span><strong>{formatBRL(Math.max(0, gross - (value ?? 0)))}</strong></div>
    {problem && text.trim() && <p className="wide os-error">{problem}</p>}
    <p className="wide muted">Quem não tem permissão de desconto precisa da aprovação do gerente ou do dono.</p>
  </StepModal>;
}

function Deliver({ order: o, orders, onBack, byId }: Step & { byId: Map<string, Product> }) {
  const left = partStates(o, (id) => !!byId.get(id) && !byId.get(id)!.service).filter((s) => s.left > 0);
  const [to, setTo] = useState(o.technician), [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(left.map((s) => [s.sku, qtyText(s.left)])));
  const items = left.map((s) => ({ sku: s.sku, qty: milli(qty[s.sku] ?? '0') || 0 })).filter((i) => i.qty > 0);
  return <StepModal title={`Entregar peças da OS ${o.number}`} orders={orders} onBack={onBack} action="Confirmar saída" disabled={!to.trim() || !items.length} onSubmit={() => void orders.run('order.deliver', { id: o.id, to, items }).then((r) => r && onBack())}>
    <p className="wide">A saída do estoque acontece agora{o.paid < o.total ? ', mesmo com valor a receber' : ''}.</p>
    <label className="wide">Quem está levando<input data-autofocus value={to} maxLength={80} onChange={(e) => setTo(e.target.value)} /></label>
    <div className="os-items wide">{left.map((s) => <div key={s.sku} className="two"><span>{nameOf(byId.get(s.sku))}</span><input inputMode="decimal" aria-label={`Quantidade de ${byId.get(s.sku)?.name}`} value={qty[s.sku]} onChange={(e) => setQty({ ...qty, [s.sku]: e.target.value })} /></div>)}</div>
  </StepModal>;
}

function Cancel({ order: o, orders, onBack, onDone }: Step & { onDone: () => void }) {
  const [reason, setReason] = useState(''), out = o.parts.some((p) => p.taken > p.returned);
  return <StepModal title={`Cancelar OS ${o.number}?`} orders={orders} onBack={onBack} action="Cancelar OS" danger disabled={reason.trim().length < 3} onSubmit={() => void orders.run('order.cancel', { id: o.id, reason: reason.trim() }).then((r) => r && onDone())}>
    <p className="wide">As peças reservadas são liberadas.{out && ' As que já saíram ficam para o estoquista receber de volta.'}</p>
    <label className="wide">Motivo<input data-autofocus value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
  </StepModal>;
}

function Serials({ order: o, orders, onBack, byId }: Step & { byId: Map<string, Product> }) {
  const parts = o.items.filter((i) => byId.get(i.productId) && !byId.get(i.productId)!.service), [sku, setSku] = useState(parts[0]?.productId ?? ''), saved = (k: string) => o.serials.filter((x) => x.sku === k).map((x) => x.serial).join('\n'), [text, setText] = useState(() => saved(parts[0]?.productId ?? ''));
  const list = text.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean), max = (parts.find((i) => i.productId === sku)?.qty ?? 0) / 1000;
  return <StepModal title={`Números de série da OS ${o.number}`} orders={orders} onBack={onBack} action="Salvar números" disabled={!sku || list.length > max} onSubmit={() => void orders.run('order.serials', { id: o.id, sku, serials: list }).then((r) => r && onBack())}>
    <label className="wide">Produto<select value={sku} onChange={(e) => { setSku(e.target.value); setText(saved(e.target.value)); }}>{parts.map((i) => <option key={i.productId} value={i.productId}>{nameOf(byId.get(i.productId))}</option>)}</select></label>
    <label className="wide">Um número por linha. O leitor de código também serve.<textarea data-autofocus rows={5} value={text} onChange={(e) => setText(e.target.value)} /></label>
    <p className={'wide ' + (list.length > max ? 'os-error' : 'muted')}>{list.length} de {max}</p>
  </StepModal>;
}

const toInput = (ms: number | null) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');

function OrderForm({ niche, order, claim, orders, catalog, byId, customers, onBack, onSaved }: { niche?: NicheId; order: ServiceOrder | null; claim?: WarrantyHit; orders: Orders; catalog: Product[]; byId: Map<string, Product>; customers: string[]; onBack: () => void; onSaved: (id: string) => void }) {
  const [id] = useState(() => order?.id ?? newCommandId());
  const [f, setF] = useState({ customer: order?.customer ?? claim?.customer ?? '', phone: order?.phone ?? claim?.phone ?? '', address: order?.address ?? claim?.address ?? '', fieldType: order?.fieldType ?? '', equipment: order?.equipment ?? '', technician: order?.technician ?? '', description: order?.description ?? '', scheduled: toInput(order?.scheduledAt ?? null) });
  const [kind, setKind] = useState<OrderKind>(order?.kind ?? 'campo');
  const [items, setItems] = useState(() => (order?.items ?? []).map((i) => ({ productId: i.productId, qty: qtyText(i.qty) })));
  const [by, setBy] = useState(order?.customer ?? ''), [how, setHow] = useState<AuthHow>('telefone'), [exception, setException] = useState(false);
  const { setError } = orders;
  const field = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  // Item já autorizado mantém o preço combinado.
  const agreed = new Map(order && order.status !== 'orcamento' ? order.items.map((i) => [i.productId, i.price]) : []);
  const coverage = order?.coverage ?? (claim ? 'garantia' : '');
  const price = (pid: string) => coverage === 'garantia' || (coverage === 'contrato' && byId.get(pid)?.service) ? 0 : agreed.get(pid) ?? byId.get(pid)?.price ?? 0;
  const discount = order?.discount ?? 0, total = Math.max(0, items.reduce((n, i) => n + lineValue(price(i.productId), milli(i.qty) || 0), 0) - discount);
  const raised = !!order?.auth && order.status !== 'orcamento' && total > order.auth.total, missing = raised ? Math.max(0, requiredToAuthorize(orders.rules, total) - order.paid) : 0;
  const technicians = [...new Set([...orders.field.technicians, ...orders.list.map((o) => o.technician)].filter(Boolean))], at = f.scheduled ? new Date(f.scheduled).getTime() : null;
  const clash = conflictsOf(orders.list, { id, kind, technician: f.technician, scheduledAt: at, fieldType: f.fieldType }, orders.field.types), unknown = kind === 'campo' && orders.field.linked && f.technician.trim() && !orders.field.technicians.some((t) => t.toLowerCase() === f.technician.trim().toLowerCase());
  const submit = () => {
    try {
      const o = validateOrder({ id, kind, ...f, scheduledAt: f.scheduled ? new Date(f.scheduled).getTime() : null, warrantyOf: claim?.id ?? null, items: items.map((i) => ({ productId: i.productId, qty: milli(i.qty) })), authorization: raised ? { by, how, exception } : null });
      void orders.run('order.save', { ...o }).then((r) => r && onSaved(id));
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <Modal title={order ? `Editar OS ${order.number}` : claim ? `Garantia da OS ${claim.number}` : 'Nova ordem de serviço'} width={760} onClose={() => { if (!orders.busy) onBack(); }} footer={<>
      <button className="btn" disabled={orders.busy} onClick={onBack}>Voltar</button>
      <button className="btn primary" disabled={orders.busy} onClick={submit}>{raised ? 'Salvar e autorizar aumento' : order ? 'Salvar' : claim ? 'Abrir atendimento' : 'Salvar orçamento'}</button>
    </>}>
      <div className="os-form">
        <div className="wide segmented wide-seg" role="group" aria-label="Onde será feito">{(['campo', 'bancada'] as const).map((k) => <button key={k} type="button" className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>{k === 'campo' ? 'No endereço do cliente' : 'Na bancada da loja'}</button>)}</div>
        <label>Cliente<input data-autofocus list="os-clientes" maxLength={120} {...field('customer')} /></label>
        <label>Telefone<input inputMode="tel" maxLength={30} {...field('phone')} /></label>
        {kind === 'campo' ? <label className="wide">Endereço<input maxLength={200} {...field('address')} /></label>
          : <label className="wide">Aparelho, número de série e acessórios<input maxLength={200} placeholder={niche && NICHES[niche].bench} {...field('equipment')} /></label>}
        {!order && !claim && niche && <div className="wide os-jobs" role="group" aria-label="Textos prontos">{NICHES[niche].jobs.map((j) => <button key={j.label} type="button" className="btn" onClick={() => setF({ ...f, description: j.text, fieldType: orders.field.types.some((t) => t.key === j.type) ? j.type : f.fieldType })}>{j.label}</button>)}</div>}
        <label className="wide">{kind === 'campo' ? 'Serviço' : 'Defeito ou serviço'}<textarea rows={2} maxLength={1000} {...field('description')} /></label>
        <label>Técnico<input list="os-tecnicos" maxLength={80} {...field('technician')} /></label>
        <label>{kind === 'campo' ? 'Data e hora' : 'Previsão de entrega'}<input type="datetime-local" {...field('scheduled')} /></label>
        {kind === 'campo' && orders.field.types.length > 0 && <label className="wide">Tipo no celular do técnico<select {...field('fieldType')}><option value="">Padrão ({orders.field.types[0].label})</option>{orders.field.types.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></label>}
        {clash.length > 0 && <p className="wide os-warn" role="status">{f.technician} já tem a OS {clash.map((c) => `${c.number} (${when(c.scheduledAt)})`).join(', ')} nesse horário.</p>}
        {unknown && <p className="wide os-warn" role="status">{f.technician} não está no app dos técnicos. A OS não vai aparecer no celular de ninguém até você escolher um nome da lista.</p>}
        {coverage && <p className="wide muted">{coverage === 'garantia' ? 'Atendimento em garantia: nada é cobrado. As peças saem do estoque normalmente.' : 'Visita de contrato: a mão de obra está coberta; peças são cobradas.'}</p>}
        <datalist id="os-clientes">{customers.filter((c) => c !== 'Consumidor final').map((c) => <option key={c} value={c} />)}</datalist>
        <datalist id="os-tecnicos">{technicians.map((t) => <option key={t} value={t} />)}</datalist>
        <label className="wide">Adicionar peça ou serviço
          <select value="" onChange={(e) => setItems([...items, { productId: e.target.value, qty: '1' }])}>
            <option value="" disabled>Selecione</option>
            {catalog.filter((p) => !items.some((i) => i.productId === p.id)).map((p) => <option key={p.id} value={p.id}>{nameOf(p)} · {formatBRL(p.price)}</option>)}
          </select>
        </label>
        <div className="os-items wide">
          {items.map((i, n) => { const p = byId.get(i.productId); return (
            <div key={i.productId}>
              <span>{nameOf(p)}</span>
              <input aria-label={`Quantidade de ${p?.name ?? 'item inativo'}`} inputMode="decimal" value={i.qty} onChange={(e) => setItems(items.map((x, k) => (k === n ? { ...x, qty: e.target.value } : x)))} />
              <strong className="num">{formatBRL(lineValue(price(i.productId), milli(i.qty) || 0))}</strong>
              <button className="icon-btn danger" aria-label={`Remover ${p?.name ?? 'item inativo'}`} onClick={() => setItems(items.filter((_, k) => k !== n))}><Trash2 size={15} /></button>
            </div>); })}
        </div>
        <div className="total wide"><span>Total da OS{discount > 0 && `, com desconto de ${formatBRL(discount)}`}</span><strong>{formatBRL(total)}</strong></div>
        {raised && <div className="wide os-warn os-form"><p className="wide">O valor subiu de {formatBRL(order.auth!.total)} para {formatBRL(total)}. Registre quem autorizou o aumento.</p>
          <label>Quem autorizou<input value={by} maxLength={120} onChange={(e) => setBy(e.target.value)} /></label><HowField how={how} set={setHow} />
          {missing > 0 && <label className="wide os-check"><input type="checkbox" checked={exception} onChange={(e) => setException(e.target.checked)} />Falta receber {formatBRL(missing)} pela regra da loja. Autorizar mesmo assim (precisa do gerente)</label>}</div>}
      </div>
      {orders.error && <p className="os-error" role="alert">{orders.error}</p>}
    </Modal>
  );
}
