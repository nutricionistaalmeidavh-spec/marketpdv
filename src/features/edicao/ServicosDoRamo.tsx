// Primeiro cadastro de serviços: a loja só põe o preço do que faz.
import { useState } from 'react';
import { Modal } from '../../components/Modal.tsx';
import { parseBRL } from '../../domain/money.ts';
import type { CatalogProduct } from '../catalog/products.ts';
import { useCommand } from '../shared/useCommand.ts';
import { NICHES, starterId, type NicheId } from './ramos.ts';

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export function ServicosDoRamo({ niche, products, onClose }: { niche: NicheId; products: CatalogProduct[]; onClose: (added: number) => void }) {
  const have = new Set(products.flatMap((p) => [p.id, plain(p.name)])), rows = NICHES[niche].services.map((name, n) => ({ name, ...starterId(niche, n) })).filter((s) => !have.has(s.id) && !have.has(plain(s.name)));
  const [price, setPrice] = useState<Record<string, string>>({}), [days, setDays] = useState('90'), [done, setDone] = useState<string[]>([]), cmd = useCommand();
  const left = rows.filter((r) => !done.includes(r.id)), ready = left.filter((r) => (parseBRL(price[r.id] ?? '') ?? 0) > 0), bad = left.some((r) => price[r.id]?.trim() && !((parseBRL(price[r.id]) ?? 0) > 0)), okDays = /^\d{1,4}$/.test(days) && Number(days) <= 3650;
  const save = async () => {
    let n = done.length;
    for (const r of ready) {
      if (!(await cmd.run('product.save', { id: r.id, code: r.code, eans: [], name: r.name, detail: '', category: 'Serviços', price: parseBRL(price[r.id])!, cost: 0, unit: 'un', minStock: 0, active: true, parentId: null, tracksLots: false, service: true, warrantyDays: Number(days) }))) return;
      n++; setDone((d) => [...d, r.id]);
    }
    onClose(n);
  };
  return <Modal title={`Serviços de ${NICHES[niche].label}`} width={620} onClose={() => { if (!cmd.busy) onClose(done.length); }} footer={<><button className="btn" disabled={cmd.busy} onClick={() => onClose(done.length)}>Agora não</button><button className="btn primary" disabled={cmd.busy || !ready.length || bad || !okDays} onClick={() => void save()}>{ready.length ? `Cadastrar ${ready.length} ${ready.length === 1 ? 'serviço' : 'serviços'}` : 'Cadastrar'}</button></>}>
    {left.length ? <><p>Preencha o preço do que sua loja faz. O que ficar em branco não é cadastrado.</p>
      <div className="os-items starter">{left.map((r, n) => <div key={r.id} className="two"><label htmlFor={r.id}>{r.name}</label><input id={r.id} data-autofocus={n === 0 || undefined} inputMode="decimal" placeholder="R$ 0,00" value={price[r.id] ?? ''} onChange={(e) => setPrice({ ...price, [r.id]: e.target.value })} /></div>)}</div>
      <div className="os-form"><label>Garantia da mão de obra (dias)<input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></label></div>
      {bad && <p className="os-error">Confira os preços: use o formato 120,00.</p>}</> : <p>Todos os serviços deste modelo já estão cadastrados. Mude preços em Produtos.</p>}
    {cmd.error && <p className="os-error" role="alert">{cmd.error}</p>}
  </Modal>;
}
