// Contratos mensais de manutenção: cobrança no financeiro e visita na agenda.
import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api, newCommandId } from '../../api/client.ts';
import { formatBRL, parseBRL } from '../../domain/money.ts';
import { Modal } from '../../components/Modal.tsx';
import { useCommand } from '../shared/useCommand.ts';
import { localDate } from '../shared/rules.ts';
import { validateContract, type Contract, type FieldInfo } from './ordens.ts';
import { dateBR, StepModal } from './partes.tsx';

/** Primeiro mês que ainda dá para cobrar: se o vencimento já passou, é o mês que vem. */
const firstDue = (day: number) => { const d = new Date(); if (d.getDate() > day) d.setMonth(d.getMonth() + 1, 1); return localDate(d.getTime()).slice(0, 7); };
const month = (m: string) => m.split('-').reverse().join('/');
export function Contratos() {
  const [data, setData] = useState<{ contracts: Contract[]; field: FieldInfo } | null>(null), [error, setError] = useState(''), [edit, setEdit] = useState<Contract | 'novo' | null>(null), [ending, setEnding] = useState<Contract | null>(null), cmd = useCommand();
  const load = useCallback(async () => { try { setData(await api.get('/api/contracts')); setError(''); } catch (e) { setError((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  if (!data) return <p className="muted" role="status">{error || 'Carregando…'}</p>;
  const status = async (c: Contract, s: Contract['status']) => { if (await cmd.run('contract.status', { id: c.id, status: s })) { setEnding(null); await load(); } }, active = data.contracts.filter((c) => c.status === 'ativo');
  return <div className="pick">
    <div className="os-bar"><p>{active.length ? <>{active.length} {active.length === 1 ? 'contrato ativo' : 'contratos ativos'}, <b>{formatBRL(active.reduce((n, c) => n + c.amount, 0))}</b> por mês</> : 'Nenhum contrato ativo.'}</p><button className="btn primary" onClick={() => setEdit('novo')}><Plus size={15} />Novo contrato</button></div>
    {(error || (cmd.error && !edit)) && <p className="os-error" role="alert">{error || cmd.error}</p>}
    <ul className="pick-list">{data.contracts.map((c) => <li key={c.id} className="pick-card"><div><strong>{c.customer}</strong><small>Contrato {c.number}{c.status !== 'ativo' && `, ${c.status}`}</small></div><p>{c.description}</p>
      <p>{formatBRL(c.amount)} todo dia {c.dueDay}. {c.status === 'ativo' && `Próxima cobrança a lançar: ${month(c.nextCharge)}.`}{c.nextVisit && c.status === 'ativo' && <><br />Próxima visita a marcar: {dateBR(c.nextVisit)}{c.technician && `, ${c.technician}`}.</>}</p>
      {c.status !== 'encerrado' && <div className="os-actions"><button className="btn" onClick={() => setEdit(c)}>Editar</button><button className="btn" disabled={cmd.busy} onClick={() => void status(c, c.status === 'ativo' ? 'pausado' : 'ativo')}>{c.status === 'ativo' ? 'Pausar' : 'Retomar'}</button><button className="btn danger" onClick={() => setEnding(c)}>Encerrar</button></div>}</li>)}</ul>
    <p className="muted">A cobrança entra em Contas a receber 30 dias antes do vencimento. A visita vira OS autorizada 14 dias antes, com a mão de obra coberta; peças são cobradas à parte.</p>
    {ending && <Modal title={`Encerrar contrato ${ending.number}?`} onClose={() => setEnding(null)} footer={<><button className="btn" data-autofocus onClick={() => setEnding(null)}>Voltar</button><button className="btn danger" disabled={cmd.busy} onClick={() => void status(ending, 'encerrado')}>Encerrar</button></>}><p>Não haverá novas cobranças nem visitas para {ending.customer}. O que já foi lançado continua em Contas e na agenda. Um contrato encerrado não volta.</p></Modal>}
    {edit && <Editar key={edit === 'novo' ? 'novo' : edit.id} old={edit === 'novo' ? null : edit} field={data.field} cmd={cmd} onBack={() => { cmd.setError(''); setEdit(null); }} onSaved={() => { setEdit(null); void load(); }} />}
  </div>;
}
function Editar({ old, field, cmd, onBack, onSaved }: { old: Contract | null; field: FieldInfo; cmd: ReturnType<typeof useCommand>; onBack: () => void; onSaved: () => void }) {
  const [id] = useState(() => old?.id ?? newCommandId()), today = localDate(Date.now());
  const [f, setF] = useState({ customer: old?.customer ?? '', phone: old?.phone ?? '', address: old?.address ?? '', description: old?.description ?? '', technician: old?.technician ?? '', fieldType: old?.fieldType ?? '', amount: old ? formatBRL(old.amount) : '', dueDay: String(old?.dueDay ?? 10), visitMonths: String(old?.visitMonths ?? 0), nextVisit: old?.nextVisit ?? '', firstMonth: old?.nextCharge ?? '' });
  const field_ = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const firstMonth = f.firstMonth || firstDue(Number(f.dueDay));
  const submit = () => { try { const c = validateContract({ ...f, id, firstMonth, amount: parseBRL(f.amount) ?? -1, dueDay: Number(f.dueDay), visitMonths: Number(f.visitMonths) }); void cmd.run('contract.save', { ...c }).then((r) => r && onSaved()); } catch (e) { cmd.setError((e as Error).message); } };
  return <StepModal title={old ? `Editar contrato ${old.number}` : 'Novo contrato'} orders={cmd} onBack={onBack} action="Salvar contrato" onSubmit={submit}>
    <label>Cliente<input data-autofocus maxLength={120} {...field_('customer')} /></label><label>Telefone<input inputMode="tel" maxLength={30} {...field_('phone')} /></label>
    <label className="wide">Endereço da visita<input maxLength={200} {...field_('address')} /></label><label className="wide">O que o contrato cobre<textarea rows={2} maxLength={1000} {...field_('description')} /></label>
    <label>Valor por mês<input inputMode="decimal" placeholder="R$ 0,00" {...field_('amount')} /></label><label>Dia do vencimento<input type="number" min={1} max={28} {...field_('dueDay')} /></label>
    {!old && <label>Primeiro mês cobrado<input type="month" min={today.slice(0, 7)} {...field_('firstMonth')} value={firstMonth} /></label>}
    <label>Visitas<select {...field_('visitMonths')}><option value="0">Sem visita marcada</option>{[1, 2, 3, 4, 6, 12].map((n) => <option key={n} value={n}>{n === 1 ? 'Todo mês' : `A cada ${n} meses`}</option>)}</select></label>
    {f.visitMonths !== '0' && <><label>{old ? 'Próxima visita' : 'Primeira visita'}<input type="date" min={today} {...field_('nextVisit')} /></label><label>Técnico<input list="ct-tecnicos" maxLength={80} {...field_('technician')} /><datalist id="ct-tecnicos">{field.technicians.map((t) => <option key={t} value={t} />)}</datalist></label>
      {field.types.length > 0 && <label>Tipo no celular do técnico<select {...field_('fieldType')}><option value="">Padrão</option>{field.types.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></label>}</>}
    {old && <p className="wide muted">Mudança de valor ou vencimento vale para as cobranças que ainda não foram lançadas.</p>}
  </StepModal>;
}
