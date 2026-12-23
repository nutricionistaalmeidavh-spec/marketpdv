// Lucro de cada OS encerrada no período.
import { useEffect, useState } from 'react';
import { api } from '../../api/client.ts';
import { formatBRL } from '../../domain/money.ts';
import { addDays, localDate } from '../shared/rules.ts';
import { COVERAGE_LABEL } from './ordens.ts';
import { marginOf, type OrderProfit, type OrderProfitRow } from './lucro.ts';
import { dateBR } from './partes.tsx';

/** Conta aberta do lucro de uma OS, para quem pode ver relatórios. */
export function ProfitBox({ id, stamp }: { id: string; stamp: number }) {
  const [p, setP] = useState<OrderProfit | null>(null), [error, setError] = useState('');
  useEffect(() => { let on = true; api.get<OrderProfit>('/api/orders/profit?id=' + encodeURIComponent(id)).then((r) => { if (on) { setP(r); setError(''); } }, (e) => on && setError((e as Error).message)); return () => { on = false; }; }, [id, stamp]);
  if (error) return <p className="os-error">{error}</p>;
  if (!p) return null;
  const m = marginOf(p);
  return <details className="os-moves os-profit"><summary>{p.estimated ? 'Lucro estimado' : 'Lucro'}: <b className={p.profit < 0 ? 'neg' : ''}>{formatBRL(p.profit)}</b>{m !== null && ` (${m}%)`}</summary>
    <div className="os-sum"><span>Valor da OS</span><strong>{formatBRL(p.value)}</strong><span>Custo das peças</span><strong>{formatBRL(-p.parts)}</strong>{p.labor > 0 && <><span>Custo dos serviços</span><strong>{formatBRL(-p.labor)}</strong></>}<span>Comissões</span><strong>{formatBRL(-p.commission)}</strong></div>
    {p.missingCost && <p className="os-warn">Há peça sem custo cadastrado. O lucro real é menor.</p>}</details>;
}

export function ResultadoOs() {
  const today = localDate(Date.now()), [from, setFrom] = useState(today.slice(0, 8) + '01'), [to, setTo] = useState(today), [rows, setRows] = useState<OrderProfitRow[] | null>(null), [error, setError] = useState('');
  useEffect(() => { if (!from || !to || from > to) return; let on = true; api.get<{ rows: OrderProfitRow[] }>(`/api/orders/profit?de=${from}&ate=${to}`).then((r) => { if (on) { setRows(r.rows); setError(''); } }, (e) => on && setError((e as Error).message)); return () => { on = false; }; }, [from, to]);
  const sum = (k: 'value' | 'parts' | 'labor' | 'commission' | 'profit') => (rows ?? []).reduce((n, r) => n + r[k], 0), total = { value: sum('value'), profit: sum('profit') }, m = marginOf(total), covered = (rows ?? []).filter((r) => r.coverage && !r.value);
  const month = (n: number) => { const first = addDays(today.slice(0, 8) + '01', -1).slice(0, 8) + '01'; if (n) { setFrom(first); setTo(addDays(today.slice(0, 8) + '01', -1)); } else { setFrom(today.slice(0, 8) + '01'); setTo(today); } };
  return <div className="pick">
    <div className="os-form os-period"><label>De<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label><label>Até<input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label><div className="wide os-actions"><button className="btn" onClick={() => month(0)}>Este mês</button><button className="btn" onClick={() => month(1)}>Mês passado</button></div></div>
    {error && <p className="os-error" role="alert">{error}</p>}
    {rows && (!rows.length ? <p className="muted">Nenhuma OS encerrada nesse período. A OS entra aqui quando é cobrada.</p> : <>
      <div className="os-totals"><div><span>Lucro das OS</span><strong className={total.profit < 0 ? 'neg' : ''}>{formatBRL(total.profit)}</strong><small>{m !== null ? `${m}% do valor` : ''}</small></div><div><span>Cobrado</span><strong>{formatBRL(total.value)}</strong><small>{rows.length} {rows.length === 1 ? 'OS' : 'OS encerradas'}</small></div><div><span>Peças e serviços</span><strong>{formatBRL(sum('parts') + sum('labor'))}</strong><small>custo</small></div><div><span>Comissões</span><strong>{formatBRL(sum('commission'))}</strong><small>técnico e vendedor</small></div></div>
      {covered.length > 0 && <p className="muted">{covered.length} sem cobrança (garantia ou contrato), com {formatBRL(covered.reduce((n, r) => n + r.parts, 0))} em peças.</p>}
      {rows.some((r) => r.missingCost) && <p className="os-warn">OS com * tem peça sem custo cadastrado: o lucro real é menor.</p>}
      <div className="op-table"><table><thead><tr><th>OS</th><th>Data</th><th>Técnico</th><th className="num">Valor</th><th className="num">Custo</th><th className="num">Comissão</th><th className="num">Lucro</th></tr></thead><tbody>
        {rows.map((r) => <tr key={r.id}><td><b>{r.number}</b> {r.customer}{r.coverage && <span className="os-tag">{COVERAGE_LABEL[r.coverage]}</span>}</td><td>{dateBR(r.date)}</td><td>{r.technician || 'Sem técnico'}</td><td className="num">{formatBRL(r.value)}</td><td className="num">{formatBRL(r.parts + r.labor)}</td><td className="num">{formatBRL(r.commission)}</td><td className={'num' + (r.profit < 0 ? ' neg' : '')}><b>{formatBRL(r.profit)}</b>{r.missingCost && '*'}</td></tr>)}
      </tbody></table></div>
      <p className="muted">Taxa de cartão, impostos e despesas fixas não entram aqui. Eles aparecem na DRE.</p></>)}
  </div>;
}
