/**
 * BR Code Pix (EMV-QRCPS-MPM). Estático portado de POSPDV src/pix.js; dinâmico (QR com
 * location do PSP, uso único) acrescentado aqui.
 */
const invalid = (): never => {
  throw new Error('Chave Pix inválida para o tipo selecionado.');
};

export type PixKeyType = 'cpf' | 'cnpj' | 'phone' | 'email' | 'random';
export interface PixConfig {
  type: PixKeyType;
  key: string;
  name: string;
  city: string;
}

function cpfValid(s: string) {
  if (!/^\d{11}$/.test(s) || /^(\d)\1+$/.test(s)) return false;
  for (let n = 9; n <= 10; n++) {
    const sum = [...s.slice(0, n)].reduce((a, c, i) => a + Number(c) * (n + 1 - i), 0);
    if (Number(s[n]) !== ((sum * 10) % 11) % 10) return false;
  }
  return true;
}
/** Aceita o CNPJ alfanumérico (2026): letras valem código ASCII − 48. */
function cnpjValid(s: string) {
  if (!/^[A-Z0-9]{12}\d{2}$/.test(s) || /^(\d)\1+$/.test(s)) return false;
  for (let n = 12; n <= 13; n++) {
    const weights = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = [...s.slice(0, n)].reduce((a, c, i) => a + (c.charCodeAt(0) - 48) * weights[i], 0);
    const rest = sum % 11;
    if (Number(s[n]) !== (rest < 2 ? 0 : 11 - rest)) return false;
  }
  return true;
}
function merchant(value: unknown, max: number, label: string) {
  const text = String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 $%*+\-./:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || text.length > max) throw new Error(`${label} deve ter de 1 a ${max} caracteres após normalização.`);
  return text;
}

export function normalizePixConfig(input: unknown): PixConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Configuração Pix inválida.');
  const i = input as Record<string, unknown>;
  const type = i.type as PixKeyType;
  let key = typeof i.key === 'string' ? i.key.trim() : '';
  if (type === 'cpf') {
    key = key.replace(/[.\-\s]/g, '');
    if (!cpfValid(key)) invalid();
  } else if (type === 'cnpj') {
    key = key.toUpperCase().replace(/[./\-\s]/g, '');
    if (!cnpjValid(key)) invalid();
  } else if (type === 'phone') {
    key = key.replace(/[\s().\-]/g, '');
    if (/^\d{10,11}$/.test(key)) key = '+55' + key;
    if (!/^\+[1-9]\d{7,14}$/.test(key)) invalid();
  } else if (type === 'email') {
    key = key.toLowerCase();
    if (key.length > 77 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(key)) invalid();
  } else if (type === 'random') {
    key = key.toLowerCase();
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(key)) invalid();
  } else invalid();
  return { type, key, name: merchant(i.name, 25, 'Nome do recebedor'), city: merchant(i.city, 15, 'Cidade') };
}

function tlv(id: string, value: string) {
  if (value.length > 99) throw new Error('Campo Pix excede o limite do BR Code.');
  return id + String(value.length).padStart(2, '0') + value;
}

export function crc16(value: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(value)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function formatAmount(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 999_999_999_999) throw new Error('Valor Pix inválido.');
  return Math.floor(cents / 100) + '.' + String(cents % 100).padStart(2, '0');
}

/** Pix estático: chave da loja + valor. Confirmação manual pelo operador. */
export function buildStaticPix(config: PixConfig, amountCents: number, txid = '***'): string {
  const pix = normalizePixConfig(config);
  if (txid !== '***' && !/^[A-Za-z0-9]{1,25}$/.test(txid)) throw new Error('Identificador Pix inválido.');
  const payload =
    tlv('00', '01') +
    tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', pix.key)) +
    tlv('52', '0000') +
    tlv('53', '986') +
    tlv('54', formatAmount(amountCents)) +
    tlv('58', 'BR') +
    tlv('59', pix.name) +
    tlv('60', pix.city) +
    tlv('62', tlv('05', txid)) +
    '6304';
  return payload + crc16(payload);
}

/**
 * Pix dinâmico: o QR aponta para a cobrança no PSP (campo 26.25, sem "https://"),
 * é de uso único (01 = 12) e o banco confirma o pagamento por webhook ou consulta.
 */
export function buildDynamicPix(location: string, merchantName: string, merchantCity: string): string {
  const loc = String(location ?? '').replace(/^https:\/\//i, '');
  if (!/^[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?::\d+)?\/[\x21-\x7e]+$/.test(loc) || loc.length > 77) throw new Error('Location Pix inválida.');
  const payload =
    tlv('00', '01') +
    tlv('01', '12') +
    tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('25', loc)) +
    tlv('52', '0000') +
    tlv('53', '986') +
    tlv('58', 'BR') +
    tlv('59', merchant(merchantName, 25, 'Nome do recebedor')) +
    tlv('60', merchant(merchantCity, 15, 'Cidade')) +
    tlv('62', tlv('05', '***')) +
    '6304';
  return payload + crc16(payload);
}

/** Lê um BR Code em TLV e confere o CRC. Usado nos testes e para validar payload vindo do PSP. */
export function parseBrCode(code: string): Map<string, string> {
  if (code.length < 8 || crc16(code.slice(0, -4)) !== code.slice(-4)) throw new Error('CRC do BR Code inválido');
  const out = new Map<string, string>();
  let i = 0;
  while (i < code.length) {
    const id = code.slice(i, i + 2);
    const len = Number(code.slice(i + 2, i + 4));
    if (!Number.isInteger(len)) throw new Error('BR Code malformado');
    out.set(id, code.slice(i + 4, i + 4 + len));
    i += 4 + len;
  }
  return out;
}
