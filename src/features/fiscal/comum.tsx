// Peças de tela da nota fiscal.
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.ts';
import { digits, STATUS_LABEL, type FiscalDoc, type Recipient, type FiscalSettings, type CertInfo, type FiscalKind, type TaxProfile, type ProductTax } from './fiscal.ts';

export interface FiscalData { settings: FiscalSettings; blockers: string[]; cert: CertInfo | null; hasCsc: boolean; next: Record<FiscalKind, number>; profiles: TaxProfile[]; taxes: ProductTax[] }
export const StatusTag = ({ d }: { d: FiscalDoc }) => <span className={'os-tag ' + (d.status === 'autorizada' ? 'concluida' : d.status === 'rejeitada' ? 'nf-bad' : ['cancelada', 'inutilizada'].includes(d.status) ? '' : 'wait')}>{STATUS_LABEL[d.status]}</span>;
export function saveBase64(name: string, body: string) {
  const type = name.endsWith('.pdf') ? 'application/pdf' : name.endsWith('.zip') ? 'application/zip' : 'application/xml', a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(body), (c) => c.charCodeAt(0))], { type })); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
export type Draft = Record<'doc' | 'name' | 'ie' | 'email' | 'zip' | 'street' | 'number' | 'complement' | 'district' | 'city' | 'uf' | 'cityCode', string>;
export const emptyDraft = (name = '', r?: Partial<Record<keyof Draft, string>> | null): Draft => ({ doc: r?.doc ?? '', name: r?.name ?? name, ie: r?.ie ?? '', email: r?.email ?? '', zip: r?.zip ?? '', street: r?.street ?? '', number: r?.number ?? '', complement: r?.complement ?? '', district: r?.district ?? '', city: r?.city ?? '', uf: r?.uf ?? '', cityCode: r?.cityCode ?? '' });
export const asDraft = (r: Recipient | null, name: string) => emptyDraft(name, r);

/** Endereço que se preenche pelo CEP; o código da cidade vem junto e fica visível para conferir. */
export function AddressFields({ v, set }: { v: Pick<Draft, 'zip' | 'street' | 'number' | 'complement' | 'district' | 'city' | 'uf' | 'cityCode'>; set: (p: Partial<Draft>) => void }) {
  const [msg, setMsg] = useState(''), [last, setLast] = useState(digits(v.zip)), zip = digits(v.zip), now = useRef(v); now.current = v;
  useEffect(() => {
    if (zip.length !== 8 || zip === last) return;
    const before = v; let on = true; setLast(zip); setMsg('Buscando o endereço…');
    api.get<Partial<Draft>>('/api/fiscal/cep?cep=' + zip).then((r) => { if (!on) return; setMsg('');
      // O que a pessoa digitou enquanto buscava fica como ela escreveu.
      set(Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'zip' && now.current[k as keyof typeof v] === before[k as keyof typeof v]))); }, (e) => { if (on) setMsg((e as Error).message); });
    return () => { on = false; };
  }, [zip]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: { target: { value: string } }) => set({ [k]: e.target.value }) });
  return <>
    <label>CEP<input inputMode="numeric" maxLength={9} autoComplete="off" {...f('zip')} /></label><label>Bairro<input maxLength={60} {...f('district')} /></label>
    {msg && <p className="wide muted" role="status">{msg}</p>}
    <label className="wide">Rua<input maxLength={60} {...f('street')} /></label><label>Número<input maxLength={60} {...f('number')} /></label><label>Complemento<input maxLength={60} {...f('complement')} /></label>
    <label>Cidade<input maxLength={60} {...f('city')} /></label><label>Estado<input maxLength={2} {...f('uf')} /></label><label>Código IBGE da cidade<input inputMode="numeric" maxLength={7} {...f('cityCode')} /></label>
  </>;
}
