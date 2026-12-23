// Consulta de garantia: cliente, telefone, número de série ou número da OS.
import { useEffect, useState } from 'react';
import { api } from '../../api/client.ts';
import type { WarrantyHit } from '../../../server/modules/servicos/garantia.ts';
import { localDate } from '../shared/rules.ts';
import { dateBR } from './partes.tsx';

export function Garantias({ online, onClaim }: { online: boolean; onClaim: (h: WarrantyHit) => void }) {
  const [q, setQ] = useState(''), [hits, setHits] = useState<WarrantyHit[] | null>(null), [error, setError] = useState(''), today = localDate(Date.now());
  useEffect(() => { if (!online) return; let on = true; const t = setTimeout(() => api.get<{ hits: WarrantyHit[] }>('/api/warranties?q=' + encodeURIComponent(q)).then((r) => { if (on) { setHits(r.hits); setError(''); } }).catch((e) => on && setError((e as Error).message)), 250); return () => { on = false; clearTimeout(t); }; }, [q, online]);
  if (!online) return <p className="muted">A consulta de garantia precisa do servidor da loja.</p>;
  return <><input className="os-search os-search-wide" aria-label="Buscar garantia" placeholder="Cliente, telefone, número de série ou da OS" data-autofocus value={q} onChange={(e) => setQ(e.target.value)} />
    {error && <p className="os-error" role="alert">{error}</p>}
    {hits && !hits.length && <p className="muted">{q ? 'Nada encontrado com essa busca.' : 'As garantias aparecem aqui quando uma OS com prazo de garantia é concluída. O prazo fica no cadastro do produto.'}</p>}
    <ul className="os-list">{hits?.map((h) => { const valid = h.items.some((i) => i.until && i.until >= today); return <li key={h.id} className="os-warranty"><div><strong>OS {h.number}, {h.customer}</strong><small>Concluída em {new Date(h.completedAt).toLocaleDateString('pt-BR')}{h.claims.length > 0 && `. Já atendida em garantia na OS ${h.claims.join(', ')}`}</small></div>
      <ul className="os-lines">{h.items.map((i) => <li key={i.sku}><span>{i.name}{i.serials.length > 0 && <small>Série: {i.serials.join(', ')}</small>}</span><small className={i.until && i.until < today ? 'bad' : ''}>{i.until ? `${i.until < today ? 'Venceu em' : 'Vale até'} ${dateBR(i.until)}` : 'Sem prazo'}</small></li>)}</ul>
      <button className={valid ? 'btn primary' : 'btn'} onClick={() => onClaim(h)}>{valid ? 'Abrir atendimento em garantia' : 'Atender sem cobrar (precisa do gerente)'}</button></li>; })}</ul></>;
}
