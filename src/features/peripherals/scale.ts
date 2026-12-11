/**
 * Leitura de balança serial (Toledo, Filizola, genérica): interpreta o quadro e só aceita
 * o peso quando duas leituras estáveis seguidas coincidem (tolerância em gramas).
 * Portado de POSPDV server/peripherals/scale.js.
 */
import { check } from '../shared/rules.ts';

export const SCALE_PROTOCOLS = ['toledo', 'filizola', 'generica'] as const;
export type ScaleProtocol = (typeof SCALE_PROTOCOLS)[number];

export interface ScaleFrame { stable: boolean; status: 'ok' | 'empty' | 'unstable' | 'negative' | 'overload'; grams: number }

/** Comando de solicitação de peso (ENQ) usado por Toledo e Filizola no modo "pedido". */
export const REQUEST_WEIGHT = Uint8Array.from([0x05]);

export function parseScaleFrame(raw: string, protocol: ScaleProtocol = 'generica', divisor: 1 | 10 | 100 | 1000 = 1000): ScaleFrame {
  check(typeof raw === 'string' && raw.length <= 256 && SCALE_PROTOCOLS.includes(protocol), 'Quadro ou configuração da balança inválidos');
  let payload = raw.replace(/^[\x02\x05]+/, '').replace(/[\x03\r\n]+$/, '').trim();
  let div: number = divisor;
  // Toledo Prix (protocolo P03): STX + status + 6 dígitos; bit 3 do byte seguinte = 2 casas.
  if (protocol === 'toledo' && raw.length > 20 && /^\d{6}$/.test(raw.slice(2, 8))) {
    payload = raw.slice(2, 8);
    div = raw.charCodeAt(8) & 8 ? 100 : 1000;
  }
  if (!payload) return { stable: false, status: 'empty', grams: 0 };
  const up = payload.toUpperCase();
  if (/^(?:I|US|UNSTABLE|N|NEG|S|OL|OVERLOAD)(?:$|[\s,])/.test(up) || up.includes('?') || up.startsWith('-'))
    return {
      stable: false,
      status: /^(N|NEG|-)/.test(up) ? 'negative' : /^(S|OL|OVERLOAD)/.test(up) ? 'overload' : 'unstable',
      grams: 0,
    };
  payload = payload.replace(/^ST[,:]\s*(?:GS[,:]\s*)?/i, '');
  const m = payload.match(/^(\+?\d{1,9}(?:[.,]\d{1,3})?)\s*(kg|g)?$/i);
  check(m, 'Quadro de peso não reconhecido');
  const v = Number(m[1].replace(',', '.'));
  const g = m[2]?.toLowerCase() === 'g' ? v : m[2] || /[.,]/.test(m[1]) ? v * 1000 : (v * 1000) / div;
  if (!Number.isSafeInteger(Math.round(g)) || g <= 0 || g > 1_000_000) return { stable: false, status: 'empty', grams: 0 };
  return { stable: true, status: 'ok', grams: Math.round(g) };
}

/** Retorna o quadro só na segunda leitura estável dentro da tolerância. */
export function stableCapture(tolerance = 2) {
  let last: number | null = null;
  return (frame: ScaleFrame | null): ScaleFrame | null => {
    if (!frame?.stable || frame.grams <= 0) {
      last = null;
      return null;
    }
    const ok = last !== null && Math.abs(last - frame.grams) <= tolerance;
    last = frame.grams;
    return ok ? frame : null;
  };
}
