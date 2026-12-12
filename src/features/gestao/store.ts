// Estado da área de Gestão no navegador. Quando o servidor local (P0) estiver ligado, estas leituras e
// escritas passam a ser comandos em /api/command; a forma dos dados é a mesma.
import { emptyFinance, type Ctx } from '../financeiro/contas.ts';
import { storeDay } from '../financeiro/datas.ts';
import type { BankState } from '../financeiro/ofx.ts';
import type { SaleRecord } from '../relatorios/tipos.ts';
import { DEFAULT_PROGRESS, normalizeProgress, progressKey, type Progress } from '../onboarding/modelo.ts';
import { demoFinance, demoSales } from './demo.ts';

const KEY = 'marketpdv:gestao:v1';

export const isDemo = () => typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo');

export function today(): string {
  return isDemo() ? '2026-12-11' : storeDay();
}

export function newCtx(): Ctx {
  return { now: new Date().toISOString(), id: () => crypto.randomUUID() };
}

export function loadFinance(): BankState {
  if (isDemo()) return demoFinance(today(), { now: '2026-12-11T12:00:00.000Z', id: () => crypto.randomUUID() });
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<BankState>;
      return { ...emptyFinance(), banks: [], bankEntries: [], ...s };
    }
  } catch {
    /* estado corrompido: começa vazio */
  }
  return { ...emptyFinance(), banks: [], bankEntries: [] };
}

export function saveFinance(s: BankState) {
  if (isDemo()) return;
  try {
    const value=JSON.stringify(s);if(localStorage.getItem(KEY)!==value)localStorage.setItem(KEY,value);
  } catch {
    /* armazenamento cheio: mantém em memória */
  }
}

export function loadSales(): SaleRecord[] {
  return isDemo() ? demoSales(today(), 75) : [];
}

export function loadProgress(user: string): Progress {
  try {
    return normalizeProgress(JSON.parse(localStorage.getItem(progressKey(user)) ?? 'null'));
  } catch {
    return { ...DEFAULT_PROGRESS };
  }
}

export function saveProgress(user: string, p: Progress) {
  try {
    const key=progressKey(user),value=JSON.stringify(p);if(localStorage.getItem(key)!==value)localStorage.setItem(key,value);
  } catch {
    /* ignora */
  }
}
