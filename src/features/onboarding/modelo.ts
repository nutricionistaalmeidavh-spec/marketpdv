// Onboarding de primeiro acesso: dispensável, retomável e calculado a partir do estado real
// (o passo fica feito quando a coisa existe, não quando o usuário clica). Inspirado em POSPDV src/onboarding-model.js.
export interface OnboardingFacts {
  banks: number;
  accounts: number;
  bankEntries: number;
  sales: number;
  visitedDre: boolean;
  exported: boolean;
}

export interface Step {
  id: string;
  title: string;
  hint: string;
  tab: string;
  done: (f: OnboardingFacts) => boolean;
}

export const STEPS: Step[] = [
  { id: 'banco', title: 'Cadastre a conta bancária', hint: 'Informe o saldo inicial para acompanhar o saldo real.', tab: 'conciliacao', done: (f) => f.banks > 0 },
  { id: 'conta', title: 'Lance a primeira conta', hint: 'Aluguel, energia, fornecedor ou fiado a receber.', tab: 'contas', done: (f) => f.accounts > 0 },
  { id: 'extrato', title: 'Importe um extrato OFX', hint: 'Baixe o OFX no internet banking e concilie as entradas.', tab: 'conciliacao', done: (f) => f.bankEntries > 0 },
  { id: 'dre', title: 'Confira a DRE do mês', hint: 'Receita, CMV, despesas e resultado por competência.', tab: 'dre', done: (f) => f.visitedDre },
  { id: 'exportar', title: 'Exporte um relatório', hint: 'PDF para imprimir ou XLSX para o contador.', tab: 'relatorios', done: (f) => f.exported },
];

export interface Progress {
  dismissed: boolean;
  visitedDre: boolean;
  exported: boolean;
}

export const DEFAULT_PROGRESS: Progress = { dismissed: false, visitedDre: false, exported: false };

export function normalizeProgress(raw: unknown): Progress {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { dismissed: r.dismissed === true, visitedDre: r.visitedDre === true, exported: r.exported === true };
}

export function progressKey(user: string) {
  return 'marketpdv:onboarding:' + encodeURIComponent(user || 'local');
}

export function summary(facts: OnboardingFacts) {
  const steps = STEPS.map((s) => ({ ...s, completed: s.done(facts) }));
  const done = steps.filter((s) => s.completed).length;
  return { steps, done, total: steps.length, complete: done === steps.length, next: steps.find((s) => !s.completed) ?? null };
}
