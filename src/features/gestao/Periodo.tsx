import { addDays, addMonths } from '../financeiro/datas.ts';
import type { Period } from '../relatorios/analise.ts';

export type Preset = 'hoje' | '7d' | '30d' | 'mes' | 'mes_anterior' | 'custom';

export function presetPeriod(preset: Exclude<Preset, 'custom'>, today: string): Period {
  const month = today.slice(0, 8) + '01';
  switch (preset) {
    case 'hoje':
      return { from: today, to: today };
    case '7d':
      return { from: addDays(today, -6), to: today };
    case '30d':
      return { from: addDays(today, -29), to: today };
    case 'mes':
      return { from: month, to: today };
    case 'mes_anterior':
      return { from: addMonths(month, -1), to: addDays(month, -1) };
  }
}

const LABELS: [Exclude<Preset, 'custom'>, string][] = [
  ['hoje', 'Hoje'],
  ['7d', '7 dias'],
  ['30d', '30 dias'],
  ['mes', 'Este mês'],
  ['mes_anterior', 'Mês anterior'],
];

export function PeriodPicker({ value, preset, today, onChange }: { value: Period; preset: Preset; today: string; onChange: (p: Period, preset: Preset) => void }) {
  return (
    <div className="period">
      <div className="segmented" role="group" aria-label="Período">
        {LABELS.map(([id, label]) => (
          <button key={id} className={preset === id ? 'on' : ''} aria-pressed={preset === id} onClick={() => onChange(presetPeriod(id, today), id)}>
            {label}
          </button>
        ))}
      </div>
      <label className="date-input">
        <span className="sr-only">De</span>
        <input type="date" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value }, 'custom')} />
      </label>
      <span className="muted">até</span>
      <label className="date-input">
        <span className="sr-only">Até</span>
        <input type="date" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value }, 'custom')} />
      </label>
    </div>
  );
}
