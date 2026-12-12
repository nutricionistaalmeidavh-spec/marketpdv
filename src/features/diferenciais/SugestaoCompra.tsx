import { useEffect, useMemo, useState } from 'react';
import { PackageSearch } from 'lucide-react';
import { api } from '../../api/client.ts';
import './paineis.css';

export interface Sugestao {
  productId: string;
  name: string;
  fornecedorId?: string;
  giroDiarioMilli: number;
  diasDeEstoque: number | null;
  sugeridoMilli: number;
  embalagens: number;
  custoEstimado: number | null;
  urgencia: 'ruptura' | 'urgente' | 'normal';
  motivo: string;
}

const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const qtd = (m: number) => (m / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const LABEL = { ruptura: 'Sem estoque', urgente: 'Urgente', normal: 'Repor' } as const;

/** Compras › Sugestão: o que comprar pelo giro dos últimos dias e pelo estoque mínimo. */
export function SugestaoCompra({ onCriarPedido }: { onCriarPedido?: (itens: Sugestao[]) => void }) {
  const [cobertura, setCobertura] = useState(14);
  const [rows, setRows] = useState<Sugestao[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());

  useEffect(() => {
    setError(null);
    api
      .get<Sugestao[]>(`/api/compras/sugestao?cobertura=${cobertura}`)
      .then((r) => {
        setRows(r);
        setMarcados(new Set(r.filter((x) => x.urgencia !== 'normal').map((x) => x.productId)));
      })
      .catch((e: Error) => setError(e.message));
  }, [cobertura]);

  const total = useMemo(() => (rows ?? []).filter((r) => marcados.has(r.productId)).reduce((n, r) => n + (r.custoEstimado ?? 0), 0), [rows, marcados]);

  return (
    <section className="pn">
      <header className="pn-head pn-row">
        <div>
          <h2><PackageSearch size={18} /> Sugestão de compra</h2>
          <p className="muted">Calculada pela venda média dos últimos 28 dias (a última semana pesa mais), prazo do fornecedor e estoque mínimo.</p>
        </div>
        <label className="pn-inline">Comprar para
          <select value={cobertura} onChange={(e) => setCobertura(Number(e.target.value))}>
            {[7, 14, 21, 30].map((d) => <option key={d} value={d}>{d} dias</option>)}
          </select>
        </label>
      </header>
      {error && <p className="pn-error">{error}</p>}
      {rows && rows.length === 0 && <p className="pn-card muted">Nada para comprar agora: o estoque cobre o período escolhido.</p>}
      {rows && rows.length > 0 && (
        <div className="pn-card">
          <table className="pn-table">
            <thead><tr><th /><th>Produto</th><th>Situação</th><th className="pn-right">Vende/dia</th><th className="pn-right">Dura</th><th className="pn-right">Comprar</th><th className="pn-right">Custo</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.productId}>
                  <td><input type="checkbox" aria-label={'Incluir ' + r.name} checked={marcados.has(r.productId)} onChange={(e) => {
                    const s = new Set(marcados);
                    if (e.target.checked) s.add(r.productId);
                    else s.delete(r.productId);
                    setMarcados(s);
                  }} /></td>
                  <td>{r.name}<div className="muted">{r.motivo}</div></td>
                  <td><span className={'pn-tag ' + r.urgencia}>{LABEL[r.urgencia]}</span></td>
                  <td className="pn-right">{qtd(r.giroDiarioMilli)}</td>
                  <td className="pn-right">{r.diasDeEstoque == null ? '—' : `${r.diasDeEstoque} d`}</td>
                  <td className="pn-right"><b>{qtd(r.sugeridoMilli)}</b>{r.embalagens > 1 && <div className="muted">{r.embalagens} emb.</div>}</td>
                  <td className="pn-right">{r.custoEstimado == null ? '—' : brl(r.custoEstimado)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <footer className="pn-row pn-foot">
            <span>{marcados.size} itens · <b>{brl(total)}</b> estimado</span>
            {onCriarPedido && <button className="pn-btn" disabled={!marcados.size} onClick={() => onCriarPedido(rows.filter((r) => marcados.has(r.productId)))}>Criar pedido de compra</button>}
          </footer>
        </div>
      )}
    </section>
  );
}
