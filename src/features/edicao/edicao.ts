/** Edição da loja: muda ramo, cores e módulos visíveis. As regras de venda são as mesmas. */
import { check, isText } from '../shared/rules.ts';
import { isNiche, type NicheId } from './ramos.ts';

export const EDITIONS = {
  mercado: { label: 'Mercado e Conveniência', services: false },
  servicos: { label: 'Loja e Serviços', services: true },
} as const;
export type EditionId = keyof typeof EDITIONS;
export interface StoreProfile { edition: EditionId; name: string; /** Ramo da edição Loja e Serviços. */ niche?: NicheId }
export const DEFAULT_STORE: StoreProfile = { edition: 'mercado', name: 'MarketPDV' };

export function validateStore(v: unknown): StoreProfile {
  const d = (v ?? {}) as Record<string, unknown>;
  check(typeof d.edition === 'string' && Object.hasOwn(EDITIONS, d.edition), 'Escolha a edição da loja');
  const name = typeof d.name === 'string' ? d.name.trim() : '';
  check(isText(name, 60), 'Informe o nome da loja (até 60 letras)');
  check(d.niche == null || d.niche === '' || isNiche(d.niche), 'Escolha o ramo da loja');
  return { edition: d.edition as EditionId, name, ...(d.edition === 'servicos' && isNiche(d.niche) ? { niche: d.niche } : {}) };
}
