// Perfis de imposto (conferidos pela contabilidade) e qual perfil cada produto usa.
import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { newCommandId } from '../../api/client.ts';
import { useCommand } from '../shared/useCommand.ts';
import { StepModal } from '../servicos/partes.tsx';
import { useProducts } from './useProducts.ts';
import { CST_PIS, icmsOptions, parseRate, showRate, usesCsosn, type TaxProfile } from './fiscal.ts';
import type { FiscalData } from './comum.tsx';

const ORIGIN: Record<string, string> = { 0: 'Nacional', 1: 'Importado pela loja', 2: 'Importado, comprado no Brasil', 3: 'Nacional, mais de 40% importado', 4: 'Nacional, processo básico', 5: 'Nacional, até 40% importado', 6: 'Importado pela loja, sem similar', 7: 'Importado comprado aqui, sem similar', 8: 'Nacional, mais de 70% importado' };
export function Impostos({ data, canEdit, reload }: { data: FiscalData; canEdit: boolean; reload: () => Promise<void> }) {
  const [edit, setEdit] = useState<TaxProfile | 'produto' | 'servico' | null>(null), ready = !!data.settings.issuer;
  if (!ready && canEdit) return <p className="hint">Preencha primeiro os dados da empresa em Configuração. O regime dela define os códigos daqui.</p>;
  return <>
    <section className="nf-block"><div className="os-bar"><div><h2>Perfis de imposto</h2><p className="muted">Um perfil serve para muitos produtos. Peça os códigos à contabilidade.</p></div>{canEdit && <div className="os-actions"><button className="btn" onClick={() => setEdit('produto')}><Plus size={15} />Perfil de produto</button><button className="btn" onClick={() => setEdit('servico')}><Plus size={15} />Perfil de serviço</button></div>}</div>
      <ul className="pick-list">{data.profiles.map((p) => <li key={p.id} className="pick-card"><div><strong>{p.name}</strong><small>{p.kind === 'servico' ? `Serviço ${p.service.replace(/(\d\d)(\d\d)(\d\d)/, '$1.$2.$3')}` : `CFOP ${p.cfop}, ${p.icms.length === 3 ? 'CSOSN' : 'CST'} ${p.icms}`}</small></div><p>{data.taxes.filter((t) => t.profileId === p.id).length} {p.kind === 'servico' ? 'serviços' : 'produtos'}. Conferido por {p.reviewedBy} em {p.reviewedAt.split('-').reverse().join('/')}.</p>{canEdit && <div className="os-actions"><button className="btn" onClick={() => setEdit(p)}>Editar</button></div>}</li>)}</ul></section>
    {data.profiles.length > 0 && <Produtos data={data} reload={reload} />}
    {edit && <Perfil old={typeof edit === 'string' ? null : edit} kind={typeof edit === 'string' ? edit : edit.kind} data={data} onBack={() => setEdit(null)} onSaved={async () => { await reload(); setEdit(null); }} />}
  </>;
}

function Produtos({ data, reload }: { data: FiscalData; reload: () => Promise<void> }) {
  const products = useProducts(), [q, setQ] = useState(''), [only, setOnly] = useState(true), [sel, setSel] = useState<ReadonlySet<string>>(new Set()), [profile, setProfile] = useState(''), [ncm, setNcm] = useState(''), [cest, setCest] = useState(''), [ok, setOk] = useState(''), cmd = useCommand();
  const taxes = useMemo(() => new Map(data.taxes.map((t) => [t.productId, t])), [data.taxes]), names = new Map(data.profiles.map((p) => [p.id, p])), p = names.get(profile);
  if (!products) return <p className="muted">Carregando produtos…</p>;
  const missing = products.filter((x) => !taxes.has(x.id)).length, term = q.trim().toLowerCase(), list = products.filter((x) => (!only || !taxes.has(x.id)) && (!term || `${x.name} ${x.detail} ${x.code}`.toLowerCase().includes(term)) && (!p || (p.kind === 'servico') === !!x.service)), shown = list.slice(0, 100), all = shown.length > 0 && shown.every((x) => sel.has(x.id));
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; }), picked = [...sel].filter((id) => list.some((x) => x.id === id));
  const save = async () => { setOk(''); const r = await cmd.run<{ count: number }>('fiscal.products', { profileId: profile, items: picked.map((productId) => ({ productId, ncm, cest })) }); if (r) { setSel(new Set()); setNcm(''); setCest(''); setOk(`${r.count} ${r.count === 1 ? 'item salvo' : 'itens salvos'}`); await reload(); } };
  return <section className="nf-block"><h2>Produtos e serviços</h2><p className="muted">{missing ? `${missing} sem cadastro fiscal. Sem ele, a nota não sai.` : 'Todos os itens têm cadastro fiscal.'}</p>
    <div className="nf-bar"><input aria-label="Buscar produto" placeholder="Buscar produto ou código" value={q} onChange={(e) => setQ(e.target.value)} /><label className="nf-check"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />Só os que faltam</label></div>
    <div className="nf-apply"><label>Perfil<select value={profile} onChange={(e) => { setProfile(e.target.value); setSel(new Set()); }}><option value="">Escolha</option>{data.profiles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      {p?.kind === 'produto' && <><label>NCM<input inputMode="numeric" maxLength={10} value={ncm} onChange={(e) => setNcm(e.target.value)} /></label><label>CEST{!['500', '60'].includes(p.icms) && ' (se tiver)'}<input inputMode="numeric" maxLength={9} value={cest} onChange={(e) => setCest(e.target.value)} /></label></>}
      <button className="btn primary" disabled={!profile || !picked.length || cmd.busy} onClick={() => void save()}>Aplicar{picked.length > 0 && ` em ${picked.length}`}</button></div>
    {cmd.error && <p className="os-error" role="alert">{cmd.error}</p>}{ok && <p className="pick-notice" role="status">{ok}</p>}
    {!list.length ? <p className="muted">Nada para mostrar aqui.</p> : <div className="nf-table"><label className="nf-row nf-headrow"><input type="checkbox" checked={all} onChange={() => setSel(all ? new Set() : new Set(shown.map((x) => x.id)))} /><b>Selecionar {shown.length === list.length ? 'todos' : `os ${shown.length} primeiros de ${list.length}`}</b></label>
      {shown.map((x) => { const t = taxes.get(x.id); return <label key={x.id} className="nf-row"><input type="checkbox" checked={sel.has(x.id)} onChange={() => toggle(x.id)} /><span>{`${x.name} ${x.detail}`.trim()}<small>{x.code}{x.service && ', serviço'}</small></span><small>{t ? `${names.get(t.profileId)?.name ?? ''}${t.ncm && `, NCM ${t.ncm}`}` : 'Falta'}</small></label>; })}</div>}
  </section>;
}

function Perfil({ old, kind, data, onBack, onSaved }: { old: TaxProfile | null; kind: TaxProfile['kind']; data: FiscalData; onBack: () => void; onSaved: () => Promise<void> }) {
  const crt = data.settings.issuer!.crt, cmd = useCommand(), [id] = useState(() => old?.id ?? newCommandId()), [confirm, setConfirm] = useState(false), pct = (n?: number) => showRate(n ?? 0);
  const [f, setF] = useState({ name: old?.name ?? '', cfop: old?.cfop || '5102', origin: old?.origin ?? '0', icms: old?.icms ?? '', icmsRate: pct(old?.icmsRate), icmsReduction: pct(old?.icmsReduction), pis: old?.pis || (usesCsosn(crt) ? '49' : ''), pisRate: pct(old?.pisRate), cofins: old?.cofins || (usesCsosn(crt) ? '49' : ''), cofinsRate: pct(old?.cofinsRate), service: old?.service ?? '', cityService: old?.cityService ?? '', nbs: old?.nbs ?? '', issRate: pct(old?.issRate), totalTax: pct(old?.totalTax), indOp: old?.indOp ?? '', cClass: old?.ibscbs?.cClass ?? '', ibsUf: pct(old?.ibscbs?.ibsUf), ibsMun: pct(old?.ibscbs?.ibsMun), cbs: pct(old?.ibscbs?.cbs), reviewedBy: old?.reviewedBy ?? '' }), [retained, setRetained] = useState(old?.issRetained ?? false), [reform, setReform] = useState(!!old?.ibscbs);
  const b = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) }), rate = (label: string, k: keyof typeof f) => <label>{label} (%)<input inputMode="decimal" {...b(k)} /></label>;
  const submit = () => {
    try {
      const r = (k: keyof typeof f) => parseRate(f[k]);
      void cmd.run('fiscal.profile', { ...f, id, kind, issRetained: retained, icmsRate: r('icmsRate'), icmsReduction: r('icmsReduction'), pisRate: r('pisRate'), cofinsRate: r('cofinsRate'), issRate: r('issRate'), totalTax: r('totalTax'), ibscbs: reform ? { cst: '000', cClass: f.cClass, ibsUf: r('ibsUf'), ibsMun: r('ibsMun'), cbs: r('cbs') } : null }).then((x) => x && onSaved());
    } catch (e) { cmd.setError((e as Error).message); }
  };
  if (confirm) return <StepModal title={`Apagar ${old!.name}?`} orders={cmd} danger onBack={() => setConfirm(false)} action="Apagar perfil" onSubmit={() => void cmd.run('fiscal.profileDelete', { id }).then((x) => x && onSaved())}><p className="wide">Os produtos deste perfil ficam sem cadastro fiscal até você escolher outro. Notas já emitidas não mudam.</p></StepModal>;
  return <StepModal title={old ? 'Editar perfil' : kind === 'servico' ? 'Novo perfil de serviço' : 'Novo perfil de produto'} orders={cmd} onBack={onBack} action="Salvar perfil" onSubmit={submit}>
    <label className="wide">Nome<input data-autofocus maxLength={60} placeholder={kind === 'servico' ? 'Instalação de câmeras' : 'Revenda comum'} {...b('name')} /></label>
    {kind === 'produto' ? <>
      <label>CFOP<select {...b('cfop')}><option value="5102">5102, revenda</option><option value="5405">5405, revenda com ST já paga</option><option value="5101">5101, produção própria</option></select></label><label>Origem<select {...b('origin')}>{Object.entries(ORIGIN).map(([k, n]) => <option key={k} value={k}>{k}, {n}</option>)}</select></label>
      <label className="wide">{usesCsosn(crt) ? 'CSOSN' : 'CST do ICMS'}<select {...b('icms')}><option value="">Escolha</option>{Object.entries(icmsOptions(crt)).sort(([x], [y]) => x.localeCompare(y)).map(([k, n]) => <option key={k} value={k}>{k}, {n}</option>)}</select></label>
      {['00', '20'].includes(f.icms) && rate('Alíquota do ICMS', 'icmsRate')}{f.icms === '20' && rate('Redução da base', 'icmsReduction')}
      <label>PIS<select {...b('pis')}><option value="">Escolha</option>{Object.entries(CST_PIS).sort(([x], [y]) => x.localeCompare(y)).map(([k, n]) => <option key={k} value={k}>{k}, {n}</option>)}</select></label><label>COFINS<select {...b('cofins')}><option value="">Escolha</option>{Object.entries(CST_PIS).sort(([x], [y]) => x.localeCompare(y)).map(([k, n]) => <option key={k} value={k}>{k}, {n}</option>)}</select></label>
      {f.pis === '01' && rate('Alíquota do PIS', 'pisRate')}{f.cofins === '01' && rate('Alíquota da COFINS', 'cofinsRate')}
    </> : <>
      <label>Código de tributação nacional<input inputMode="numeric" maxLength={8} placeholder="6 números" {...b('service')} /></label><label>Código municipal (se tiver)<input inputMode="numeric" maxLength={3} {...b('cityService')} /></label><label>NBS (se tiver)<input inputMode="numeric" maxLength={12} {...b('nbs')} /></label>
      {rate('Alíquota do ISS, se a contabilidade pedir', 'issRate')}{rate(crt === '1' || crt === '2' ? 'Alíquota total do Simples' : 'Total aproximado de tributos', 'totalTax')}
      <label className="os-check wide"><input type="checkbox" checked={retained} onChange={(e) => setRetained(e.target.checked)} />O cliente retém o ISS</label>
    </>}
    <label className="os-check wide"><input type="checkbox" checked={reform} onChange={(e) => setReform(e.target.checked)} />Informar IBS e CBS (reforma tributária)</label>
    {reform && <><label>Classificação (cClassTrib)<input inputMode="numeric" maxLength={6} {...b('cClass')} /></label>{kind === 'servico' ? <label>Indicador da operação<input inputMode="numeric" maxLength={6} {...b('indOp')} /></label> : <>{rate('CBS', 'cbs')}{rate('IBS do estado', 'ibsUf')}{rate('IBS do município', 'ibsMun')}</>}</>}
    <label className="wide">Quem conferiu na contabilidade<input maxLength={80} {...b('reviewedBy')} /></label>
    {old && <div className="wide"><button className="btn" type="button" onClick={() => setConfirm(true)}>Apagar perfil</button></div>}
  </StepModal>;
}
