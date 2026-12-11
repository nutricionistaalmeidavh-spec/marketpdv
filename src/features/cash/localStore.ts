/**
 * Persistência local (localStorage) do turno e das configurações de pagamento enquanto a tela
 * ainda não fala com o servidor local. As mesmas regras puras rodam no servidor (server/commands/operacao.ts).
 */
import { emptyCashBook, type CashBook } from './shift.ts';
import { DEFAULT_FEES, type FeeConfig } from '../payments/checkout.ts';
import type { PixConfig } from '../payments/pix.ts';

const CASH_KEY = 'marketpdv:turno:v1';
const SETTINGS_KEY = 'marketpdv:pagamentos:v1';

export interface PaymentSettings {
  pix: PixConfig | null;
  fees: FeeConfig;
  applyFees: boolean;
  /** Dias padrão de vencimento do fiado. */
  fiadoDays: number;
}

export const DEFAULT_SETTINGS: PaymentSettings = {
  pix: { type: 'random', key: '123e4567-e89b-42d3-a456-426614174000', name: 'MarketPDV Demo', city: 'Sao Paulo' },
  fees: { ...DEFAULT_FEES, creditPlans: [2, 3, 4, 5, 6].map((n) => ({ installments: n, bps: 0, fixed: 0, passed: false })) },
  applyFees: false,
  fiadoDays: 30,
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? ({ ...fallback, ...JSON.parse(raw) } as T) : fallback;
  } catch {
    return fallback;
  }
}

export const loadCash = (): CashBook => read(CASH_KEY, emptyCashBook());
export const saveCash = (b: CashBook) => localStorage.setItem(CASH_KEY, JSON.stringify(b));
export const loadPaymentSettings = (): PaymentSettings => read(SETTINGS_KEY, DEFAULT_SETTINGS);
