import { useMemo } from 'react';
import { formatBRL } from '../../domain/money.ts';
import { cardForecast } from '../financeiro/cartao.ts';
import { addDays, formatDateBR } from '../financeiro/datas.ts';
import { board, projectedFlow, type Account } from '../financeiro/contas.ts';
import { dayInStore, previousPeriod, salesReport, variation, type Period } from '../relatorios/analise.ts';
import type { SaleRecord } from '../relatorios/tipos.ts';
import { Bars, Empty, Kpi, Section, Shares } from './ui.tsx';

export function Painel({ sales, accounts, period, today, go }: { sales: SaleRecord[]; accounts: Account[]; period: Period; today: string; go: (tab: string) => void }) {
  const r = useMemo(() => salesReport(sales, period), [sales, period]);
  const prev = useMemo(() => salesReport(sales, previousPeriod(period)), [sales, period]);
  const b = useMemo(() => board(accounts, today), [accounts, today]);
  const flow = useMemo(() => projectedFlow(accounts), [accounts]);
  const cards = useMemo(() => cardForecast(sales, addDays(today, 1), dayInStore), [sales, today]);
  const next30 = cards.days.filter((d) => d.date <= addDays(today, 30));
  const overdue = b.vencida;

  return (
    <div className="g-grid">
      <div className="kpis">
        <Kpi label="Faturamento líquido" value={formatBRL(r.revenue)} delta={variation(r.revenue, prev.revenue)} />
        <Kpi label="Vendas" value={r.count.toLocaleString('pt-BR')} delta={variation(r.count, prev.count)} hint={r.cancelled ? r.cancelled + ' canceladas' : undefined} />
        <Kpi label="Ticket médio" value={formatBRL(r.ticket)} delta={variation(r.ticket, prev.ticket)} />
        <Kpi
          label="Margem bruta"
          value={formatBRL(r.margin)}
          delta={variation(r.margin, prev.margin)}
          hint={r.revenue ? ((100 * r.margin) / r.revenue).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '% da receita' : undefined}
        />
      </div>

      <Section title="Faturamento por dia" className="span-2">
        {r.days.length ? (
          <Bars label="Faturamento por dia" data={r.days.map((d) => ({ key: d.date, label: formatDateBR(d.date).slice(0, 5), value: d.revenue }))} />
        ) : (
          <Empty>Nenhuma venda concluída neste período. As vendas do caixa aparecem aqui automaticamente.</Empty>
        )}
      </Section>

      <Section title="Formas de pagamento">
        <Shares rows={r.payments.map((p) => ({ key: p.key, label: p.label, value: p.revenue, share: p.share }))} />
      </Section>

      <Section title="Mais vendidos" actions={<button className="btn small" onClick={() => go('relatorios')}>Ver todos</button>}>
        {r.products.length ? (
          <ol className="top-list">
            {r.products.slice(0, 6).map((p) => (
              <li key={p.productId}>
                <span className={'abc abc-' + p.abc}>{p.abc}</span>
                <span className="top-name">{p.name}</span>
                <strong>{formatBRL(p.revenue)}</strong>
              </li>
            ))}
          </ol>
        ) : (
          <Empty>Sem vendas no período.</Empty>
        )}
      </Section>

      <Section title="Contas" actions={<button className="btn small" onClick={() => go('contas')}>Abrir quadro</button>}>
        <dl className="mini-flow">
          <div><dt>A receber</dt><dd className="pos">{formatBRL(flow.receber)}</dd></div>
          <div><dt>A pagar</dt><dd className="neg">{formatBRL(flow.pagar)}</dd></div>
          <div><dt>Saldo previsto</dt><dd className={flow.saldo >= 0 ? 'pos' : 'neg'}>{formatBRL(flow.saldo)}</dd></div>
        </dl>
        {overdue.length ? (
          <ul className="alert-list">
            {overdue.slice(0, 4).map((a) => (
              <li key={a.id}>
                <span className="tag red">Vencida {formatDateBR(a.due).slice(0, 5)}</span>
                <span className="top-name">{a.name}{a.party ? ' · ' + a.party : ''}</span>
                <strong>{formatBRL(a.amount - a.settlements.reduce((n, s) => n + s.amount, 0))}</strong>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Nenhuma conta vencida.</Empty>
        )}
      </Section>

      <Section title="Recebimentos de cartão (30 dias)">
        {next30.length ? (
          <>
            <p className="big-number">{formatBRL(next30.reduce((n, d) => n + d.net, 0))}<small> líquidos previstos</small></p>
            <Bars label="Recebimentos de cartão por dia" height={90} data={next30.map((d) => ({ key: d.date, label: formatDateBR(d.date).slice(0, 5), value: d.net }))} />
            <p className="muted">Estimativa contratual conforme taxas e prazos gravados na venda. Para vendas antigas sem configuração: débito D+1, crédito mensal, sem taxa conhecida.</p>
          </>
        ) : (
          <Empty>Nenhum recebimento de cartão previsto.</Empty>
        )}
      </Section>
    </div>
  );
}
