// Ordens de serviço no caixa: lista, cadastro e cobrança.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Modal } from '../../components/Modal.tsx';
import { api, command, newCommandId } from '../../api/client.ts';
import { formatBRL } from '../../domain/money.ts';
import type { Product } from '../../domain/types.ts';
import { ORDER_LABEL, orderTotal, validateOrder, type OrderInput, type ServiceOrder } from './ordens.ts';

const DEMO: ServiceOrder[] = ([
  [1044, 'aberta', 'Clínica Vida', 'Diego', 'Instalar fechadura biométrica na recepção', [['p17', 1], ['p20', 1]]],
  [1042, 'concluida', 'Padaria Aurora', 'Rafael', 'Instalação de 4 câmeras com gravador', [['p01', 4], ['p05', 1], ['p08', 1], ['p19', 4]]],
  [1041, 'concluida', 'Condomínio Ipê', 'Diego', 'Troca de fonte queimada', [['p11', 1], ['p20', 1]]],
  [1039, 'concluida', 'Oficina Central', 'Rafael', 'Nobreak para o gravador', [['p12', 1]]],
] as const).map(([number, status, customer, technician, description, items]) => ({
  id: 'demo-' + number, number, status, customer, technician, description, phone: '', items: items.map(([productId, n]) => ({ productId, qty: n * 1000 })),
  saleId: null, saleNumber: null, createdAt: 0, updatedAt: 0,
}));

export interface Orders { list: ServiceOrder[]; ready: number; error: string; reload: () => Promise<void>; save: (o: OrderInput, commandId: string) => Promise<void>; cancel: (id: string, reason: string) => Promise<void> }

export function useOrders(online: boolean, enabled: boolean): Orders {
  const [list, setList] = useState<ServiceOrder[]>(online ? [] : DEMO);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const reload = useCallback(async () => {
    if (!online || !enabled) return;
    const n = ++generation.current;
    try {
      const { orders } = await api.get<{ orders: ServiceOrder[] }>('/api/orders');
      if (n !== generation.current) return;
      setList((old) => (JSON.stringify(old) === JSON.stringify(orders) ? old : orders));
      setError('');
    } catch (e) { if (n === generation.current) setError((e as Error).message); }
  }, [online, enabled]);
  useEffect(() => { void reload(); }, [reload]);
  const save = useCallback(async (o: OrderInput, commandId: string) => {
    if (online) { await command('order.save', o, commandId); await reload(); return; }
    const v = validateOrder(o);
    setList((old) => {
      const prev = old.find((x) => x.id === v.id);
      const next: ServiceOrder = { ...v, number: prev?.number ?? Math.max(...old.map((x) => x.number)) + 1, status: v.done ? 'concluida' : 'aberta', saleId: null, saleNumber: null, createdAt: 0, updatedAt: 0 };
      return prev ? old.map((x) => (x.id === v.id ? next : x)) : [next, ...old];
    });
  }, [online, reload]);
  const cancel = useCallback(async (id: string, reason: string) => {
    if (online) { await command('order.cancel', { id, reason }); await reload(); return; }
    setList((old) => old.map((x) => (x.id === id ? { ...x, status: 'cancelada' } : x)));
  }, [online, reload]);
  const ready = useMemo(() => list.filter((o) => o.status === 'concluida').length, [list]);
  return { list, ready, error, reload, save, cancel };
}

interface Props { orders: Orders; online: boolean; catalog: Product[]; byId: Map<string, Product>; customers: string[]; canCancel: boolean; onCharge: (o: ServiceOrder) => void; onClose: () => void }

export function OrdersDialog({ orders, catalog, byId, customers, canCancel, onCharge, onClose }: Props) {
  const [editing, setEditing] = useState<ServiceOrder | 'new' | null>(null);
  const [cancelling, setCancelling] = useState<ServiceOrder | null>(null);
  const [closed, setClosed] = useState(false);
  if (editing) return <OrderForm key={editing === 'new' ? 'new' : editing.id} order={editing === 'new' ? null : editing} orders={orders} catalog={catalog} byId={byId} customers={customers} onDone={() => setEditing(null)} />;
  if (cancelling) return <CancelForm order={cancelling} orders={orders} onDone={() => setCancelling(null)} />;
  const rank = { concluida: 0, aberta: 1, faturada: 2, cancelada: 2 };
  const shown = orders.list.filter((o) => (o.status === 'faturada' || o.status === 'cancelada') === closed).sort((a, b) => rank[a.status] - rank[b.status] || b.number - a.number);
  return (
    <Modal title="Ordens de serviço" width={720} onClose={onClose}>
      <div className="os-bar">
        <div className="segmented">
          <button className={closed ? '' : 'on'} aria-pressed={!closed} onClick={() => setClosed(false)}>Em andamento</button>
          <button className={closed ? 'on' : ''} aria-pressed={closed} onClick={() => setClosed(true)}>Encerradas</button>
        </div>
        <button className="btn primary" data-autofocus onClick={() => setEditing('new')}><Plus size={15} />Nova OS</button>
      </div>
      {orders.error && <p className="os-error" role="alert">{orders.error}</p>}
      {!shown.length && <p className="muted">{closed ? 'Nenhuma ordem encerrada.' : 'Nenhuma ordem em andamento. Toque em Nova OS para começar.'}</p>}
      <ul className="os-list">
        {shown.map((o) => (
          <li className="os-card" key={o.id}>
            <div>
              <strong>OS {o.number} · {o.customer}</strong><span className={'os-tag ' + o.status}>{ORDER_LABEL[o.status]}</span>
              <p>{o.description}{o.technician && ` · Técnico: ${o.technician}`}{o.saleNumber && ` · Venda ${o.saleNumber}`}</p>
            </div>
            <div className="os-side">
              <strong>{formatBRL(orderTotal(o.items, (id) => byId.get(id)?.price))}</strong>
              {!closed && (
                <div className="os-actions">
                  <button className="icon-btn outline" aria-label={`Editar OS ${o.number}`} onClick={() => setEditing(o)}><Pencil size={15} /></button>
                  {canCancel && <button className="icon-btn danger" aria-label={`Cancelar OS ${o.number}`} onClick={() => setCancelling(o)}><Trash2 size={15} /></button>}
                  {o.status === 'concluida' && <button className="btn primary" onClick={() => onCharge(o)}>Cobrar no caixa</button>}
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

/** Executa uma gravação por vez e mostra o erro no próprio formulário. */
function useSubmit(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await fn(); onDone(); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return { busy, error, setError, run };
}

function CancelForm({ order, orders, onDone }: { order: ServiceOrder; orders: Orders; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const s = useSubmit(onDone);
  return (
    <Modal title={`Cancelar OS ${order.number}?`} onClose={onDone} footer={<>
      <button className="btn" onClick={onDone}>Voltar</button>
      <button className="btn danger" disabled={s.busy || reason.trim().length < 3} onClick={() => void s.run(() => orders.cancel(order.id, reason.trim()))}>Cancelar OS</button>
    </>}>
      <div className="os-form"><label className="wide">Motivo<input data-autofocus value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label></div>
      {s.error && <p className="os-error" role="alert">{s.error}</p>}
    </Modal>
  );
}

const milli = (v: string) => Math.round(Number(v.replace(',', '.')) * 1000);

function OrderForm({ order, orders, catalog, byId, customers, onDone }: { order: ServiceOrder | null; orders: Orders; catalog: Product[]; byId: Map<string, Product>; customers: string[]; onDone: () => void }) {
  const [id] = useState(() => order?.id ?? newCommandId());
  const [f, setF] = useState({ customer: order?.customer ?? '', phone: order?.phone ?? '', technician: order?.technician ?? '', description: order?.description ?? '' });
  const [items, setItems] = useState(() => (order?.items ?? []).map((i) => ({ productId: i.productId, qty: String(i.qty / 1000).replace('.', ',') })));
  const s = useSubmit(onDone);
  const { setError } = s;
  useEffect(() => setError(''), [f, items, setError]);
  // Mesmo conteúdo reenviado após falha de rede usa o mesmo identificador e não duplica.
  const sent = useRef<{ key: string; id: string } | null>(null);
  const field = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const total = orderTotal(items.map((i) => ({ productId: i.productId, qty: milli(i.qty) || 0 })), (p) => byId.get(p)?.price);
  const technicians = [...new Set(orders.list.map((o) => o.technician).filter(Boolean))];
  const submit = (done: boolean) => void s.run(async () => {
    const o = validateOrder({ id, ...f, done, items: items.map((i) => ({ productId: i.productId, qty: milli(i.qty) })) });
    const key = JSON.stringify(o);
    if (sent.current?.key !== key) sent.current = { key, id: newCommandId() };
    await orders.save(o, sent.current.id);
  });
  return (
    <Modal title={order ? `OS ${order.number}` : 'Nova ordem de serviço'} width={720} onClose={() => { if (!s.busy) onDone(); }} footer={<>
      <button className="btn" disabled={s.busy} onClick={onDone}>Voltar</button>
      <button className="btn" disabled={s.busy} onClick={() => submit(false)}>Salvar em aberto</button>
      <button className="btn primary" disabled={s.busy} onClick={() => submit(true)}>Pronta para cobrar</button>
    </>}>
      <div className="os-form">
        <label>Cliente<input data-autofocus list="os-clientes" maxLength={120} {...field('customer')} /></label>
        <label>Telefone<input inputMode="tel" maxLength={30} {...field('phone')} /></label>
        <label className="wide">Serviço<textarea rows={2} maxLength={1000} {...field('description')} /></label>
        <label className="wide">Técnico<input list="os-tecnicos" maxLength={80} {...field('technician')} /></label>
        <datalist id="os-clientes">{customers.filter((c) => c !== 'Consumidor final').map((c) => <option key={c} value={c} />)}</datalist>
        <datalist id="os-tecnicos">{technicians.map((t) => <option key={t} value={t} />)}</datalist>
        <label className="wide">Adicionar peça ou serviço
          <select value="" onChange={(e) => setItems([...items, { productId: e.target.value, qty: '1' }])}>
            <option value="" disabled>Selecione</option>
            {catalog.filter((p) => !items.some((i) => i.productId === p.id)).map((p) => <option key={p.id} value={p.id}>{p.name} {p.detail} · {formatBRL(p.price)}</option>)}
          </select>
        </label>
        <div className="os-items wide">
          {items.map((i, n) => {
            const p = byId.get(i.productId);
            return (
              <div key={i.productId}>
                <span>{p ? `${p.name} ${p.detail}` : 'Item inativo: remova para continuar'}</span>
                <input aria-label={`Quantidade de ${p?.name ?? 'item inativo'}`} inputMode="decimal" value={i.qty} onChange={(e) => setItems(items.map((x, k) => (k === n ? { ...x, qty: e.target.value } : x)))} />
                <strong className="num">{formatBRL(Math.round(((p?.price ?? 0) * (milli(i.qty) || 0)) / 1000))}</strong>
                <button className="icon-btn danger" aria-label={`Remover ${p?.name ?? 'item inativo'}`} onClick={() => setItems(items.filter((_, k) => k !== n))}><Trash2 size={15} /></button>
              </div>
            );
          })}
        </div>
        <div className="total wide"><span>Total da OS</span><strong>{formatBRL(total)}</strong></div>
      </div>
      {s.error && <p className="os-error" role="alert">{s.error}</p>}
    </Modal>
  );
}
