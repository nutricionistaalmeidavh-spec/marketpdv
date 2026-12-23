// Agenda dos técnicos no PDV: a semana, por dia, com aviso de horário repetido.
import { useState } from 'react';
import { ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react';
import { conflictsOf, FIELD_LABEL, ORDER_LABEL, type FieldInfo, type ServiceOrder } from './ordens.ts';

const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), monday = (t: number) => { const d = new Date(t); return start(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7))); };
const plus = (t: number, n: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime(); };

export function Agenda({ list, field, onOpen }: { list: ServiceOrder[]; field: FieldInfo; onOpen: (id: string) => void }) {
  const [from, setFrom] = useState(() => monday(Date.now())), [who, setWho] = useState('');
  const open = list.filter((o) => o.kind === 'campo' && !['faturada', 'cancelada'].includes(o.status)), people = [...new Set([...field.technicians, ...open.map((o) => o.technician)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const mine = open.filter((o) => !who || o.technician === who), days = Array.from({ length: 7 }, (_, i) => plus(from, i)), today = start(new Date());
  const unscheduled = mine.filter((o) => !o.scheduledAt && o.status !== 'concluida'), late = mine.filter((o) => o.scheduledAt && o.scheduledAt < from && ['autorizada', 'execucao'].includes(o.status) && o.field?.status !== 'concluida');
  const card = (o: ServiceOrder, day = false) => { const clash = conflictsOf(open, o, field.types); return <button key={o.id} className={'ag-card ' + o.status} onClick={() => onOpen(o.id)}>
    <b>{o.scheduledAt ? new Date(o.scheduledAt).toLocaleString('pt-BR', day ? { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' }) : `OS ${o.number}`}</b><span>{o.customer}</span><small>{o.technician || 'Sem técnico'}</small><small>{o.field ? FIELD_LABEL[o.field.status] : ORDER_LABEL[o.status]}</small>
    {clash.length > 0 && <small className="bad"><TriangleAlert size={12} aria-hidden /> Mesmo horário da OS {clash.map((c) => c.number).join(', ')}</small>}</button>; };
  const label = `${new Date(days[0]).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })} a ${new Date(days[6]).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}`.replace(/\./g, '');
  return <div className="ag">
    <div className="ag-bar"><button className="icon-btn" aria-label="Semana anterior" onClick={() => setFrom(plus(from, -7))}><ChevronLeft size={18} /></button><strong>{label}</strong><button className="icon-btn" aria-label="Próxima semana" onClick={() => setFrom(plus(from, 7))}><ChevronRight size={18} /></button>
      {from !== monday(Date.now()) && <button className="btn" onClick={() => setFrom(monday(Date.now()))}>Esta semana</button>}
      <select aria-label="Técnico" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Todos os técnicos</option>{people.map((p) => <option key={p}>{p}</option>)}</select></div>
    <div className="ag-week">{days.map((d) => { const l = mine.filter((o) => o.scheduledAt && o.scheduledAt >= d && o.scheduledAt < plus(d, 1)).sort((a, b) => a.scheduledAt! - b.scheduledAt!); return <section key={d} className={d === today ? 'today' : ''}><h3>{new Date(d).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit' }).replace('.', '')}</h3>{l.length ? l.map((o) => card(o)) : <p className="muted">Livre</p>}</section>; })}</div>
    {late.length > 0 && <section><h3>Atrasadas</h3><div className="ag-row">{late.map((o) => card(o, true))}</div></section>}
    {unscheduled.length > 0 && <section><h3>Sem data ({unscheduled.length})</h3><div className="ag-row">{unscheduled.map((o) => card(o))}</div></section>}
  </div>;
}
