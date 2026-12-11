// Peças de interface compartilhadas pelas telas de Gestão.
import type { ReactNode } from 'react';
import { formatBRL } from '../../domain/money.ts';

export function Kpi({ label, value, delta, hint, tone }: { label: string; value: string; delta?: number | null; hint?: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="kpi">
      <span className="kpi-label">{label}</span>
      <strong className={'kpi-value' + (tone ? ' ' + tone : '')}>{value}</strong>
      {delta !== undefined && (
        <span className={'kpi-delta ' + (delta == null ? '' : delta >= 0 ? 'up' : 'down')}>
          {delta == null ? 'sem base anterior' : (delta >= 0 ? '▲ ' : '▼ ') + Math.abs(delta).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '% vs. período anterior'}
        </span>
      )}
      {hint && <span className="kpi-hint">{hint}</span>}
    </div>
  );
}

/** Barras verticais simples em SVG, uma série, com rótulo acessível. */
export function Bars({ data, label, height = 160 }: { data: { key: string; label: string; value: number }[]; label: string; height?: number }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const w = 100 / Math.max(1, data.length);
  return (
    <figure className="chart" aria-label={label}>
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" role="img" aria-label={label} style={{ height }}>
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1="0" x2="100" y1={height * (1 - f)} y2={height * (1 - f)} className="grid-line" vectorEffect="non-scaling-stroke" />
        ))}
        {data.map((d, i) => {
          const h = (d.value / max) * (height - 4);
          return (
            <rect key={d.key} x={i * w + w * 0.15} width={w * 0.7} y={height - h} height={h} rx="0.6" className="bar">
              <title>{d.label + ': ' + formatBRL(d.value)}</title>
            </rect>
          );
        })}
      </svg>
      <figcaption className="chart-axis">
        <span>{data[0]?.label}</span>
        <span>{data.at(-1)?.label}</span>
      </figcaption>
    </figure>
  );
}

/** Barras horizontais com valor e participação. */
export function Shares({ rows }: { rows: { key: string; label: string; value: number; share: number }[] }) {
  if (!rows.length) return <Empty>Sem vendas no período.</Empty>;
  return (
    <ul className="shares">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="shares-top">
            <span>{r.label}</span>
            <strong>{formatBRL(r.value)}</strong>
          </div>
          <div className="shares-track">
            <div className="shares-fill" style={{ width: Math.max(1, r.share) + '%' }} />
          </div>
          <small>{r.share.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</small>
        </li>
      ))}
    </ul>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <p>{children}</p>
      {action}
    </div>
  );
}

export function Section({ title, actions, children, className }: { title: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={'panel g-section ' + (className ?? '')}>
      <header className="g-section-head">
        <h3>{title}</h3>
        {actions && <div className="g-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

export const pct = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%');
