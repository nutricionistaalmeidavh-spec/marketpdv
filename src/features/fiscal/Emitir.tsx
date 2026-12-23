// Emitir a nota de uma venda: o que é produto e o que é serviço já vem separado.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client.ts';
import { formatBRL } from '../../domain/money.ts';
import { Modal } from '../../components/Modal.tsx';
import { useCommand } from '../shared/useCommand.ts';
import { isOpen, KIND_HELP, KIND_LABEL, type FiscalDoc, type FiscalKind, type SaleFiscal } from './fiscal.ts';
import { AddressFields, asDraft, emptyDraft, saveBase64, StatusTag, type Draft } from './comum.tsx';

export function DocActions({ d, onError }: { d: FiscalDoc; onError: (m: string) => void }) {
  const cmd = useCommand(), [done, setDone] = useState(''), ready = d.hasXml || d.offline;
  const get = async (what: 'pdf' | 'xml') => { try { onError(''); const r = await api.get<{ name: string; body: string }>(`/api/fiscal/${what}?id=${d.id}`); saveBase64(r.name, r.body); } catch (e) { onError((e as Error).message); } };
  useEffect(() => { if (cmd.error) onError(cmd.error); }, [cmd.error]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ready) return null;
  return <div className="os-actions">
    {d.kind === 'nfce' && d.status !== 'cancelada' && <button className="btn" disabled={cmd.busy} onClick={() => void cmd.run('fiscal.print', { id: d.id }).then((r) => r && setDone('Enviada à impressora'))}>Imprimir</button>}
    <button className="btn" onClick={() => void get('pdf')}>Salvar PDF</button>{d.hasXml && <button className="btn" onClick={() => void get('xml')}>Salvar XML</button>}{done && <small className="muted" role="status">{done}</small>}
  </div>;
}

export function Emitir({ saleId, onClose, onSetup }: { saleId: string; onClose: () => void; onSetup?: () => void }) {
  const [data, setData] = useState<SaleFiscal | null>(null), [error, setError] = useState(''), [kinds, setKinds] = useState<Record<string, FiscalKind | ''>>({}), [to, setTo] = useState<Draft>(emptyDraft()), cmd = useCommand();
  const load = useCallback(async (first = false) => {
    try {
      const d = await api.get<SaleFiscal>('/api/fiscal/sale?id=' + encodeURIComponent(saleId)); setData(d);
      if (first) { setKinds(Object.fromEntries(d.parts.map((p) => [p.part, d.kinds[p.kind] ? p.kind : '']))); setTo(asDraft(d.recipient, d.customer)); }
    } catch (e) { setError((e as Error).message); }
  }, [saleId]);
  useEffect(() => { void load(true); }, [load]);
  const live = data?.parts.some((p) => p.doc && isOpen(p.doc.status) && p.doc.status !== 'contingencia');
  useEffect(() => { if (!live) return; const t = setInterval(() => void load(), 1200); return () => clearInterval(t); }, [live, load]);
  if (!data) return <Modal title="Nota fiscal" onClose={onClose}><p className="muted" role="status">{error || 'Carregando…'}</p></Modal>;
  const again = (d: FiscalDoc | null) => !d || ['cancelada', 'inutilizada'].includes(d.status), open = data.parts.filter((p) => again(p.doc)), chosen = open.filter((p) => kinds[p.part]), full = chosen.some((p) => kinds[p.part] !== 'nfce');
  const set = (p: Partial<Draft>) => setTo((x) => ({ ...x, ...p }));
  const submit = async () => { setError(''); if (await cmd.run('fiscal.issue', { saleId, parts: chosen.map((p) => ({ part: p.part, kind: kinds[p.part] })), recipient: to })) await load(); };
  const can = data.ready && open.length > 0;
  return <Modal title="Nota fiscal" width={600} onClose={() => { if (!cmd.busy) onClose(); }} footer={<><button className="btn" disabled={cmd.busy} onClick={onClose}>{can ? 'Agora não' : 'Fechar'}</button>{can && <button className="btn primary" disabled={cmd.busy || !chosen.length} onClick={() => void submit()}>{chosen.length > 1 ? `Emitir ${chosen.length} notas` : 'Emitir nota'}</button>}</>}>
    {data.env === 'homologacao' && data.ready && <p className="hint">Modo de teste: a nota vai ao governo, mas não tem valor fiscal.</p>}
    {!data.ready && <div className="hint warn"><b>Falta para emitir:</b><ul>{data.blockers.map((b) => <li key={b}>{b}</li>)}</ul>{onSetup && <button className="btn" onClick={onSetup}>Abrir configuração</button>}</div>}
    <ul className="nf-parts">{data.parts.map((p) => <li key={p.part}>
      <div><b>{p.goods ? 'Produtos' : 'Serviços'}</b><small>{p.items} {p.items === 1 ? 'item' : 'itens'}, {formatBRL(p.total)}</small></div>
      {!again(p.doc) ? <div className="nf-doc"><span>{KIND_LABEL[p.doc!.kind]} {p.doc!.cityNumber || p.doc!.number}<StatusTag d={p.doc!} /></span></div>
        : <div className="nf-kind"><select aria-label={p.goods ? 'Nota dos produtos' : 'Nota dos serviços'} disabled={!data.ready} value={kinds[p.part] ?? ''} onChange={(e) => setKinds({ ...kinds, [p.part]: e.target.value as FiscalKind })}><option value="">Não emitir</option>{(p.goods ? ['nfce', 'nfe'] as const : ['nfse'] as const).filter((k) => data.kinds[k]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}: {KIND_HELP[k]}</option>)}</select></div>}
      {p.doc && !again(p.doc) && <>{p.doc.reason && <p className={p.doc.status === 'rejeitada' ? 'os-error' : 'muted'}>{p.doc.reason}</p>}{p.doc.status === 'rejeitada' && <p className="muted">A venda está gravada. Corrija e envie de novo em Gestão, Notas fiscais.</p>}<DocActions d={p.doc} onError={setError} /></>}
    </li>)}</ul>
    {data.missing.length > 0 && <p className="hint warn">Sem cadastro fiscal, não entram na nota: {data.missing.map((m) => m.name).join(', ')}.</p>}
    {can && chosen.length > 0 && <div className="os-form"><h3 className="wide">{full ? 'Quem recebe a nota' : 'CPF na nota'}</h3>
      <label>CPF ou CNPJ{!full && ' (opcional)'}<input inputMode="numeric" maxLength={18} autoComplete="off" value={to.doc} onChange={(e) => set({ doc: e.target.value })} /></label>
      {full && <><label>Nome ou razão social<input maxLength={150} value={to.name} onChange={(e) => set({ name: e.target.value })} /></label><AddressFields v={to} set={set} /><label>E-mail (opcional)<input type="email" maxLength={60} value={to.email} onChange={(e) => set({ email: e.target.value })} /></label>{chosen.some((p) => kinds[p.part] === 'nfe') && <label>Inscrição estadual, se tiver<input maxLength={14} value={to.ie} onChange={(e) => set({ ie: e.target.value })} /></label>}</>}
    </div>}
    {(error || cmd.error) && <p className="os-error" role="alert">{error || cmd.error}</p>}
  </Modal>;
}
