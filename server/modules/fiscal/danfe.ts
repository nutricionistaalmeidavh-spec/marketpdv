// NFC-e na impressora de cupom. Os dados legais (chave, endereço de consulta, QR Code) saem do XML assinado.
import { CMD, COLUMNS, pair, qrCode, toPrintable, wrap, type Paper } from '../../../src/features/peripherals/escpos.ts';
import { localStamp } from './nota.ts';
import type { Job } from './repo.ts';

const value = (xml: string, tag: string) => (new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([^<\\]]+)`).exec(xml)?.[1] ?? '').replace(/&amp;/g, '&');
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
const PAY: Record<string, string> = { dinheiro: 'Dinheiro', credito: 'Cartao de credito', debito: 'Cartao de debito', pix: 'Pix', fiado: 'Credito da loja', adiantamento: 'Sinal recebido antes' };
export function danfeBytes(j: Job, xml: string, paper: Paper): Uint8Array {
  const cols = COLUMNS[paper], d = j.ref.doc, i = d.issuer, rule = '-'.repeat(cols), text = (lines: string[]) => [...new TextEncoder().encode(lines.flatMap((l) => wrap(toPrintable(l), cols)).join('\n') + '\n')];
  const test = j.env === 'homologacao' ? ['EMITIDA EM HOMOLOGACAO', 'SEM VALOR FISCAL'] : [], off = j.offline && j.status !== 'autorizada' ? ['EMITIDA EM CONTINGENCIA', 'Pendente de autorizacao'] : [];
  const cnpj = i.cnpj.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  const body: string[] = [rule];
  d.items.forEach((x, n) => { body.push(`${String(n + 1).padStart(3, '0')} ${x.code} ${x.name}`, pair(`    ${(x.qty / 1000).toLocaleString('pt-BR')} ${x.unit.toUpperCase()} x ${brl(x.unitPrice)}`, brl(x.total), cols)); if (x.discount) body.push(pair('    desconto', '-' + brl(x.discount), cols)); });
  body.push(rule, pair('Qtd. total de itens', String(d.items.length), cols), pair('Valor total R$', brl(d.gross), cols)); if (d.discount) body.push(pair('Desconto R$', '-' + brl(d.discount), cols));
  body.push(pair('VALOR A PAGAR R$', brl(d.total), cols), ...d.payments.map((p) => pair(PAY[p.method] ?? 'Outros', brl(p.amount), cols)), rule);
  const foot = [d.recipient ? `CONSUMIDOR ${d.recipient.doc.length === 11 ? 'CPF' : 'CNPJ'} ${d.recipient.doc}` : 'CONSUMIDOR NAO IDENTIFICADO', `NFC-e ${String(j.number).padStart(9, '0')} Serie ${String(j.series).padStart(3, '0')}`, localStamp(d.at, i.uf), ...(j.protocol ? [`Protocolo ${j.protocol}`] : []), ...off, ...test, d.info];
  return Uint8Array.from([...CMD.init, ...CMD.alignCenter, ...CMD.boldOn, ...text([i.tradeName || i.name]), ...CMD.boldOff, ...text([i.name, `CNPJ ${cnpj}`, `${i.street}, ${i.number}, ${i.district}, ${i.city} ${i.uf}`, 'Documento Auxiliar da Nota Fiscal de Consumidor Eletronica', ...off, ...test]), ...CMD.alignLeft, ...text(body),
    ...CMD.alignCenter, ...text(['Consulte pela chave de acesso em', value(xml, 'urlChave'), j.key.replace(/(\d{4})(?=\d)/g, '$1 ')]), ...qrCode(value(xml, 'qrCode'), paper), ...text(foot), ...CMD.feed3, ...CMD.cut]);
}
