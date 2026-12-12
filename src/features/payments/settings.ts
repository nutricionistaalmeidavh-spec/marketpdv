/**
 * Configurações de pagamento da loja (chave Pix, taxas e parcelas, prazo do fiado).
 * Ficam no navegador até a tela de Configurações gravar no servidor (P2).
 */
import { DEFAULT_FEES, type FeeConfig } from './checkout.ts';
import type { PixConfig } from './pix.ts';

const KEY = 'marketpdv:pagamentos:v1';

export interface PaymentSettings {
  pix: PixConfig | null;
  pixDynamic?: boolean;
  point?:boolean;
  acquirers?:string[];
  defaultAcquirer?:string;
  fees: FeeConfig;
  applyFees: boolean;
  fiadoDays: number;
}

export const DEFAULT_SETTINGS: PaymentSettings = {
  // Chave aleatória de demonstração: troque pela chave real da loja.
  pix: { type: 'random', key: '123e4567-e89b-42d3-a456-426614174000', name: 'MarketPDV Demo', city: 'Sao Paulo' },
  fees: { ...DEFAULT_FEES, creditPlans: [2, 3, 4, 5, 6].map((n) => ({ installments: n, bps: 0, fixed: 0, passed: false })) },
  applyFees: false,
  fiadoDays: 30,
};

export function loadPaymentSettings(): PaymentSettings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<PaymentSettings>) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}
