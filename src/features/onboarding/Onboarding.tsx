import { CheckCircle2, Circle, X } from 'lucide-react';
import { summary, type OnboardingFacts } from './modelo.ts';

/** Cartão de primeiros passos: some quando dispensado ou quando tudo está feito. */
export function Onboarding({ facts, onGo, onDismiss }: { facts: OnboardingFacts; onGo: (tab: string) => void; onDismiss: () => void }) {
  const s = summary(facts);
  if (s.complete) return null;
  return (
    <aside className="onboarding panel" aria-label="Primeiros passos">
      <header>
        <div>
          <strong>Primeiros passos na Gestão</strong>
          <span className="muted"> · {s.done} de {s.total}</span>
        </div>
        <div className="ob-progress" aria-hidden="true"><div style={{ width: (100 * s.done) / s.total + '%' }} /></div>
        <button className="icon-btn ghost" onClick={onDismiss} aria-label="Dispensar primeiros passos" title="Dispensar (dá para reabrir em Ajuda)"><X size={16} /></button>
      </header>
      <ol>
        {s.steps.map((step) => (
          <li key={step.id} className={step.completed ? 'done' : step === s.next ? 'next' : ''}>
            {step.completed ? <CheckCircle2 size={16} /> : <Circle size={16} />}
            <button onClick={() => onGo(step.tab)} disabled={step.completed}>
              <b>{step.title}</b>
              <small>{step.hint}</small>
            </button>
          </li>
        ))}
      </ol>
    </aside>
  );
}
