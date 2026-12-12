import { useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, Printer } from 'lucide-react';
import { formatBRL } from '../../domain/money.ts';
import { buildDre, type Dre } from '../financeiro/dre.ts';
import { formatDateBR } from '../financeiro/datas.ts';
import type { Account } from '../financeiro/contas.ts';
import { formatQty, salesReport, type Period, type SalesReport } from '../relatorios/analise.ts';
import { buildDatasets, SECTION_LABEL, SECTIONS, type Dataset, type Section as Sec } from '../relatorios/datasets.ts';
import type { SaleRecord } from '../relatorios/tipos.ts';
import { Empty, pct, Section } from './ui.tsx';

import {customerProfiles,rankProducts,type RankMetric} from '../relatorios/commercial.ts';
import {basketAnalysis} from '../relatorios/basket.ts';

type View = 'produtos' | 'categorias' | 'operadores' | 'pagamentos';

export function Relatorios({ sales, accounts, period, onExported, notify }: { sales: SaleRecord[]; accounts: Account[]; period: Period; onExported: () => void; notify: (msg: string, error?: boolean) => void }) {
  const r = useMemo(() => salesReport(sales, period), [sales, period]);
  const basket=useMemo(()=>basketAnalysis(sales,period),[sales,period]);
  const [view, setView] = useState<View>('produtos');
  const [metric,setMetric]=useState<RankMetric>('revenue');
  const ranked=useMemo(()=>rankProducts(r.products,metric),[r.products,metric]);
  const profiles=useMemo(()=>customerProfiles(sales,period),[sales,period]);
  const [abc, setAbc] = useState<'' | 'A' | 'B' | 'C'>('');
  const [sections, setSections] = useState<Sec[]>([...SECTIONS]);
  const [busy, setBusy] = useState(false);

  async function exportar(format: 'pdf' | 'xlsx') {
    setBusy(true);
    try {
      const q = new URLSearchParams({ de: period.from, ate: period.to, secoes: sections.join(','), formato: format });
      const res = await fetch('/api/relatorios/exportar?' + q, { credentials: 'same-origin' }).catch(() => null);
      if (res?.ok && res.headers.get('content-type')?.includes(format === 'pdf' ? 'pdf' : 'sheet')) {
        download(await res.blob(), fileName(period, format));
      } else {
        // Sem servidor local (navegador/demonstração): XLSX vira CSV e PDF vai para a impressão.
        const ds = buildDatasets(r, buildDre({ sales, accounts, period }), sections);
        if (format === 'xlsx') {
          download(new Blob(['﻿' + toCsv(ds)], { type: 'text/csv;charset=utf-8' }), fileName(period, 'csv'));
          notify('Servidor local indisponível: exportado em CSV (abre no Excel).');
        } else {
          window.print();
        }
      }
      onExported();
    } finally {
      setBusy(false);
    }
  }

  const GROUP_KEY = { categorias: 'categories', operadores: 'operators', pagamentos: 'payments' } as const;
  const rows = view === 'produtos' ? null : r[GROUP_KEY[view]];
  return (
    <div className="g-grid">
      <Section
        title="Exportar"
        className="span-3 export-bar"
        actions={
          <>
            <button className="btn" disabled={busy || !sections.length} onClick={() => exportar('pdf')}><FileDown size={15} />PDF</button>
            <button className="btn primary" disabled={busy || !sections.length} onClick={() => exportar('xlsx')}><FileSpreadsheet size={15} />Excel (XLSX)</button>
            <button className="icon-btn" title="Imprimir esta tela" aria-label="Imprimir esta tela" onClick={() => window.print()}><Printer size={16} /></button>
          </>
        }
      >
        <fieldset className="chips">
          <legend className="sr-only">Seções</legend>
          {SECTIONS.map((s) => (
            <label key={s} className={'chip' + (sections.includes(s) ? ' on' : '')}>
              <input type="checkbox" checked={sections.includes(s)} onChange={(e) => setSections(e.target.checked ? SECTIONS.filter((x) => x === s || sections.includes(x)) : sections.filter((x) => x !== s))} />
              {SECTION_LABEL[s]}
            </label>
          ))}
        </fieldset>
      </Section>

      <Section
        title={'Vendas de ' + formatDateBR(period.from) + ' a ' + formatDateBR(period.to)}
        className="span-3"
        actions={
          <div className="segmented" role="group" aria-label="Agrupar por">
            {(['produtos', 'categorias', 'operadores', 'pagamentos'] as View[]).map((v) => (
              <button key={v} className={view === v ? 'on' : ''} aria-pressed={view === v} onClick={() => setView(v)}>{SECTION_LABEL[v].split(' ')[0]}</button>
            ))}
          </div>
        }
      >
        <Totais r={r} />
        {r.count === 0 ? (
          <Empty>Nenhuma venda concluída no período escolhido.</Empty>
        ) : view === 'produtos' ? (
          <>
            <label>Classificar por <select value={metric} onChange={e=>{setMetric(e.target.value as RankMetric);setAbc('')}}><option value="revenue">Faturamento</option><option value="margin">Margem bruta</option><option value="volume">Volume vendido (un/kg)</option></select></label><div className="abc-filter" role="group" aria-label="Curva ABC">
              {(['', 'A', 'B', 'C'] as const).map((c) => (
                <button key={c} className={'chip' + (abc === c ? ' on' : '')} onClick={() => setAbc(c)}>
                  {c ? 'Classe ' + c + ' (' + ranked.filter((p) => p.class === c).length + ')' : 'Todos'}
                </button>
              ))}
              <span className="muted">A = primeiros 80%, B = próximos 15%, C = restantes. Valores nulos ou não positivos não são classificados. Volume compara quantidades em milésimos, não valor financeiro.</span>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>ABC</th><th>Produto</th><th>Categoria</th><th className="num">Qtd.</th><th className="num">Receita</th><th className="num">Custo</th><th className="num">Margem</th><th className="num">Margem %</th><th className="num">Part.</th></tr></thead>
                <tbody>
                  {ranked.filter((p) => !abc || p.class === abc).map((p) => (
                    <tr key={p.productId}>
                      <td><span className={'abc abc-' + p.class}>{p.class}</span></td>
                      <td>{p.name}</td>
                      <td className="muted">{p.category}</td>
                      <td className="num">{formatQty(p.qtyMilli, p.unit)}</td>
                      <td className="num">{formatBRL(p.revenue)}</td>
                      <td className="num">{p.missingCost ? <span className="tag amber" title="Produto sem custo cadastrado">sem custo</span> : formatBRL(p.cost)}</td>
                      <td className="num">{p.margin == null ? '—' : formatBRL(p.margin)}</td>
                      <td className="num">{pct(p.marginPct)}</td>
                      <td className="num">{pct(p.metricShare)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <table className="table">
            <thead><tr><th>{SECTION_LABEL[view]}</th><th className="num">Vendas</th><th className="num">Receita</th><th className="num">Part.</th><th className="bar-col" /></tr></thead>
            <tbody>
              {rows!.map((g) => (
                <tr key={g.key}>
                  <td>{g.label}</td>
                  <td className="num">{g.count}</td>
                  <td className="num">{formatBRL(g.revenue)}</td>
                  <td className="num">{pct(g.share)}</td>
                  <td className="bar-col"><div className="shares-track"><div className="shares-fill" style={{ width: g.share + '%' }} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <Section title="Perfil de consumo por cliente identificado" className="span-3"><p className="muted">Apenas vendas com identificador de cliente registrado. Não une homônimos nem atribui compras antigas somente pelo nome.</p>{profiles.length?<div className="table-wrap"><table className="table"><thead><tr><th>Cliente</th><th>Compras</th><th>Receita</th><th>Ticket</th><th>Intervalo médio</th></tr></thead><tbody>{profiles.slice(0,100).map(p=><tr key={p.id}><td>{p.name} · {p.id.slice(-6)}</td><td>{p.count}</td><td>{formatBRL(p.total)}</td><td>{formatBRL(p.ticket)}</td><td>{p.recurrenceDays===null?'—':p.recurrenceDays+' dias'}</td></tr>)}</tbody></table></div>:<Empty>Sem histórico individual identificado no período.</Empty>}</Section>
      <Section title="Produtos comprados juntos" className="span-3">
        <p className="muted">Até 50 produtos mais frequentes e 20 pares presentes em pelo menos dois cupons. Exclui cancelamentos e devoluções integrais. Base: {basket.receipts} cupons.</p>
        {basket.rows.length?<div className="table-wrap"><table className="table"><thead><tr><th>Produto A</th><th>Produto B</th><th>Cupons juntos</th><th>Participação</th><th>Lift</th></tr></thead><tbody>{basket.rows.map(p=><tr key={JSON.stringify([p.a,p.b])}><td>{p.aName}</td><td>{p.bName}</td><td>{p.count}</td><td>{pct(p.support)}</td><td>{p.lift.toFixed(2)}×</td></tr>)}</tbody></table></div>:<Empty>Sem pares recorrentes no período.</Empty>}
        <p className="muted">Lift acima de 1 indica associação positiva, não causalidade.</p>
      </Section>
    </div>
  );
}

function Totais({ r }: { r: SalesReport }) {
  return (
    <dl className="totais">
      <div><dt>Receita bruta</dt><dd>{formatBRL(r.gross)}</dd></div>
      <div><dt>Descontos</dt><dd>{formatBRL(r.discount)}</dd></div>
      <div><dt>Receita líquida</dt><dd>{formatBRL(r.revenue)}</dd></div>
      <div><dt>CMV</dt><dd>{formatBRL(r.cost)}</dd></div>
      <div><dt>Margem bruta</dt><dd className="pos">{formatBRL(r.margin)}</dd></div>
      <div><dt>Ticket médio</dt><dd>{formatBRL(r.ticket)}</dd></div>
    </dl>
  );
}

export function DreView({ dre, period }: { dre: Dre; period: Period }) {
  return (
    <div className="g-grid">
      <Section title={'DRE gerencial · ' + formatDateBR(period.from) + ' a ' + formatDateBR(period.to)} className="span-3 dre">
        <table className="table dre-table">
          <thead><tr><th>Conta</th><th className="num">Valor</th><th className="num">% receita líquida</th></tr></thead>
          <tbody>
            {dre.lines.map((l) => (
              <tr key={l.id} className={l.level === 0 ? 'subtotal' + (l.id === 'resultado' ? ' result ' + (l.value >= 0 ? 'pos' : 'neg') : '') : ''}>
                <td>{l.label}</td>
                <td className="num">{formatBRL(l.value)}</td>
                <td className="num">{pct(l.pct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {dre.warnings.map((w) => <p key={w} className="hint warn">{w}</p>)}
        <p className="muted">Regime de competência: vendas pela data da venda, despesas pela competência da conta. Resultado gerencial, não substitui a contabilidade.</p>
      </Section>
    </div>
  );
}

function fileName(p: Period, ext: string) {
  return 'marketpdv-relatorio-' + p.from + '_' + p.to + '.' + ext;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function toCsv(ds: Dataset[]): string {
  const cell = (v: unknown) => {
    const s = v == null ? '' : String(v);
    const safe = /^[=+\-@]/.test(s) ? "'" + s : s;
    return /[;"\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  };
  return ds
    .map((d) =>
      [
        d.title,
        d.columns.map((c) => cell(c.label)).join(';'),
        ...d.rows.map((r) =>
          r.map((v, i) => (typeof v === 'number' && d.columns[i].kind === 'money' ? (v / 100).toFixed(2).replace('.', ',') : typeof v === 'number' ? v.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : cell(v))).join(';'),
        ),
      ].join('\n'),
    )
    .join('\n\n');
}
