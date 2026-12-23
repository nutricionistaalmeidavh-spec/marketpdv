import { useEffect, useState } from 'react';
import { BadgePercent } from 'lucide-react';
import { api } from '../../api/client.ts';
import './paineis.css';

interface Resumo {
  sellerId: string;
  name: string;
  vendas: number;
  baseCents: number;
  comissaoCents: number;
  estornosCents: number;
  aPagarCents: number;
}
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const inicioMes = () => hoje().slice(0, 8) + '01';

/** Relatórios › Comissões: quanto pagar a cada vendedor no período, já descontadas as devoluções. */
export function Comissoes() {
  const [de, setDe] = useState(inicioMes());
  const [ate, setAte] = useState(hoje());
  const [rows, setRows] = useState<Resumo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    api.get<Resumo[]>(`/api/comissoes?de=${de}&ate=${ate}`).then(setRows).catch((e: Error) => setError(e.message));
  }, [de, ate]);
  const total = (rows ?? []).reduce((n, r) => n + r.aPagarCents, 0);
  return (
    <section className="pn">
      <header className="pn-head pn-row">
        <div>
          <h2><BadgePercent size={18} /> Vendedores</h2>
          <p className="muted">Sobre o valor líquido dos itens (depois do desconto). Devolução estorna na mesma proporção.</p>
        </div>
        <div className="pn-inline">
          <label>De<input type="date" value={de} max={ate} onChange={(e) => setDe(e.target.value)} /></label>
          <label>Até<input type="date" value={ate} min={de} onChange={(e) => setAte(e.target.value)} /></label>
        </div>
      </header>
      {error && <p className="pn-error">{error}</p>}
      {rows && (
        <div className="pn-card">
          {rows.length === 0 ? <p className="muted">Nenhuma venda com vendedor no período.</p> : (
            <table className="pn-table">
              <thead><tr><th>Vendedor</th><th className="pn-right">Vendas</th><th className="pn-right">Base</th><th className="pn-right">Comissão</th><th className="pn-right">Estornos</th><th className="pn-right">A pagar</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.sellerId}>
                    <td>{r.name}</td>
                    <td className="pn-right">{r.vendas}</td>
                    <td className="pn-right">{brl(r.baseCents)}</td>
                    <td className="pn-right">{brl(r.comissaoCents)}</td>
                    <td className="pn-right">{r.estornosCents ? '− ' + brl(r.estornosCents) : '—'}</td>
                    <td className="pn-right"><b>{brl(r.aPagarCents)}</b></td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={5}>Total a pagar</td><td className="pn-right"><b>{brl(total)}</b></td></tr></tfoot>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
