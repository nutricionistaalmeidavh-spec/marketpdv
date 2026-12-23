/**
 * Cupom não fiscal em texto (58 mm = 32 colunas, 80 mm = 48 colunas na fonte A)
 * e comandos ESC/POS: inicializar, negrito, alinhamento, corte e pulso de gaveta.
 * Portado de POSPDV server/hardware.js e server/peripherals/queue.js.
 */
import { check } from '../shared/rules.ts';

export type Paper = '58mm' | '80mm';
export const COLUMNS: Record<Paper, number> = { '58mm': 32, '80mm': 48 };

const ESC = 0x1b;
const GS = 0x1d;

export const CMD = {
  init: [ESC, 0x40],
  /** Página de código 860 (português) costuma faltar; usamos ASCII sem acento por compatibilidade. */
  boldOn: [ESC, 0x45, 1],
  boldOff: [ESC, 0x45, 0],
  alignLeft: [ESC, 0x61, 0],
  alignCenter: [ESC, 0x61, 1],
  doubleOn: [GS, 0x21, 0x11],
  doubleOff: [GS, 0x21, 0x00],
  feed3: [ESC, 0x64, 3],
  cut: [GS, 0x56, 0x42, 0x00],
} as const;

export interface DrawerPulse { pin: 0 | 1; on: number; off: number }
export const DEFAULT_DRAWER: DrawerPulse = { pin: 0, on: 25, off: 250 };

/** ESC p m t1 t2: abre a gaveta ligada à impressora (pino 2 = 0, pino 5 = 1); tempos em unidades de 2 ms. */
export function drawerPulse(p: DrawerPulse = DEFAULT_DRAWER): Uint8Array {
  check((p.pin === 0 || p.pin === 1) && Number.isInteger(p.on) && Number.isInteger(p.off) && p.on >= 1 && p.on <= 255 && p.off >= 1 && p.off <= 255, 'Pulso de gaveta inválido');
  return Uint8Array.from([ESC, 0x70, p.pin, p.on, p.off]);
}

/** Remove acentos e caracteres de controle (impressoras térmicas genéricas). */
export function toPrintable(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7e\n]/g, '?');
}

const brl = (c: number) => (c < 0 ? '-' : '') + (Math.abs(c) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Texto à esquerda e valor à direita na largura do papel. */
export function pair(left: string, right: string, cols: number): string {
  const space = cols - right.length - 1;
  const l = left.length > space ? left.slice(0, Math.max(0, space)) : left;
  return l + ' '.repeat(Math.max(1, cols - l.length - right.length)) + right;
}

export function wrap(text: string, cols: number): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    let line = raw;
    while (line.length > cols) {
      const cut = line.lastIndexOf(' ', cols);
      const at = cut > cols / 2 ? cut : cols;
      out.push(line.slice(0, at).trimEnd());
      line = line.slice(at).trimStart();
    }
    out.push(line);
  }
  return out;
}

export interface ReceiptData {
  store: { name: string; document?: string; address?: string };
  number: number;
  at: Date;
  operator: string;
  customer?: string;
  lines: { name: string; qty: number; unit: 'un' | 'kg'; price: number; total: number; discount?: number }[];
  subtotal: number;
  discount: number;
  promotions?: { name: string; discount: number }[];
  passedFees?: number;
  total: number;
  payments: { label: string; amount: number }[];
  change: number;
  installments?: number;
  fiadoDue?: string;
  footer?: string;
}

/** Layout do cupom não fiscal (texto puro, já na largura do papel). */
export function receiptText(r: ReceiptData, paper: Paper): string[] {
  const cols = COLUMNS[paper];
  const rule = '-'.repeat(cols);
  const center = (s: string) => wrap(s, cols).map((l) => ' '.repeat(Math.max(0, Math.floor((cols - l.length) / 2))) + l);
  const qty = (q: number, u: 'un' | 'kg') => (u === 'kg' ? (q / 1000).toFixed(3).replace('.', ',') + 'kg' : String(q / 1000) + 'un');
  const out = [
    ...center(r.store.name),
    ...(r.store.document ? center(r.store.document) : []),
    ...(r.store.address ? center(r.store.address) : []),
    rule,
    ...center('CUPOM NAO FISCAL'),
    pair(`Venda ${String(r.number).padStart(6, '0')}`, r.at.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }), cols),
    `Operador: ${r.operator}`,
    ...(r.customer ? [`Cliente: ${r.customer}`] : []),
    rule,
  ];
  r.lines.forEach((l, i) => {
    out.push(...wrap(`${String(i + 1).padStart(3, '0')} ${l.name}`, cols));
    out.push(pair(`    ${qty(l.qty, l.unit)} x ${brl(l.price)}`, brl(l.total), cols));
    if (l.discount) out.push(pair('    desconto', '-' + brl(l.discount), cols));
  });
  out.push(rule, pair('Subtotal', brl(r.subtotal), cols));
  for (const p of r.promotions ?? []) out.push(pair(`Promo ${p.name}`, '-' + brl(p.discount), cols));
  if (r.discount) out.push(pair('Desconto', '-' + brl(r.discount), cols));
  if (r.passedFees) out.push(pair('Acrescimo cartao', brl(r.passedFees), cols));
  out.push(pair('TOTAL R$', brl(r.total), cols), rule);
  for (const p of r.payments) out.push(pair(p.label, brl(p.amount), cols));
  if (r.installments && r.installments > 1) out.push(`Credito em ${r.installments}x`);
  if (r.change) out.push(pair('Troco', brl(r.change), cols));
  if (r.fiadoDue) out.push(`Fiado: vence em ${r.fiadoDue.split('-').reverse().join('/')}`);
  out.push(rule, ...center(r.footer ?? 'Obrigado pela preferencia!'), ...center('Documento sem valor fiscal'));
  return out.map(toPrintable);
}

/** Bytes ESC/POS do cupom; com `drawer`, abre a gaveta depois de imprimir. */
export function receiptBytes(lines: readonly string[], opts: { drawer?: DrawerPulse | null } = {}): Uint8Array {
  const text = new TextEncoder().encode(lines.map(toPrintable).join('\n') + '\n');
  const parts: number[][] = [[...CMD.init], [...CMD.alignLeft]];
  const out = [...parts.flat(), ...text, ...CMD.feed3, ...CMD.cut, ...(opts.drawer ? drawerPulse(opts.drawer) : [])];
  return Uint8Array.from(out);
}

/** QR Code pelo comando padrão GS ( k (modelo 2, correção M). Texto longo usa pontos menores para caber no papel. */
export function qrCode(text: string, paper: Paper): number[] {
  const data = [...new TextEncoder().encode(text)], size = Math.max(3, (paper === '58mm' ? 4 : 5) - (data.length > 250 ? 1 : 0)), n = data.length + 3;
  check(data.length > 0 && data.length <= 1000, 'QR Code inválido');
  return [GS, 0x28, 0x6b, 4, 0, 49, 65, 50, 0, GS, 0x28, 0x6b, 3, 0, 49, 67, size, GS, 0x28, 0x6b, 3, 0, 49, 69, 49, GS, 0x28, 0x6b, n & 255, n >> 8, 49, 80, 48, ...data, GS, 0x28, 0x6b, 3, 0, 49, 81, 48];
}
