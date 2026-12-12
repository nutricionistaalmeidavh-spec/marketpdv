/**
 * Códigos de barras GTIN (EAN-8, EAN-13, GTIN-14) e etiquetas de balança (prefixo 2).
 * Portado de POSPDV src/barcode.js e server/peripherals/scale.js.
 */
import { check } from '../shared/rules.ts';

/** Dígito verificador GTIN para os dígitos sem o verificador. */
export function gtinCheckDigit(digits: string): number {
  let total = 0;
  for (let i = 0; i < digits.length; i++) {
    const n = Number(digits[digits.length - 1 - i]);
    total += i % 2 === 0 ? n * 3 : n;
  }
  return (10 - (total % 10)) % 10;
}

export function isValidGtin(code: string): boolean {
  return /^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(code) && gtinCheckDigit(code.slice(0, -1)) === Number(code.at(-1));
}

/** Monta um EAN-13 a partir de 12 dígitos. */
export function ean13(payload12: string): string {
  check(/^\d{12}$/.test(payload12), 'EAN-13 exige 12 dígitos antes do verificador');
  return payload12 + gtinCheckDigit(payload12);
}

export type ScaleLabelMode = 'weight' | 'price';

/**
 * Etiqueta de balança EAN-13 "2PPPPPVVVVVVC":
 * prefixo 2, código do produto (5 dígitos), valor (6 dígitos: gramas ou centavos), verificador.
 */
export function decodeScaleLabel(code: string, mode: ScaleLabelMode = 'weight'): { plu: string; grams?: number; cents?: number } {
  check(/^2\d{12}$/.test(code) && isValidGtin(code), 'Etiqueta de balança inválida');
  const plu = code.slice(1, 6);
  const value = Number(code.slice(6, 12));
  check(value > 0, 'Etiqueta sem valor');
  return mode === 'weight' ? { plu, grams: value } : { plu, cents: value };
}

export function encodeScaleLabel(plu: string, value: number): string {
  check(/^\d{1,5}$/.test(plu) && Number.isSafeInteger(value) && value > 0 && value <= 999_999, 'Dados da etiqueta inválidos');
  return ean13('2' + plu.padStart(5, '0') + String(value).padStart(6, '0'));
}

export const isScaleLabel = (code: string) => /^2\d{12}$/.test(code);
