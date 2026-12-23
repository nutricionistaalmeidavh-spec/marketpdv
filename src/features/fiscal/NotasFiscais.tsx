// Gestão das notas: lista, detalhe, cadastro de imposto e configuração.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client.ts';
import { useSession } from '../../auth/AuthGate.tsx';
import { formatBRL } from '../../domain/money.ts';
import { Modal } from '../../components/Modal.tsx';
import { onRealtime } from '../rede/changes.ts';
import { useCommand } from '../shared/useCommand.ts';
import { StepModal, when } from '../servicos/partes.tsx';
import { isOpen, KIND_LABEL, type FiscalDoc, type Recipient } from './fiscal.ts';
import { AddressFields, asDraft, saveBase64, StatusTag, type Draft, type FiscalData } from './comum.tsx';
import { DocActions } from './Emitir.tsx';
import { Impostos } from './Impostos.tsx';
import { ConfigFiscal } from './ConfigFiscal.tsx';

export function NotasFiscais() {
  const perms = new Set(useSession().user?.effectivePermissions ?? []), [tab, setTab] = useState<'notas' | 'impostos' | 'config'>(location.hash.endsWith('/config') ? 'config' : 'notas'), [data, setData] = useState<FiscalData | null>(null), [error, setError] = useState('');
  const load = useCallback(async () => { try { setData(await api.get('/api/fiscal')); setError(''); } catch (e) { setError((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  if (!data) return <p className="muted" role="status">{error || 'Carregando…'}</p>;
  const tabs = ([['notas', 'Notas', true], ['impostos', 'Impostos dos produtos', perms.has('catalog')], ['config', 'Configuração', perms.has('settings')]] as const).filter(([, , ok]) => ok);
  return <div className="pick">
    <div className="segmented">{tabs.map(([k, n]) => <button key={k} className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}>{n}</button>)}</div>
    {data.settings.env === 'homologacao' && <p className="hint">Modo de teste. As notas não têm valor fiscal até a contabilidade conferir e você ligar a emissão real em Configuração.</p>}
    {data.blockers.length > 0 && <div className="hint warn"><b>Falta para emitir:</b><ul>{data.blockers.map((b) => <li key={b}>{b}</li>)}</ul></div>}
    {error && <p className="os-error" role="alert">{error}</p>}
    {tab === 'notas' ? <Lista canCancel={perms.has('cancel')} canExport={perms.has('finance')} /> : tab === 'impostos' ? <Impostos data={data} canEdit={perms.has('settings')} reload={load} /> : <ConfigFiscal data={data} reload={load} />}
  </div>;
}

function Lista({ canCancel, canExport }: { canCancel: boolean; canExport: boolean }) {
  const [docs, setDocs] = useState<FiscalDoc[] | null>(null), [q, setQ] = useState(''), [status, setStatus] = useState(''), [open, setOpen] = useState<string | null>(null), [error, setError] = useState(''), [month, setMonth] = useState(() => new Date().toLocaleDateString('sv').slice(0, 7)), [more, setMore] = useState(false);
  const path = `/api/fiscal/docs?q=${encodeURIComponent(q)}&status=${status}`;
  const load = useCallback(async () => { try { const r = await api.get<{ docs: FiscalDoc[] }>(path); setDocs(r.docs); setMore(r.docs.length === 50); setError(''); } catch (e) { setError((e as Error).message); } }, [path]);
  useEffect(() => { const t = setTimeout(() => void load(), q ? 250 : 0); return () => clearTimeout(t); }, [load, q]);
  useEffect(() => onRealtime(() => void load()), [load]);
  const busy = docs?.some((d) => isOpen(d.status)); useEffect(() => { if (!busy) return; const t = setInterval(() => void load(), 3000); return () => clearInterval(t); }, [busy, load]);
  const older = async () => { const last = docs!.at(-1)!; const r = await api.get<{ docs: FiscalDoc[] }>(`${path}&before=${last.createdAt}`); setDocs([...docs!, ...r.docs]); setMore(r.docs.length === 50); };
  const zip = async () => { try { setError(''); const r = await api.get<{ name: string; body: string }>('/api/fiscal/month?month=' + month); saveBase64(r.name, r.body); } catch (e) { setError((e as Error).message); } };
  return <>
    <div className="nf-bar"><input aria-label="Buscar nota" placeholder="Buscar cliente, número da nota ou da venda" value={q} onChange={(e) => setQ(e.target.value)} /><select aria-label="Situação" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todas</option><option value="pendentes">Precisam de atenção</option><option value="autorizada">Autorizadas</option><option value="cancelada">Canceladas</option></select>
      {canExport && <span className="nf-month"><input type="month" aria-label="Mês dos XML" value={month} onChange={(e) => setMonth(e.target.value)} /><button className="btn" onClick={() => void zip()}>Baixar XML do mês</button></span>}</div>
    {error && <p className="os-error" role="alert">{error}</p>}
    {!docs ? <p className="muted">Carregando…</p> : !docs.length ? <p className="muted">{q || status ? 'Nenhuma nota encontrada.' : 'Nenhuma nota ainda. Ao finalizar uma venda, o caixa oferece a nota.'}</p>
      : <ul className="os-list">{docs.map((d) => <li key={d.id}><button className="os-card" onClick={() => setOpen(d.id)}><span><b>{KIND_LABEL[d.kind]} {d.cityNumber || d.number}</b><StatusTag d={d} />{d.env === 'homologacao' && <span className="os-tag">Teste</span>}<small>{d.customer || 'Consumidor'} · Venda {d.saleNumber}{d.orderNumber && `, OS ${d.orderNumber}`} · {when(d.createdAt)}</small>{d.reason && <small className={d.status === 'rejeitada' ? 'bad' : ''}>{d.reason}</small>}</span><strong className="os-side">{formatBRL(d.total)}</strong></button></li>)}</ul>}
    {more && <button className="btn" onClick={() => void older()}>Mostrar mais</button>}
    {open && <Detalhe id={open} canCancel={canCancel} onClose={() => { setOpen(null); void load(); }} />}
  </>;
}

function Detalhe({ id, canCancel, onClose }: { id: string; canCancel: boolean; onClose: () => void }) {
  const [v, setV] = useState<{ doc: FiscalDoc; events: { at: number; what: string; detail: string }[]; recipient: Recipient | null } | null>(null), [error, setError] = useState(''), [step, setStep] = useState<'' | 'cancelar' | 'inutilizar' | 'corrigir'>(''), [reason, setReason] = useState(''), [to, setTo] = useState<Draft>(asDraft(null, '')), cmd = useCommand();
  const load = useCallback(async () => { try { setV(await api.get('/api/fiscal/doc?id=' + id)); } catch (e) { setError((e as Error).message); } }, [id]);
  useEffect(() => { void load(); }, [load]);
  const d = v?.doc, live = !!d && isOpen(d.status); useEffect(() => { if (!live) return; const t = setInterval(() => void load(), 1500); return () => clearInterval(t); }, [live, load]);
  if (!d || !v) return <Modal title="Nota fiscal" onClose={onClose}><p>{error || 'Carregando…'}</p></Modal>;
  const go = async (action: string, data: Record<string, unknown>) => { if (await cmd.run(action, data)) { setStep(''); await load(); } }, name = `${KIND_LABEL[d.kind]} ${d.cityNumber || d.number}`;
  if (step === 'cancelar' || step === 'inutilizar') return <StepModal title={step === 'cancelar' ? `Cancelar ${name}?` : `Desistir do número ${d.number}?`} orders={cmd} danger onBack={() => { cmd.setError(''); setStep(''); }} action={step === 'cancelar' ? 'Cancelar nota' : 'Inutilizar número'} onSubmit={() => void go(step === 'cancelar' ? 'fiscal.cancel' : 'fiscal.void', { id: d.id, reason })}>
    <p className="wide">{step === 'cancelar' ? 'O governo tem prazo para aceitar o cancelamento, em geral 30 minutos na NFC-e e 24 horas na NF-e. A venda continua registrada: cancele a venda depois, se for o caso.' : 'O número não poderá mais ser usado e a venda fica livre para outra nota.'}</p>
    <label className="wide">Motivo<textarea rows={2} maxLength={255} data-autofocus value={reason} onChange={(e) => setReason(e.target.value)} /></label></StepModal>;
  if (step === 'corrigir') return <StepModal title={`Corrigir ${name}`} orders={cmd} onBack={() => { cmd.setError(''); setStep(''); }} action="Enviar de novo" onSubmit={() => void go('fiscal.retry', { id: d.id, recipient: to })}>
    <p className="wide os-error">{d.reason}</p><p className="wide muted">Se o problema é do produto ou da empresa, ajuste antes em Impostos dos produtos ou Configuração. A nota sai com os dados atuais e o mesmo número.</p>
    <label>CPF ou CNPJ<input value={to.doc} onChange={(e) => setTo({ ...to, doc: e.target.value })} /></label>{d.kind !== 'nfce' && <><label>Nome<input value={to.name} onChange={(e) => setTo({ ...to, name: e.target.value })} /></label><AddressFields v={to} set={(p) => setTo((x) => ({ ...x, ...p }))} /></>}</StepModal>;
  return <Modal title={name} width={580} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Fechar</button>{d.status === 'rejeitada' && <button className="btn primary" onClick={() => { setTo(asDraft(v.recipient, d.customer)); setStep('corrigir'); }}>Corrigir e enviar</button>}</>}>
    <div className="os-head"><StatusTag d={d} />{d.env === 'homologacao' && <span className="os-tag">Teste</span>}{d.offline && <span className="os-tag">Feita sem internet</span>}</div>
    {d.reason && <p className={d.status === 'rejeitada' ? 'os-error' : 'muted'}>{d.reason}</p>}
    <dl className="os-facts"><div><dt>Cliente</dt><dd>{d.customer || 'Consumidor'}</dd></div><div><dt>Valor</dt><dd>{formatBRL(d.total)}</dd></div><div><dt>Venda</dt><dd>{d.saleNumber}{d.orderNumber && `, OS ${d.orderNumber}`}</dd></div><div><dt>Série e número</dt><dd>{d.series} / {d.number}</dd></div>{d.key && <div className="wide"><dt>Chave</dt><dd>{d.key}</dd></div>}{d.protocol && <div className="wide"><dt>Protocolo</dt><dd>{d.protocol}</dd></div>}</dl>
    <DocActions d={d} onError={setError} />{(error || cmd.error) && <p className="os-error" role="alert">{error || cmd.error}</p>}
    <details className="os-log"><summary>Histórico</summary><ul>{v.events.map((e, n) => <li key={n}>{when(e.at)}: {e.what}{e.detail && `. ${e.detail}`}</li>)}</ul></details>
    {canCancel && <div className="os-actions">{d.status === 'autorizada' && <button className="btn danger" onClick={() => { setReason(''); setStep('cancelar'); }}>Cancelar nota</button>}{d.status === 'rejeitada' && !d.offline && <button className="btn" onClick={() => { setReason(''); setStep('inutilizar'); }}>Desistir deste número</button>}</div>}
  </Modal>;
}
