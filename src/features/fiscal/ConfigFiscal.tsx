// Empresa, certificado, tipos de nota e a virada do teste para a emissão real.
import { useState } from 'react';
import { useCommand } from '../shared/useCommand.ts';
import { StepModal } from '../servicos/partes.tsx';
import { CRT_LABEL, KIND_HELP, KIND_LABEL, KINDS, OFFLINE_UFS, type FiscalKind, type Issuer } from './fiscal.ts';
import { AddressFields, emptyDraft, type FiscalData } from './comum.tsx';

export function ConfigFiscal({ data, reload }: { data: FiscalData; reload: () => Promise<void> }) {
  const s = data.settings, i = s.issuer, cmd = useCommand(), [ok, setOk] = useState('');
  const [e, setE] = useState({ cnpj: i?.cnpj ?? '', name: i?.name ?? '', tradeName: i?.tradeName ?? '', ie: i?.ie ?? '', im: i?.im ?? '', phone: i?.phone ?? '', crt: i?.crt ?? '' as Issuer['crt'] | '' }), [a, setA] = useState(() => emptyDraft('', i as never));
  const [kinds, setKinds] = useState(s.kinds), [series, setSeries] = useState<Record<FiscalKind, string>>({ nfce: String(s.series.nfce), nfe: String(s.series.nfe), nfse: String(s.series.nfse) }), [next, setNext] = useState<Record<FiscalKind, string>>({ nfce: String(data.next.nfce), nfe: String(data.next.nfe), nfse: String(data.next.nfse) }), [offline, setOffline] = useState(s.offline), [ask, setAsk] = useState(s.ask), [cscId, setCscId] = useState(s.cscId), [csc, setCsc] = useState('');
  const f = (k: keyof typeof e) => ({ value: e[k], onChange: (x: { target: { value: string } }) => setE({ ...e, [k]: x.target.value }) });
  const save = async () => {
    setOk('');
    // Só manda o próximo número quando a pessoa mexeu: não atropela nota emitida enquanto a tela estava aberta.
    const changed = Object.fromEntries(KINDS.filter((k) => next[k] !== String(data.next[k])).map((k) => [k, Number(next[k])]));
    if (await cmd.run('fiscal.settings', { issuer: { ...a, ...e }, kinds, series: Object.fromEntries(KINDS.map((k) => [k, Number(series[k])])), next: changed, offline, ask, cscId, ...(csc || !cscId ? { csc } : {}) })) { setCsc(''); setOk('Configuração salva'); await reload(); }
  };
  return <>
    <Certificado data={data} reload={reload} />
    <section className="nf-block"><h2>Empresa</h2><div className="os-form">
      <label>CNPJ<input inputMode="numeric" maxLength={18} {...f('cnpj')} /></label><label>Regime<select {...f('crt')}><option value="">Escolha</option>{Object.entries(CRT_LABEL).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
      <label className="wide">Razão social<input maxLength={60} {...f('name')} /></label><label>Nome fantasia<input maxLength={60} {...f('tradeName')} /></label><label>Telefone<input inputMode="tel" maxLength={20} {...f('phone')} /></label>
      <label>Inscrição estadual<input maxLength={20} {...f('ie')} /></label><label>Inscrição municipal, se a prefeitura exigir<input maxLength={15} {...f('im')} /></label>
      <AddressFields v={a} set={(p) => setA((x) => ({ ...x, ...p }))} /></div></section>
    <section className="nf-block"><h2>Notas</h2>
      <div className="nf-kinds">{KINDS.map((k) => <div key={k} className="nf-kindrow"><label className="nf-check"><input type="checkbox" checked={kinds[k]} onChange={(x) => setKinds({ ...kinds, [k]: x.target.checked })} /><span><b>{KIND_LABEL[k]}</b><small>{KIND_HELP[k]}</small></span></label><label>Série<input type="number" min={1} max={999} disabled={!kinds[k]} value={series[k]} onChange={(x) => setSeries({ ...series, [k]: x.target.value })} /></label><label>Próximo número<input type="number" min={1} disabled={!kinds[k]} value={next[k]} onChange={(x) => setNext({ ...next, [k]: x.target.value })} /></label></div>)}</div>
      <label className="nf-check"><input type="checkbox" checked={ask} onChange={(x) => setAsk(x.target.checked)} />Oferecer a nota ao finalizar cada venda</label>
      <label className="nf-check"><input type="checkbox" checked={offline} disabled={!!a.uf && !OFFLINE_UFS.includes(a.uf.toUpperCase())} onChange={(x) => setOffline(x.target.checked)} /><span>Emitir NFC-e mesmo sem internet<small>A nota sai na hora e vai ao governo quando a internet voltar. Confirme com a contabilidade antes de ligar.</small></span></label>
      <details><summary>Código CSC (só se a SEFAZ exigir)</summary><div className="os-form"><label>Número do CSC<input inputMode="numeric" maxLength={6} value={cscId} onChange={(x) => setCscId(x.target.value)} /></label><label>Código<input autoComplete="off" maxLength={60} placeholder={data.hasCsc ? 'Já guardado' : ''} value={csc} onChange={(x) => setCsc(x.target.value)} /></label></div></details>
      {cmd.error && <p className="os-error" role="alert">{cmd.error}</p>}{ok && <p className="pick-notice" role="status">{ok}</p>}
      <button className="btn primary" disabled={cmd.busy} onClick={() => void save()}>Salvar configuração</button></section>
    {i && <Producao data={data} reload={reload} />}
  </>;
}

function Certificado({ data, reload }: { data: FiscalData; reload: () => Promise<void> }) {
  const [file, setFile] = useState<{ name: string; body: string } | null>(null), [password, setPassword] = useState(''), [open, setOpen] = useState(!data.cert), cmd = useCommand(), days = data.cert ? Math.ceil((Date.parse(data.cert.until) - Date.now()) / 864e5) : 0;
  const pick = (f?: File) => { if (!f) return setFile(null); const r = new FileReader(); r.onload = () => setFile({ name: f.name, body: String(r.result).split(',')[1] ?? '' }); r.readAsDataURL(f); };
  const send = async () => { if (await cmd.run('fiscal.certificate', { file: file!.body, password })) { setPassword(''); setFile(null); setOpen(false); await reload(); } };
  return <section className="nf-block"><h2>Certificado digital</h2>
    {data.cert && <p>{data.cert.name}, vence em {new Date(data.cert.until).toLocaleDateString('pt-BR')}.{days <= 30 && <b className="bad"> {days > 0 ? `Faltam ${days} dias` : 'Vencido'}</b>}</p>}
    {!open ? <button className="btn" onClick={() => setOpen(true)}>Trocar certificado</button> : <><p className="muted">Certificado A1 da empresa, arquivo .pfx ou .p12. Ele fica só neste computador e não entra no backup.</p>
      <div className="os-form"><label>Arquivo<input type="file" accept=".pfx,.p12" onChange={(e) => pick(e.target.files?.[0])} /></label><label>Senha do certificado<input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} /></label></div>
      {cmd.error && <p className="os-error" role="alert">{cmd.error}</p>}<button className="btn primary" disabled={!file || cmd.busy} onClick={() => void send()}>Enviar certificado</button></>}</section>;
}

function Producao({ data, reload }: { data: FiscalData; reload: () => Promise<void> }) {
  const real = data.settings.env === 'producao', [open, setOpen] = useState(false), [by, setBy] = useState(''), cmd = useCommand();
  const go = async (d: Record<string, unknown>) => { if (await cmd.run('fiscal.production', d)) { setOpen(false); await reload(); } };
  return <section className="nf-block"><h2>{real ? 'Emissão real ligada' : 'Emissão real desligada'}</h2>
    <p className="muted">{real ? 'As notas têm valor fiscal.' : 'Emita uma nota de teste de cada tipo, mostre à contabilidade e só então ligue.'}</p>
    <button className={real ? 'btn' : 'btn primary'} onClick={() => setOpen(true)}>{real ? 'Voltar ao modo de teste' : 'Ligar emissão real'}</button>
    {open && <StepModal title={real ? 'Voltar ao modo de teste?' : 'Ligar emissão real?'} orders={cmd} danger={real} onBack={() => { cmd.setError(''); setOpen(false); }} action={real ? 'Voltar ao teste' : 'Ligar'} onSubmit={() => void go(real ? { on: false } : { reviewedBy: by })}>
      {real ? <p className="wide">As próximas vendas deixam de gerar nota com valor fiscal.</p> : <><p className="wide">A partir daqui cada nota vale como documento fiscal e gera imposto. A numeração real começa do próximo número configurado.</p><label className="wide">Quem conferiu as notas de teste na contabilidade<input data-autofocus maxLength={80} value={by} onChange={(e) => setBy(e.target.value)} /></label></>}
    </StepModal>}</section>;
}
