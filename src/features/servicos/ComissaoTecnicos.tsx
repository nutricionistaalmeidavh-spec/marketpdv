// Comissão do técnico: percentual sobre mão de obra e sobre peças, lançada quando a OS é cobrada.
import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '../../api/client.ts';
import { useSession } from '../../auth/AuthGate.tsx';
import { formatBRL } from '../../domain/money.ts';
import { localDate } from '../shared/rules.ts';
import { useCommand } from '../shared/useCommand.ts';
import type { Technician, TechnicianPay } from './lucro.ts';
import { dateBR, StepModal } from './partes.tsx';

const pct = (bps: number) => (bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const toBps = (s: string) => { const n = Number(s.replace(',', '.').trim() || 'x'); return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) : null; };
export function ComissaoTecnicos() {
  const canEdit = !!useSession().user?.effectivePermissions.includes('finance'), today = localDate(Date.now());
  const [from, setFrom] = useState(today.slice(0, 8) + '01'), [to, setTo] = useState(today), [pay, setPay] = useState<TechnicianPay[] | null>(null), [data, setData] = useState<{ technicians: Technician[]; names: string[] } | null>(null), [error, setError] = useState(''), [edit, setEdit] = useState<Technician | 'novo' | null>(null), cmd = useCommand();
  const load = useCallback(async () => { try { setData(await api.get('/api/tecnicos')); if (from && to && from <= to) setPay((await api.get<{ pay: TechnicianPay[] }>(`/api/comissoes/tecnicos?de=${from}&ate=${to}`)).pay); setError(''); } catch (e) { setError((e as Error).message); } }, [from, to]);
  useEffect(() => { void load(); }, [load]);
  return <section className="pick g-section com-tec"><div className="os-bar"><h2>Técnicos</h2>{canEdit && <button className="btn primary" onClick={() => { cmd.setError(''); setEdit('novo'); }}><Plus size={15} />Técnico com comissão</button>}</div>
    {error && <p className="os-error" role="alert">{error}</p>}
    <div className="os-form os-period"><label>De<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label><label>Até<input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label></div>
    {pay && (!pay.length ? <p className="muted">Nenhuma comissão no período. Ela entra quando a OS é cobrada, para o técnico escrito na OS.</p> : pay.map((t) => <details key={t.id} className="os-moves"><summary>{t.name}: <b>{formatBRL(t.amount)}</b> <small>({formatBRL(t.service)} em serviços, {formatBRL(t.parts)} em peças)</small></summary><ul>{t.entries.map((e, n) => <li key={n}>{dateBR(e.date)}: OS {e.number}, {e.customer}, {e.reversal ? 'estorno de ' : ''}{formatBRL(Math.abs(e.amount))}</li>)}</ul></details>))}
    {!!data?.technicians.length && <div className="op-table"><table><thead><tr><th>Técnico</th><th>Sobre serviços</th><th>Sobre peças</th><th>Situação</th><th /></tr></thead><tbody>{data.technicians.map((t) => <tr key={t.id}><td>{t.name}</td><td>{pct(t.serviceBps)}%</td><td>{pct(t.partsBps)}%</td><td>{t.active ? 'Ativo' : 'Inativo'}</td><td>{canEdit && <button className="btn" onClick={() => { cmd.setError(''); setEdit(t); }}>Editar</button>}</td></tr>)}</tbody></table></div>}
    <p className="muted">A base é o valor cobrado, já com desconto. Devolução e cancelamento estornam. Ao pagar, lance em Contas: a comissão não entra na DRE sozinha.</p>
    {edit && <Editar key={edit === 'novo' ? 'novo' : edit.id} old={edit === 'novo' ? null : edit} names={data?.names ?? []} cmd={cmd} onBack={() => setEdit(null)} onSaved={() => { setEdit(null); void load(); }} />}
  </section>;
}
function Editar({ old, names, cmd, onBack, onSaved }: { old: Technician | null; names: string[]; cmd: ReturnType<typeof useCommand>; onBack: () => void; onSaved: () => void }) {
  const [name, setName] = useState(old?.name ?? ''), [service, setService] = useState(old ? pct(old.serviceBps) : ''), [parts, setParts] = useState(old ? pct(old.partsBps) : '0'), [active, setActive] = useState(old?.active ?? true), s = toBps(service), p = toBps(parts);
  return <StepModal title={old ? `Comissão de ${old.name}` : 'Técnico com comissão'} orders={cmd} onBack={onBack} action="Salvar" disabled={!name.trim() || s === null || p === null} onSubmit={() => void cmd.run('technician.save', { id: old?.id ?? null, name, serviceBps: s, partsBps: p, active }).then((r) => r && onSaved())}>
    <label className="wide">Nome, igual ao que você escreve na OS<input data-autofocus list="cm-tecnicos" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /><datalist id="cm-tecnicos">{names.map((n) => <option key={n} value={n} />)}</datalist></label>
    <label>Sobre serviços (%)<input inputMode="decimal" value={service} onChange={(e) => setService(e.target.value)} /></label><label>Sobre peças (%)<input inputMode="decimal" value={parts} onChange={(e) => setParts(e.target.value)} /></label>
    {old && <label className="wide os-check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Recebe comissão nas próximas OS</label>}
    <p className="wide muted">Vale para as OS cobradas daqui para frente.</p>
  </StepModal>;
}
