// O que veio do celular do técnico: relatório, fotos, dinheiro recebido e conferência.
import { useEffect, useState } from 'react';
import { api } from '../../api/client.ts';
import { formatBRL } from '../../domain/money.ts';
import type { Product } from '../../domain/types.ts';
import { METHOD_LABEL } from '../cash/shift.ts';
import { AUTH_CHOICES, AUTH_HOW, FIELD_LABEL, leftoverOf, lineValue, partStates, pendingReceipts, qtyText, type AuthHow, type OrderFile, type ServiceOrder } from './ordens.ts';
import type { Orders } from './useOrders.ts';
import { milli, nameOf, StepModal, when } from './partes.tsx';

function Photo({ file: f, online }: { file: OrderFile; online: boolean }) {
  const [src, setSrc] = useState(''), [error, setError] = useState(false), label = f.kind === 'assinatura' ? `Assinatura${f.caption ? ` de ${f.caption}` : ''}` : `Foto${f.moment ? `, ${f.moment}` : ''}`;
  useEffect(() => { if (!f.ready || !online) return; let on = true; api.get<{ src: string }>('/api/orders/photo?id=' + f.id).then((r) => on && setSrc(r.src)).catch(() => on && setError(true)); return () => { on = false; }; }, [f.id, f.ready, online]);
  return <figure className={'os-photo ' + f.kind}>{src ? <a href={src} download={`${label}.${src.includes('image/png') ? 'png' : 'jpg'}`} title="Salvar no computador"><img src={src} alt={label} /></a> : <span>{error ? 'Não abriu' : f.ready ? 'Abrindo' : 'Chegando do celular'}</span>}<figcaption>{label}</figcaption></figure>;
}

export function FieldSection({ order: o, orders, online, can }: { order: ServiceOrder; orders: Orders; online: boolean; can: (p: string) => boolean }) {
  const f = o.field, [refusing, setRefusing] = useState(''), [reason, setReason] = useState('');
  if (!f && !o.receipts.length) return null;
  return <>
    {o.receipts.length > 0 && <section className="os-block"><h3>Recebido na rua</h3><ul className="os-lines">{o.receipts.map((r) => <li key={r.id}><span><b>{formatBRL(r.amount)}</b><small>{METHOD_LABEL[r.method]}, {r.person}, {when(r.at)}</small></span>
      {r.accepted !== null ? <small>{r.accepted ? 'Conferido' : 'Recusado'}</small> : can('cash') ? <span className="os-inline"><button className="btn primary" disabled={orders.busy} onClick={() => void orders.run('order.receipt', { receipt: r.id, accept: true })}>Recebi o valor</button><button className="btn" disabled={orders.busy} onClick={() => setRefusing(r.id)}>Não confere</button></span> : <small>A conferir</small>}
      {refusing === r.id && <form className="os-refuse" onSubmit={(e) => { e.preventDefault(); void orders.run('order.receipt', { receipt: r.id, accept: false, reason }).then((x) => { if (x) { setRefusing(''); setReason(''); } }); }}><input aria-label="O que não confere" placeholder="O que não confere" autoFocus value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /><button className="btn danger" disabled={reason.trim().length < 3 || orders.busy}>Recusar</button></form>}</li>)}</ul>
      {pendingReceipts(o).length > 0 && <p className="muted">O valor entra no seu caixa quando você confirma.</p>}</section>}
    {f && <section className="os-block"><h3>Atendimento</h3><dl className="os-facts">
      <div><dt>Situação</dt><dd>{FIELD_LABEL[f.status]}</dd></div>{f.technician && <div><dt>Quem atendeu</dt><dd>{f.technician}</dd></div>}
      {f.checkIn && <div><dt>Chegou</dt><dd>{when(f.checkIn)}</dd></div>}{f.checkOut && <div><dt>Terminou</dt><dd>{when(f.checkOut)}</dd></div>}
      {f.note && <div className="wide"><dt>Observação do técnico</dt><dd>{f.note}</dd></div>}{f.answers.map((a) => <div key={a.label} className={a.value.length > 40 ? 'wide' : ''}><dt>{a.label}</dt><dd>{a.value}</dd></div>)}</dl>
      {f.checklist.length > 0 && <ul className="os-check-list">{f.checklist.map((c) => <li key={c.label}>{c.done ? '✓' : '–'} {c.label}{!c.done && <small> (não marcado)</small>}</li>)}</ul>}
      {o.files.length > 0 && <div className="os-photos">{o.files.map((x) => <Photo key={x.id} file={x} online={online} />)}</div>}</section>}
  </>;
}

export function Review({ order: o, orders, catalog, byId, onBack }: { order: ServiceOrder; orders: Orders; catalog: Product[]; byId: Map<string, Product>; onBack: () => void }) {
  const f = o.field!, states = partStates(o, (id) => !!byId.get(id) && !byId.get(id)!.service).filter((s) => s.out > 0);
  const [back, setBack] = useState<Record<string, string>>(() => Object.fromEntries(states.map((s) => [s.sku, qtyText(leftoverOf(s, f))])));
  const [picked, setPicked] = useState<Record<string, string>>(() => Object.fromEntries(f.extras.map((x) => [x.id, catalog.find((p) => !p.service && nameOf(p).toLowerCase() === x.name.toLowerCase())?.id ?? '']))), [skip, setSkip] = useState<Record<string, boolean>>({});
  const [by, setBy] = useState(o.customer), [how, setHow] = useState<AuthHow>('telefone'), [exception, setException] = useState(false);
  const leftovers = states.map((s) => ({ sku: s.sku, qty: milli(back[s.sku] ?? '0') || 0 })).filter((i) => i.qty > 0), extras = f.extras.filter((x) => !skip[x.id]);
  const free = o.coverage === 'garantia', price = (id: string) => (free ? 0 : o.items.find((i) => i.productId === id)?.price ?? byId.get(id)?.price ?? 0);
  // O desconto combinado continua valendo, como no servidor.
  const total = Math.max(0, o.items.reduce((n, i) => n + lineValue(i.price, i.qty - (leftovers.find((l) => l.sku === i.productId)?.qty ?? 0)), 0) + extras.reduce((n, x) => n + lineValue(price(picked[x.id]), x.qty), 0) - o.discount);
  const raised = !!o.auth && total > o.auth.total, over = states.some((s) => (milli(back[s.sku] ?? '0') || 0) > s.out), stocked = catalog.filter((p) => !p.service);
  return <StepModal title={`Conferir OS ${o.number}`} orders={orders} onBack={onBack} action={raised ? 'Autorizar e concluir' : 'Conferir e concluir'} disabled={over || extras.some((x) => !picked[x.id]) || (raised && !by.trim())}
    onSubmit={() => void orders.run('order.review', { id: o.id, leftovers, extras: extras.map((x) => ({ id: x.id, productId: picked[x.id], qty: x.qty })), authorization: raised ? { by, how, exception } : null }).then((r) => r && onBack())}>
    {states.length > 0 ? <div className="wide"><h3>Peças que voltaram</h3><p className="muted">O número vem do celular. Conte o que está na sua mão e corrija se precisar.</p><div className="os-items">{states.map((s) => <div key={s.sku} className="two"><span>{nameOf(byId.get(s.sku))}<small className="muted"> levou {qtyText(s.out)}</small></span><input inputMode="decimal" aria-label={`Voltou de ${byId.get(s.sku)?.name}`} aria-invalid={(milli(back[s.sku] ?? '0') || 0) > s.out} value={back[s.sku]} onChange={(e) => setBack({ ...back, [s.sku]: e.target.value })} /></div>)}</div></div> : <p className="wide">Nenhuma peça saiu para esta OS.</p>}
    {f.extras.length > 0 && <div className="wide"><h3>Peças usadas além da OS</h3>{f.extras.map((x) => <div key={x.id} className="os-extra"><label>{qtyText(x.qty)} × {x.name}<select disabled={skip[x.id]} value={picked[x.id]} onChange={(e) => setPicked({ ...picked, [x.id]: e.target.value })}><option value="">Escolha o produto do estoque</option>{stocked.map((p) => <option key={p.id} value={p.id}>{nameOf(p)}, {formatBRL(p.price)}</option>)}</select></label><label className="os-check"><input type="checkbox" checked={!!skip[x.id]} onChange={(e) => setSkip({ ...skip, [x.id]: e.target.checked })} />Não era do nosso estoque: não cobrar nem dar baixa</label></div>)}</div>}
    <div className="total wide"><span>Total da OS</span><strong>{formatBRL(total)}</strong></div>
    {raised && <div className="wide os-warn os-form"><p className="wide">O valor passou de {formatBRL(o.auth!.total)} para {formatBRL(total)}. Registre quem autorizou.</p><label>Quem autorizou<input value={by} maxLength={120} onChange={(e) => setBy(e.target.value)} /></label><HowField how={how} set={setHow} />
      {orders.rules.payment !== 'livre' && <label className="wide os-check"><input type="checkbox" checked={exception} onChange={(e) => setException(e.target.checked)} />Autorizar mesmo sem o pagamento que a loja exige (precisa do gerente)</label>}</div>}
    {pendingReceipts(o).length > 0 && <p className="wide muted">O dinheiro recebido na rua é conferido separadamente, na tela da OS.</p>}
  </StepModal>;
}
export const HowField = ({ how, set }: { how: AuthHow; set: (h: AuthHow) => void }) => <label>Como<select value={how} onChange={(e) => set(e.target.value as AuthHow)}>{AUTH_CHOICES.map((k) => <option key={k} value={k}>{AUTH_HOW[k]}</option>)}</select></label>;
