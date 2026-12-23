// Regras da nota fiscal, iguais na tela e no servidor. Aqui nada é adivinhado: código de imposto
// vem do perfil conferido pela contabilidade, e o que não é suportado é recusado com o motivo.
import { allocateCents, check, isInt } from '../shared/rules.ts';

export type FiscalKind = 'nfce' | 'nfe' | 'nfse';
export type FiscalEnv = 'homologacao' | 'producao';
export const KINDS: readonly FiscalKind[] = ['nfce', 'nfe', 'nfse'];
export const KIND_LABEL: Record<FiscalKind, string> = { nfce: 'NFC-e', nfe: 'NF-e', nfse: 'NFS-e' };
export const KIND_HELP: Record<FiscalKind, string> = { nfce: 'Produto, venda no balcão', nfe: 'Produto, com os dados do cliente', nfse: 'Serviço, pelo padrão nacional' };

export type FiscalStatus = 'pronta' | 'enviando' | 'contingencia' | 'autorizada' | 'rejeitada' | 'cancelando' | 'cancelada' | 'inutilizando' | 'inutilizada';
export const STATUS_LABEL: Record<FiscalStatus, string> = { pronta: 'Na fila', enviando: 'Aguardando resposta', contingencia: 'Emitida sem internet', autorizada: 'Autorizada', rejeitada: 'Recusada', cancelando: 'Cancelando', cancelada: 'Cancelada', inutilizando: 'Inutilizando', inutilizada: 'Número inutilizado' };
/** Ainda não terminou: a fila vai mexer nela. */
export const isOpen = (s: FiscalStatus) => ['pronta', 'enviando', 'contingencia', 'cancelando', 'inutilizando'].includes(s);

export const UF_CODES = { RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29, MG: 31, ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53 } as const;
export type Uf = keyof typeof UF_CODES;
export const ufOffset = (uf: string) => (uf === 'AC' ? -5 : ['AM', 'MT', 'MS', 'RO', 'RR'].includes(uf) ? -4 : -3);
/** Estados em que a regra da NFC-e sem internet foi conferida na página da SEFAZ. RN exige série própria e ficou de fora. */
export const OFFLINE_UFS: readonly string[] = ['AC', 'AL', 'AM', 'DF', 'GO', 'MG', 'MT', 'PB', 'PE', 'PR', 'RS', 'SP'];

export interface Address { street: string; number: string; complement: string; district: string; cityCode: string; city: string; uf: string; zip: string }
export interface Issuer extends Address { cnpj: string; name: string; tradeName: string; ie: string; im: string; phone: string; crt: '1' | '2' | '3' | '4' }
export const CRT_LABEL: Record<Issuer['crt'], string> = { 1: 'Simples Nacional', 2: 'Simples, acima do sublimite', 3: 'Regime normal', 4: 'MEI' };
export interface Recipient extends Address { doc: string; name: string; ie: string; email: string }

/** Porcentagem em décimos de milésimo: 18,00% = 180000. */
export type Rate = number;
export const parseRate = (v: string): Rate => { const s = v.trim().replace('%', '').replace(',', '.'); if (!s) return 0; check(/^\d{1,3}(\.\d{1,4})?$/.test(s) && Number(s) <= 100, 'Porcentagem inválida: ' + v); return Math.round(Number(s) * 10_000); };
export const showRate = (r: Rate) => (r ? (r / 10_000).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) : '');
export const rateText = (r: Rate) => (r / 10_000).toFixed(4);
export const applyRate = (base: number, r: Rate) => Number((BigInt(base) * BigInt(r) + 500_000n) / 1_000_000n);

export interface IbsCbs { cst: string; cClass: string; ibsUf: Rate; ibsMun: Rate; cbs: Rate }
export interface TaxProfile {
  id: string; name: string; kind: 'produto' | 'servico';
  /** Produto. */
  cfop: string; origin: string; icms: string; icmsRate: Rate; icmsReduction: Rate; pis: string; pisRate: Rate; cofins: string; cofinsRate: Rate;
  /** Serviço: código de tributação nacional (6 números), NBS, ISS. */
  service: string; cityService: string; nbs: string; issRetained: boolean; issRate: Rate; totalTax: Rate; indOp: string;
  ibscbs: IbsCbs | null;
  /** Quem conferiu, na contabilidade, e quando. */
  reviewedBy: string; reviewedAt: string;
}
export interface ProductTax { productId: string; profileId: string; ncm: string; cest: string }

const str = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim() : '');
export const digits = (v: unknown) => (typeof v === 'string' ? v.replace(/\D/g, '') : '');
const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;

function checkDigits(d: string, weights: number[]): number { const n = [...d].slice(0, weights.length).reduce((t, c, i) => t + Number(c) * weights[i], 0) % 11; return n < 2 ? 0 : 11 - n; }
export function cnpjValid(d: string): boolean {
  if (!/^\d{14}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
  const w = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  return checkDigits(d, w) === Number(d[12]) && checkDigits(d, [6, ...w]) === Number(d[13]);
}
export function cpfOk(d: string): boolean {
  if (!/^\d{11}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
  const at = (n: number) => { const s = [...d].slice(0, n).reduce((t, c, i) => t + Number(c) * (n + 1 - i), 0) * 10 % 11; return s === 10 ? 0 : s; };
  return at(9) === Number(d[9]) && at(10) === Number(d[10]);
}
export const docValid = (d: string) => cpfOk(d) || cnpjValid(d);

export function validateAddress(v: unknown, who: string): Address {
  const d = obj(v), a: Address = { street: str(d.street), number: str(d.number) || 'S/N', complement: str(d.complement), district: str(d.district), cityCode: digits(d.cityCode), city: str(d.city), uf: str(d.uf).toUpperCase(), zip: digits(d.zip) };
  check(a.street.length >= 2 && a.street.length <= 60, `Informe a rua ${who}`);
  check(a.number.length <= 60 && a.complement.length <= 60, `Número ou complemento longo demais ${who}`);
  check(a.district.length >= 2 && a.district.length <= 60, `Informe o bairro ${who}`);
  check(a.city.length >= 2 && a.city.length <= 60 && Object.hasOwn(UF_CODES, a.uf), `Informe a cidade e o estado ${who}`);
  check(/^\d{7}$/.test(a.cityCode) && a.cityCode.startsWith(String(UF_CODES[a.uf as Uf])), `O código IBGE da cidade ${who} não confere com o estado. Busque pelo CEP`);
  check(/^\d{8}$/.test(a.zip), `Informe o CEP ${who}`);
  return a;
}
export function validateIssuer(v: unknown): Issuer {
  const d = obj(v), a = validateAddress(d, 'da empresa');
  const i: Issuer = { ...a, cnpj: digits(d.cnpj), name: str(d.name), tradeName: str(d.tradeName), ie: digits(d.ie), im: str(d.im), phone: digits(d.phone), crt: String(d.crt) as Issuer['crt'] };
  check(cnpjValid(i.cnpj), 'CNPJ da empresa inválido');
  check(i.name.length >= 2 && i.name.length <= 60, 'Informe a razão social (até 60 letras)');
  check(i.tradeName.length <= 60 && i.im.length <= 15 && i.ie.length <= 14, 'Nome fantasia ou inscrição longa demais');
  check(Object.hasOwn(CRT_LABEL, i.crt), 'Escolha o regime da empresa');
  return i;
}
/** NFC-e aceita sem cliente ou só com CPF/CNPJ; NF-e e NFS-e pedem o cadastro. */
export function validateRecipient(kind: FiscalKind, v: unknown): Recipient | null {
  const d = obj(v), doc = digits(d.doc), name = str(d.name), blank: Address = { street: '', number: '', complement: '', district: '', cityCode: '', city: '', uf: '', zip: '' };
  if (kind === 'nfce' && !doc) return null;
  check(docValid(doc), doc ? 'CPF ou CNPJ do cliente inválido' : `${KIND_LABEL[kind]} exige o CPF ou CNPJ do cliente`);
  if (kind === 'nfce') return { ...blank, doc, name: name.slice(0, 60), ie: '', email: '' };
  check(name.length >= 2 && name.length <= (kind === 'nfe' ? 60 : 150), 'Informe o nome do cliente');
  const email = str(d.email); check(!email || /^\S+@\S+\.\S+$/.test(email) && email.length <= 60, 'E-mail do cliente inválido');
  return { ...validateAddress(d, 'do cliente'), doc, name, ie: digits(d.ie), email };
}

/** Tratamentos de ICMS que o programa sabe montar. O resto é recusado em vez de aproximado. */
export const CSOSN: Record<string, string> = { 102: 'Simples, sem crédito', 103: 'Simples, isento na faixa', 300: 'Imune', 400: 'Não tributada pelo Simples', 500: 'ICMS já pago antes (ST)' };
export const CST_ICMS: Record<string, string> = { '00': 'Tributada integral', 20: 'Com redução de base', 40: 'Isenta', 41: 'Não tributada', 50: 'Suspensa', 60: 'ICMS já pago antes (ST)' };
export const CST_PIS: Record<string, string> = { '01': 'Tributável, alíquota básica', '04': 'Monofásica, alíquota zero', '05': 'Substituição tributária', '06': 'Alíquota zero', '07': 'Isenta', '08': 'Sem incidência', '09': 'Com suspensão', 49: 'Outras saídas' };
export const usesCsosn = (crt: Issuer['crt']) => crt === '1' || crt === '4';
export const icmsOptions = (crt: Issuer['crt']) => (usesCsosn(crt) ? CSOSN : CST_ICMS);
const ST = ['500', '60'];

export function validateProfile(v: unknown, crt: Issuer['crt'], today: string): TaxProfile {
  const d = obj(v), rate = (k: string) => { const n = d[k] ?? 0; check(isInt(n, 0) && (n as number) <= 1_000_000, 'Porcentagem inválida'); return n as number; };
  const i = d.ibscbs ? obj(d.ibscbs) : null, ir = (k: string) => { const n = i![k] ?? 0; check(isInt(n, 0) && (n as number) <= 1_000_000, 'Alíquota de IBS/CBS inválida'); return n as number; };
  const p: TaxProfile = {
    id: str(d.id), name: str(d.name), kind: d.kind === 'servico' ? 'servico' : 'produto', cfop: digits(d.cfop), origin: str(d.origin) || '0', icms: digits(d.icms), icmsRate: rate('icmsRate'), icmsReduction: rate('icmsReduction'),
    pis: digits(d.pis), pisRate: rate('pisRate'), cofins: digits(d.cofins), cofinsRate: rate('cofinsRate'), service: digits(d.service), cityService: digits(d.cityService), nbs: digits(d.nbs), issRetained: d.issRetained === true, issRate: rate('issRate'), totalTax: rate('totalTax'), indOp: digits(d.indOp),
    ibscbs: i ? { cst: digits(i.cst), cClass: digits(i.cClass), ibsUf: ir('ibsUf'), ibsMun: ir('ibsMun'), cbs: ir('cbs') } : null, reviewedBy: str(d.reviewedBy), reviewedAt: today,
  };
  check(p.id && p.id.length <= 64, 'Perfil inválido');
  check(p.name.length >= 2 && p.name.length <= 60, 'Dê um nome ao perfil');
  check(p.reviewedBy.length >= 3 && p.reviewedBy.length <= 80, 'Informe quem conferiu os códigos na contabilidade');
  if (p.ibscbs) {
    check(p.ibscbs.cst === '000', 'Por enquanto só o CST 000 de IBS/CBS é montado. Deixe em branco nos outros casos');
    check(/^\d{6}$/.test(p.ibscbs.cClass), 'A classificação de IBS/CBS tem 6 números');
  }
  if (p.kind === 'servico') {
    check(/^\d{6}$/.test(p.service), 'O código de tributação nacional do serviço tem 6 números');
    check(!p.cityService || /^\d{3}$/.test(p.cityService), 'O código municipal do serviço tem 3 números');
    check(!p.nbs || /^\d{9}$/.test(p.nbs), 'O código NBS tem 9 números');
    check(!p.ibscbs || /^\d{6}$/.test(p.indOp), 'Com IBS/CBS, informe o indicador da operação (6 números)');
    return p;
  }
  check(['5102', '5405', '5101'].includes(p.cfop), 'CFOP não suportado. Use 5102, 5101 ou 5405 (venda dentro do estado)');
  check(/^[0-8]$/.test(p.origin), 'Origem do produto inválida');
  check(Object.hasOwn(icmsOptions(crt), p.icms), `${usesCsosn(crt) ? 'CSOSN' : 'CST do ICMS'} não serve para o regime da empresa`);
  check(crt !== '4' || ['102', '300', '400'].includes(p.icms), 'MEI usa CSOSN 102, 300 ou 400');
  check((p.cfop === '5405') === ST.includes(p.icms), 'CFOP 5405 anda junto com ICMS já pago antes (CSOSN 500 ou CST 60)');
  if (['00', '20'].includes(p.icms)) check(p.icmsRate > 0, 'Informe a alíquota do ICMS');
  if (p.icms === '20') check(p.icmsReduction > 0, 'Informe a redução da base do ICMS');
  check(Object.hasOwn(CST_PIS, p.pis) && Object.hasOwn(CST_PIS, p.cofins), 'Escolha o CST de PIS e de COFINS');
  check((p.pis !== '01' || p.pisRate > 0) && (p.cofins !== '01' || p.cofinsRate > 0), 'Informe a alíquota de PIS e COFINS');
  return p;
}
export function validateProductTax(v: unknown, profile: TaxProfile): ProductTax {
  const d = obj(v), t: ProductTax = { productId: str(d.productId), profileId: profile.id, ncm: digits(d.ncm), cest: digits(d.cest) };
  if (profile.kind === 'servico') return { ...t, ncm: '', cest: '' };
  check(/^\d{8}$/.test(t.ncm) && t.ncm !== '00000000', 'O NCM tem 8 números');
  check(!t.cest || /^\d{7}$/.test(t.cest), 'O CEST tem 7 números');
  check(!ST.includes(profile.icms) || t.cest, 'Produto com ICMS já pago antes (ST) precisa do CEST');
  return t;
}

// ---------------- Da venda para as notas ----------------
export interface SoldItem { productId: string; code: string; ean: string | null; name: string; unit: string; service: boolean; unitPrice: number; qty: number; total: number }
export interface NoteItem extends SoldItem { discount: number; net: number; ncm: string; cest: string; profile: TaxProfile }
export interface NotePayment { method: string; amount: number }
/** Uma nota que a venda pede: os produtos juntos, e os serviços separados por código. */
export interface NotePart { part: string; goods: boolean; items: NoteItem[]; gross: number; discount: number; total: number; payments: NotePayment[] }
export interface SalePlan { parts: NotePart[]; /** Falta cadastro para emitir. */ missing: { productId: string; name: string }[] }

/** Separa produto de serviço e reparte desconto e pagamentos, sempre fechando em centavos. */
export function planNotes(sale: { items: SoldItem[]; discount: number; payments: NotePayment[]; change: number }, taxes: ReadonlyMap<string, ProductTax>, profiles: ReadonlyMap<string, TaxProfile>): SalePlan {
  const off = sale.discount ? allocateCents(sale.items.map((i) => i.total), sale.discount) : sale.items.map(() => 0), missing: SalePlan['missing'] = [], groups = new Map<string, NoteItem[]>();
  sale.items.forEach((i, n) => {
    const tax = taxes.get(i.productId), profile = tax && profiles.get(tax.profileId);
    if (!tax || !profile || (profile.kind === 'servico') !== i.service) { missing.push({ productId: i.productId, name: i.name }); return; }
    const key = i.service ? 'servico:' + profile.id : 'produtos', item: NoteItem = { ...i, discount: off[n], net: i.total - off[n], ncm: tax.ncm, cest: tax.cest, profile };
    groups.set(key, [...(groups.get(key) ?? []), item]);
  });
  // O troco sai do dinheiro; a nota mostra só o que ficou com a loja.
  let change = sale.change; const left = sale.payments.map((p) => { const take = p.method === 'dinheiro' ? Math.min(change, p.amount) : 0; change -= take; return { method: p.method, amount: p.amount - take }; });
  const parts = [...groups].sort(([a], [b]) => Number(b === 'produtos') - Number(a === 'produtos')).map(([part, items]): NotePart => {
    const gross = items.reduce((n, i) => n + i.total, 0), discount = items.reduce((n, i) => n + i.discount, 0), total = gross - discount, payments: NotePayment[] = [];
    let need = total;
    for (const p of left) { const take = Math.min(need, p.amount); if (take > 0) { payments.push({ method: p.method, amount: take }); p.amount -= take; need -= take; } }
    return { part, goods: part === 'produtos', items, gross, discount, total, payments };
  });
  return { parts: parts.filter((p) => p.total > 0), missing };
}

export interface FiscalSettings { issuer: Issuer | null; env: FiscalEnv; kinds: Record<FiscalKind, boolean>; series: Record<FiscalKind, number>; offline: boolean; ask: boolean; cscId: string }
export const DEFAULT_FISCAL: FiscalSettings = { issuer: null, env: 'homologacao', kinds: { nfce: true, nfe: false, nfse: false }, series: { nfce: 1, nfe: 1, nfse: 1 }, offline: false, ask: true, cscId: '' };
export interface CertInfo { cnpj: string; name: string; until: string }

export interface FiscalDoc { id: string; kind: FiscalKind; env: FiscalEnv; series: number; number: number; status: FiscalStatus; saleId: string; saleNumber: number; orderNumber: number | null; part: string; customer: string; total: number; key: string; protocol: string; cityNumber: string; reason: string; offline: boolean; hasXml: boolean; createdAt: number; authorizedAt: number | null }
/** Dados que a tela de emissão precisa para uma venda. */
export interface SaleFiscal { ready: boolean; blockers: string[]; env: FiscalEnv; kinds: Record<FiscalKind, boolean>; missing: SalePlan['missing']; parts: { part: string; goods: boolean; total: number; items: number; kind: FiscalKind; doc: FiscalDoc | null }[]; customer: string; recipient: Recipient | null }
export const reasonOk = (v: unknown): string => { const s = str(v); check(s.length >= 15 && s.length <= 255, 'Explique o motivo com pelo menos 15 letras'); return s; };
