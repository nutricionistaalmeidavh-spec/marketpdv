// Aba do estoquista: separar, entregar, receber de volta e ver o que falta. Sem preços.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client.ts';
import { Modal } from '../../components/Modal.tsx';
import { useSession } from '../../auth/AuthGate.tsx';
import { useCommand } from '../shared/useCommand.ts';
import { onRealtime } from '../rede/changes.ts';
import { KIND_LABEL, qtyText } from './ordens.ts';
import { inTab, missingProducts, PICKING_LABEL, scanPart, type PickingData, type PickingOrder, type PickingProduct, type PickingTab } from './separacao.ts';

const milli = (v: string) => Math.round(Number(v.replace(',', '.')) * 1000) || 0;
const when = (ms: number) => { const d = new Date(ms), today = d.toDateString() === new Date().toDateString(); return (today ? 'Hoje, ' : '') + d.toLocaleString('pt-BR', today ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
const EMPTY: Record<PickingTab, string> = { separar: 'Nada para separar agora.', separadas: 'Nenhuma OS separada esperando o técnico.', tecnico: 'Nenhuma peça na rua.', devolucoes: 'Nenhuma devolução pendente.', falta: 'O estoque cobre tudo o que está reservado.' };
const TABS = Object.keys(PICKING_LABEL) as PickingTab[];

export function Separacao() {
  const perms = useSession().user?.effectivePermissions ?? [];
  const [data, setData] = useState<PickingData | null>(null), [error, setError] = useState(''), [tab, setTab] = useState<PickingTab>('separar'), [open, setOpen] = useState<{ id: string; mode: 'separar' | 'entregar' | 'devolver' } | null>(null), [notice, setNotice] = useState('');
  const load = useCallback(async () => { try { setData(await api.get<PickingData>('/api/picking')); setError(''); } catch (e) { setError((e as Error).message); } }, []);
  useEffect(() => { void load(); const off = onRealtime(() => void load()), t = setInterval(() => void load(), 30_000); return () => { off(); clearInterval(t); }; }, [load]);
  const products = useMemo(() => new Map(data?.products.map((p) => [p.sku, p])), [data]);
  if (!data) return <p className="muted" role="status">{error || 'Carregando…'}</p>;
  const missing = missingProducts(data), count = (t: PickingTab) => (t === 'falta' ? missing.length : data.orders.filter(inTab[t]).length);
  const list = tab === 'falta' ? [] : data.orders.filter(inTab[tab]), current = open && data.orders.find((o) => o.id === open.id);
  const done = (msg: string) => { setOpen(null); setNotice(msg); void load(); };
  const name = (sku: string) => products.get(sku)?.name ?? sku;
  return <div className="pick">
    <div className="pick-tabs" role="group" aria-label="Situação das peças">{TABS.map((t) => <button key={t} aria-pressed={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{PICKING_LABEL[t]}<b className={t === 'falta' && count(t) ? 'bad' : ''}>{count(t)}</b></button>)}</div>
    {error && <p className="os-error" role="alert">{error}</p>}
    {notice && <p className="pick-notice" role="status">{notice}</p>}
    {tab === 'falta' ? (missing.length ? <><ul className="pick-list">{missing.map((p) => <li key={p.sku} className="pick-card"><div><strong>{p.name}</strong><small>Código {p.code}</small></div><p>Na prateleira: {qtyText(p.shelf)} · Reservado: {qtyText(p.reserved)}</p><p className="bad">Faltam {qtyText(p.missing)}</p></li>)}</ul>{perms.includes('stock') && <a className="btn" href="#/gestao/compras">Fazer pedido de compra</a>}</> : <p className="empty">{EMPTY.falta}</p>)
      : list.length ? <ul className="pick-list">{list.map((o) => <li key={o.id} className="pick-card">
        <div><strong>OS {o.number} · {o.customer}</strong><small>{[o.scheduledAt ? when(o.scheduledAt) : 'Sem data', KIND_LABEL[o.kind], o.technician && `Técnico: ${o.technician}`].filter(Boolean).join(' · ')}</small>{o.unpaid && o.status !== 'cancelada' && <span className="os-tag wait">A receber</span>}</div>
        <p>{o.description}</p>
        <ul className="pick-parts">{o.parts.map((p) => { const st = products.get(p.sku), short = p.left > Math.max(0, st?.shelf ?? 0); return <li key={p.sku}><span>{name(p.sku)}</span><b>{tab === 'tecnico' || tab === 'devolucoes' ? `${qtyText(p.out)} fora` : p.left ? `${qtyText(p.separated)} de ${qtyText(p.left)}` : 'entregue'}</b>{short && p.left > 0 && <em className="bad">prateleira: {qtyText(st?.shelf ?? 0)}</em>}</li>; })}</ul>
        {(tab === 'tecnico' || tab === 'devolucoes') && o.moves.find((m) => m.kind === 'saida') && <small>Com {o.moves.find((m) => m.kind === 'saida')!.person} desde {when(o.moves.find((m) => m.kind === 'saida')!.at)}</small>}
        <div className="os-actions">
          {tab === 'separar' && <><button className="btn primary" onClick={() => setOpen({ id: o.id, mode: 'separar' })}>Separar</button><button className="btn" onClick={() => setOpen({ id: o.id, mode: 'entregar' })}>Separar e entregar</button></>}
          {tab === 'separadas' && <><button className="btn primary" onClick={() => setOpen({ id: o.id, mode: 'entregar' })}>Entregar ao técnico</button><button className="btn" onClick={() => setOpen({ id: o.id, mode: 'separar' })}>Rever</button></>}
          {(tab === 'tecnico' || tab === 'devolucoes') && <button className="btn primary" onClick={() => setOpen({ id: o.id, mode: 'devolver' })}>Receber de volta</button>}
        </div>
      </li>)}</ul> : <p className="empty">{EMPTY[tab]}</p>}
    {open && current && <Conferir key={open.id + open.mode} order={current} mode={open.mode} products={data.products} onClose={() => setOpen(null)} onDone={done} />}
  </div>;
}

function Conferir({ order: o, mode, products, onClose, onDone }: { order: PickingOrder; mode: 'separar' | 'entregar' | 'devolver'; products: PickingProduct[]; onClose: () => void; onDone: (msg: string) => void }) {
  const cmd = useCommand(), byId = new Map(products.map((p) => [p.sku, p])), back = mode === 'devolver';
  const rows = o.parts.filter((p) => (back ? p.out : p.left) > 0), max = (p: (typeof rows)[number]) => (back ? p.out : p.left);
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((p) => [p.sku, qtyText(mode === 'separar' ? p.separated : mode === 'entregar' ? p.separated || p.left : o.status === 'cancelada' ? p.out : 0)])));
  const [who, setWho] = useState(back ? o.moves.find((m) => m.kind === 'saida')?.person ?? o.technician : o.technician), [leftover, setLeftover] = useState(true), [code, setCode] = useState(''), scan = useRef<HTMLInputElement>(null);
  const items = rows.map((p) => ({ sku: p.sku, qty: milli(qty[p.sku] ?? '0') })), over = rows.some((p) => milli(qty[p.sku] ?? '0') > max(p));
  const read = () => {
    const p = scanPart(o, products, code); setCode('');
    if (!p) return cmd.setError(`O código ${code} não é de uma peça pendente desta OS`);
    const row = rows.find((r) => r.sku === p.sku)!, next = milli(qty[p.sku] ?? '0') + 1000;
    if (next > row.left) return cmd.setError(`${p.name}: já está completo`);
    cmd.setError(''); setQty({ ...qty, [p.sku]: qtyText(next) }); scan.current?.focus();
  };
  const submit = async () => {
    const some = items.filter((i) => i.qty > 0);
    if (mode === 'separar') { if (await cmd.run('order.pick', { id: o.id, items })) onDone(`OS ${o.number}: separação salva.`); }
    else if (mode === 'entregar') { const r = await cmd.run<{ shortages: { name: string }[] }>('order.deliver', { id: o.id, to: who, items: some }); if (r) onDone(`OS ${o.number}: peças entregues a ${who}.` + (r.shortages.length ? ` O saldo ficou negativo em ${r.shortages.map((s) => s.name).join(', ')}. Confira o estoque.` : '')); }
    else if (await cmd.run('order.giveBack', { id: o.id, from: who, leftover, items: some })) onDone(`OS ${o.number}: peças de volta ao estoque.`);
  };
  const title = { separar: 'Separar', entregar: 'Entregar', devolver: 'Receber de volta' }[mode], action = { separar: 'Salvar separação', entregar: 'Confirmar saída', devolver: 'Confirmar devolução' }[mode];
  return <Modal title={`${title} · OS ${o.number}`} width={560} onClose={() => { if (!cmd.busy) onClose(); }} footer={<><button className="btn" onClick={onClose}>Voltar</button><button className="btn primary" disabled={cmd.busy || over || (mode !== 'separar' && (!who.trim() || !items.some((i) => i.qty > 0)))} onClick={() => void submit()}>{action}</button></>}>
    <div className="os-form">
      {mode === 'separar' && <form className="wide pick-scan" onSubmit={(e) => { e.preventDefault(); if (code.trim()) read(); }}><label>Leitor de código<input ref={scan} data-autofocus value={code} placeholder="Bipe ou digite o código da peça" onChange={(e) => setCode(e.target.value)} /></label></form>}
      {mode !== 'separar' && <label className="wide">{back ? 'Quem devolveu' : 'Quem está levando'}<input data-autofocus value={who} maxLength={80} onChange={(e) => setWho(e.target.value)} /></label>}
      <div className="os-items wide">{rows.map((p) => { const st = byId.get(p.sku), n = milli(qty[p.sku] ?? '0'); return <div key={p.sku} className="pick-row"><span><b>{st?.name ?? p.sku}</b><small>Código {st?.code} · Prateleira: {qtyText(st?.shelf ?? 0)}</small></span>
        <input inputMode="decimal" aria-label={`Quantidade de ${st?.name}`} aria-invalid={n > max(p)} value={qty[p.sku]} onChange={(e) => setQty({ ...qty, [p.sku]: e.target.value })} /><span>de {qtyText(max(p))}</span><button type="button" className="btn" onClick={() => setQty({ ...qty, [p.sku]: qtyText(max(p)) })}>Tudo</button></div>; })}</div>
      {back && o.status !== 'cancelada' && <label className="wide os-check"><input type="checkbox" checked={leftover} onChange={(e) => setLeftover(e.target.checked)} />Sobrou e não será usada: tirar da OS e do valor. Desmarque se o técnico vai buscar de novo.</label>}
    </div>
    {cmd.error && <p className="os-error" role="alert">{cmd.error}</p>}
  </Modal>;
}
