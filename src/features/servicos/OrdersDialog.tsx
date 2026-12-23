// Ordens de serviço no caixa: lista, cadastro, autorização, sinal, peças e cobrança.
import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight, MessageCircle, Pencil, Plus, Trash2 } from 'lucide-react';
import { Modal } from '../../components/Modal.tsx';
import { newCommandId } from '../../api/client.ts';
import { formatBRL, parseBRL } from '../../domain/money.ts';
import type { Product } from '../../domain/types.ts';
import { METHOD_LABEL } from '../cash/shift.ts';
import { AUTH_HOW, KIND_LABEL, lineValue, ORDER_LABEL, partStates, qtyText, requiredToAuthorize, validateOrder, type AuthHow, type OrderKind, type ServiceOrder } from './ordens.ts';
import { quoteLink } from './mensagem.ts';
import type { Orders } from './useOrders.ts';

interface Props { orders: Orders; storeName: string; catalog: Product[]; byId: Map<string, Product>; customers: string[]; can: (permission: string) => boolean; onCharge: (o: ServiceOrder) => void; onClose: () => void }
type View = { kind: 'list' } | { kind: 'form' | 'detail' | 'authorize' | 'pay' | 'refund' | 'deliver' | 'cancel'; id: string | null };

const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace('.', '') : '');
const nameOf = (p?: Product) => (p ? `${p.name} ${p.detail}`.trim() : 'Item inativo');
const milli = (v: string) => Math.round(Number(v.replace(',', '.')) * 1000);

export function OrdersDialog(props: Props) {
  const { orders, byId, catalog, customers, onClose } = props;
  const [view, setView] = useState<View>({ kind: 'list' }), [closed, setClosed] = useState(false), [filter, setFilter] = useState('');
  const { setError } = orders;
  useEffect(() => setError(''), [view, setError]);
  const order = view.kind !== 'list' && view.id ? orders.list.find((o) => o.id === view.id) ?? null : null;
  const detail = (id: string) => setView({ kind: 'detail', id }), list = () => setView({ kind: 'list' });
  if (view.kind === 'form') return <OrderForm key={view.id ?? 'new'} order={order} orders={orders} catalog={catalog} byId={byId} customers={customers} onBack={() => (order ? detail(order.id) : list())} onSaved={detail} />;
  if (order) {
    const back = () => detail(order.id), p = { order, orders, onBack: back };
    if (view.kind === 'authorize') return <Authorize {...p} canExcept />;
    if (view.kind === 'pay' || view.kind === 'refund') return <Money {...p} refund={view.kind === 'refund'} />;
    if (view.kind === 'deliver') return <Deliver {...p} byId={byId} />;
    if (view.kind === 'cancel') return <Cancel {...p} onDone={list} />;
    return <Detail {...props} order={order} go={(kind) => setView({ kind, id: order.id })} onBack={list} />;
  }
  const q = filter.trim().toLowerCase(), rank = { concluida: 0, orcamento: 1, autorizada: 2, execucao: 3, faturada: 4, cancelada: 4 };
  const shown = orders.list.filter((o) => (o.status === 'faturada' || o.status === 'cancelada') === closed && (!q || `${o.number} ${o.customer} ${o.technician} ${o.description} ${o.equipment}`.toLowerCase().includes(q))).sort((a, b) => rank[a.status] - rank[b.status] || b.number - a.number);
  return (
    <Modal title="Ordens de serviço" width={760} onClose={onClose}>
      <div className="os-bar">
        <div className="segmented">
          <button className={closed ? '' : 'on'} aria-pressed={!closed} onClick={() => setClosed(false)}>Em andamento</button>
          <button className={closed ? 'on' : ''} aria-pressed={closed} onClick={() => setClosed(true)}>Encerradas</button>
        </div>
        <input className="os-search" aria-label="Buscar OS" placeholder="Buscar cliente, técnico ou número" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button className="btn primary" data-autofocus onClick={() => setView({ kind: 'form', id: null })}><Plus size={15} />Nova OS</button>
      </div>
      {orders.loadError && <p className="os-error" role="alert">{orders.loadError}</p>}
      {!shown.length && <p className="muted">{q ? 'Nada encontrado com essa busca.' : closed ? 'Nenhuma ordem encerrada.' : 'Nenhuma ordem em andamento. Toque em Nova OS para começar.'}</p>}
      <ul className="os-list">
        {shown.map((o) => (
          <li key={o.id}>
            <button className="os-card" onClick={() => detail(o.id)}>
              <span><strong>OS {o.number} · {o.customer}</strong><span className={'os-tag ' + o.status}>{ORDER_LABEL[o.status]}</span>
                <small>{[o.description, o.kind === 'bancada' ? o.equipment : o.technician && `Técnico: ${o.technician}`, when(o.scheduledAt), o.saleNumber && `Venda ${o.saleNumber}`].filter(Boolean).join(' · ')}</small></span>
              <span className="os-side"><strong>{formatBRL(o.total)}</strong>{o.paid > 0 && o.status !== 'faturada' && <small>Sinal: {formatBRL(o.paid)}</small>}</span>
              <ChevronRight size={18} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function Detail({ order: o, orders, storeName, byId, can, onCharge, go, onBack }: Props & { order: ServiceOrder; go: (k: 'form' | 'authorize' | 'pay' | 'refund' | 'deliver' | 'cancel') => void; onBack: () => void }) {
  const states = new Map(partStates(o, (id) => !!byId.get(id) && !byId.get(id)!.service).map((s) => [s.sku, s]));
  const open = o.status !== 'faturada' && o.status !== 'cancelada', working = o.status === 'autorizada' || o.status === 'execucao';
  const waiting = working && [...states.values()].some((s) => s.left > 0), link = quoteLink(o, storeName, (id) => nameOf(byId.get(id)));
  let main: ReactNode = null;
  if (o.status === 'orcamento') main = <button className="btn primary" disabled={!o.items.length} onClick={() => go('authorize')}>Autorizar serviço</button>;
  else if (waiting && can('picking')) main = <button className="btn primary" onClick={() => go('deliver')}>Entregar peças</button>;
  else if (working) main = <button className="btn primary" disabled={orders.busy || waiting} onClick={() => void orders.run('order.complete', { id: o.id })}>Concluir serviço</button>;
  else if (o.status === 'concluida') main = <button className="btn primary" onClick={() => onCharge(o)}>Cobrar no caixa</button>;
  return (
    <Modal title={`OS ${o.number} · ${o.customer}`} width={760} onClose={onBack} footer={<><button className="btn" onClick={onBack}>Voltar</button>{main}</>}>
      <div className="os-head"><span className={'os-tag ' + o.status}>{ORDER_LABEL[o.status]}</span><span className="os-tag">{KIND_LABEL[o.kind]}</span>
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
      <table className="os-table"><thead><tr><th>Item</th><th>Qtd.</th><th>Peça</th><th className="num">Valor</th></tr></thead><tbody>
        {o.items.map((i) => { const s = states.get(i.productId); return <tr key={i.productId}><td>{nameOf(byId.get(i.productId))}</td><td>{qtyText(i.qty)}</td>
          <td>{!s ? 'Serviço' : !o.auth ? 'Reserva ao autorizar' : !s.left ? 'Com o técnico' : s.out ? `${qtyText(s.out)} com o técnico, ${qtyText(s.left)} reservado` : 'Reservado'}</td><td className="num">{formatBRL(lineValue(i.price, i.qty))}</td></tr>; })}
      </tbody></table>
      <div className="os-sum"><span>Total</span><strong>{formatBRL(o.total)}</strong>{o.paid > 0 && <><span>Sinal recebido</span><strong>{formatBRL(o.paid)}</strong><span>Falta receber</span><strong>{formatBRL(o.total - o.paid)}</strong></>}</div>
      {o.moves.length > 0 && <details className="os-moves"><summary>Movimentação das peças</summary><ul>{o.moves.map((m, n) => <li key={n}>{when(m.at)}: {m.kind === 'saida' ? 'saiu com' : 'voltou de'} {m.person}, {m.items.map((i) => `${qtyText(i.qty)} ${nameOf(byId.get(i.sku))}`).join(', ')} ({m.userName})</li>)}</ul></details>}
      {open && <div className="os-actions">
        {o.status !== 'concluida' && <button className="btn" onClick={() => go('form')}><Pencil size={14} />Editar</button>}
        {o.status === 'concluida' && <button className="btn" disabled={orders.busy} onClick={() => void orders.run('order.reopen', { id: o.id })}>Reabrir serviço</button>}
        {link && <a className="btn" href={link} target="_blank" rel="noreferrer"><MessageCircle size={14} />Enviar por WhatsApp</a>}
        {o.total > o.paid && can('cash') && <button className="btn" onClick={() => go('pay')}>Receber sinal</button>}
        {o.paid > 0 && can('cancel') && <button className="btn" onClick={() => go('refund')}>Devolver sinal</button>}
        {can('cancel') && <button className="btn danger" onClick={() => go('cancel')}>Cancelar OS</button>}
      </div>}
      {orders.error && <p className="os-error" role="alert">{orders.error}</p>}
    </Modal>
  );
}

interface Step { order: ServiceOrder; orders: Orders; onBack: () => void }
function StepModal({ title, orders, onBack, action, disabled, danger, onSubmit, children }: { title: string; orders: Orders; onBack: () => void; action: string; disabled?: boolean; danger?: boolean; onSubmit: () => void; children: ReactNode }) {
  return <Modal title={title} width={520} onClose={() => { if (!orders.busy) onBack(); }} footer={<><button className="btn" disabled={orders.busy} onClick={onBack}>Voltar</button><button className={danger ? 'btn danger' : 'btn primary'} disabled={orders.busy || disabled} onClick={onSubmit}>{action}</button></>}>
    <div className="os-form">{children}</div>{orders.error && <p className="os-error" role="alert">{orders.error}</p>}
  </Modal>;
}
const HowField = ({ how, set }: { how: AuthHow; set: (h: AuthHow) => void }) => <label>Como<select value={how} onChange={(e) => set(e.target.value as AuthHow)}>{(Object.keys(AUTH_HOW) as AuthHow[]).map((k) => <option key={k} value={k}>{AUTH_HOW[k]}</option>)}</select></label>;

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

const toInput = (ms: number | null) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');

function OrderForm({ order, orders, catalog, byId, customers, onBack, onSaved }: { order: ServiceOrder | null; orders: Orders; catalog: Product[]; byId: Map<string, Product>; customers: string[]; onBack: () => void; onSaved: (id: string) => void }) {
  const [id] = useState(() => order?.id ?? newCommandId());
  const [f, setF] = useState({ customer: order?.customer ?? '', phone: order?.phone ?? '', address: order?.address ?? '', equipment: order?.equipment ?? '', technician: order?.technician ?? '', description: order?.description ?? '', scheduled: toInput(order?.scheduledAt ?? null) });
  const [kind, setKind] = useState<OrderKind>(order?.kind ?? 'campo');
  const [items, setItems] = useState(() => (order?.items ?? []).map((i) => ({ productId: i.productId, qty: qtyText(i.qty) })));
  const [by, setBy] = useState(order?.customer ?? ''), [how, setHow] = useState<AuthHow>('telefone'), [exception, setException] = useState(false);
  const { setError } = orders;
  const field = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  // Item já autorizado mantém o preço combinado.
  const agreed = new Map(order && order.status !== 'orcamento' ? order.items.map((i) => [i.productId, i.price]) : []);
  const price = (pid: string) => agreed.get(pid) ?? byId.get(pid)?.price ?? 0;
  const total = items.reduce((n, i) => n + lineValue(price(i.productId), milli(i.qty) || 0), 0);
  const raised = !!order?.auth && order.status !== 'orcamento' && total > order.auth.total, missing = raised ? Math.max(0, requiredToAuthorize(orders.rules, total) - order.paid) : 0;
  const technicians = [...new Set(orders.list.map((o) => o.technician).filter(Boolean))];
  const submit = () => {
    try {
      const o = validateOrder({ id, kind, ...f, scheduledAt: f.scheduled ? new Date(f.scheduled).getTime() : null, items: items.map((i) => ({ productId: i.productId, qty: milli(i.qty) })), authorization: raised ? { by, how, exception } : null });
      void orders.run('order.save', { ...o }).then((r) => r && onSaved(id));
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <Modal title={order ? `Editar OS ${order.number}` : 'Nova ordem de serviço'} width={760} onClose={() => { if (!orders.busy) onBack(); }} footer={<>
      <button className="btn" disabled={orders.busy} onClick={onBack}>Voltar</button>
      <button className="btn primary" disabled={orders.busy} onClick={submit}>{raised ? 'Salvar e autorizar aumento' : order ? 'Salvar' : 'Salvar orçamento'}</button>
    </>}>
      <div className="os-form">
        <div className="wide segmented wide-seg" role="group" aria-label="Onde será feito">{(['campo', 'bancada'] as const).map((k) => <button key={k} type="button" className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>{k === 'campo' ? 'No endereço do cliente' : 'Na bancada da loja'}</button>)}</div>
        <label>Cliente<input data-autofocus list="os-clientes" maxLength={120} {...field('customer')} /></label>
        <label>Telefone<input inputMode="tel" maxLength={30} {...field('phone')} /></label>
        {kind === 'campo' ? <label className="wide">Endereço<input maxLength={200} {...field('address')} /></label>
          : <label className="wide">Aparelho, número de série e acessórios<input maxLength={200} {...field('equipment')} /></label>}
        <label className="wide">{kind === 'campo' ? 'Serviço' : 'Defeito ou serviço'}<textarea rows={2} maxLength={1000} {...field('description')} /></label>
        <label>Técnico<input list="os-tecnicos" maxLength={80} {...field('technician')} /></label>
        <label>{kind === 'campo' ? 'Data e hora' : 'Previsão de entrega'}<input type="datetime-local" {...field('scheduled')} /></label>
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
        <div className="total wide"><span>Total da OS</span><strong>{formatBRL(total)}</strong></div>
        {raised && <div className="wide os-warn os-form"><p className="wide">O valor subiu de {formatBRL(order.auth!.total)} para {formatBRL(total)}. Registre quem autorizou o aumento.</p>
          <label>Quem autorizou<input value={by} maxLength={120} onChange={(e) => setBy(e.target.value)} /></label><HowField how={how} set={setHow} />
          {missing > 0 && <label className="wide os-check"><input type="checkbox" checked={exception} onChange={(e) => setException(e.target.checked)} />Falta receber {formatBRL(missing)} pela regra da loja. Autorizar mesmo assim (precisa do gerente)</label>}</div>}
      </div>
      {orders.error && <p className="os-error" role="alert">{orders.error}</p>}
    </Modal>
  );
}
