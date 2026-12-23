// Monta o pedido da nota no formato que a ACBrLib lê. Só texto: nenhum valor é calculado fora daqui e do perfil.
import { applyRate, rateText, ufOffset, UF_CODES, usesCsosn, type FiscalEnv, type FiscalKind, type Issuer, type NoteItem, type NotePayment, type Recipient, type Uf } from '../../../src/features/fiscal/fiscal.ts';

/** Retrato guardado em fiscal_documents.doc. */
export interface NoteDoc { issuer: Issuer; recipient: Recipient | null; items: NoteItem[]; gross: number; discount: number; total: number; payments: NotePayment[]; pixDynamic: boolean; at: number; code: string; info: string; offline: { at: number; reason: string } | null }
export interface NoteRef { kind: FiscalKind; env: FiscalEnv; series: number; number: number; doc: NoteDoc }

const money = (c: number) => (c / 100).toFixed(2);
type Fields = Record<string, string | number | null | undefined>;
class Ini {
  private out: string[] = [];
  add(section: string, fields: Fields) {
    this.out.push(`[${section}]`);
    // Quebra de linha criaria campo novo dentro do arquivo: vira espaço.
    for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null && v !== '') this.out.push(`${k}=${String(v).replace(/[\u0000-\u001f]+/g, ' ').trim()}`);
    this.out.push('');
  }
  toString() { return this.out.join('\n'); }
}
/** Hora do relógio no estado da empresa, sem depender do fuso configurado no Windows. */
export function localStamp(at: number, uf: string): string {
  const d = new Date(at + ufOffset(uf) * 3600_000), p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}
export const zoneText = (uf: string) => `-0${-ufOffset(uf)}:00`;

const PAY: Record<string, string> = { dinheiro: '01', credito: '03', debito: '04', fiado: '05', pix: '20', adiantamento: '99' };

export function goodsIni({ kind, env, series, number, doc }: NoteRef): string {
  const ini = new Ini(), i = doc.issuer, r = doc.recipient, nfce = kind === 'nfce';
  ini.add('infNFe', { versao: '4.00' });
  ini.add('Identificacao', { cUF: UF_CODES[i.uf as Uf], cNF: doc.code, natOp: 'VENDA DE MERCADORIA', mod: nfce ? 65 : 55, serie: series, nNF: number, dhEmi: localStamp(doc.at, i.uf), tpNF: 1, idDest: 1, cMunFG: i.cityCode, tpImp: nfce ? 4 : 1, tpEmis: doc.offline ? 9 : 1, tpAmb: env === 'producao' ? 1 : 2, finNFe: 1, indFinal: 1, indPres: 1, procEmi: 0, verProc: 'MarketPDV', ...(doc.offline && { dhCont: localStamp(doc.offline.at, i.uf), xJust: doc.offline.reason }) });
  ini.add('Emitente', { CNPJCPF: i.cnpj, xNome: i.name, xFant: i.tradeName, IE: i.ie, IM: i.im, CRT: i.crt, xLgr: i.street, nro: i.number, xCpl: i.complement, xBairro: i.district, cMun: i.cityCode, xMun: i.city, UF: i.uf, CEP: i.zip, cPais: 1058, xPais: 'BRASIL', Fone: i.phone });
  // Sem inscrição estadual o cliente é não contribuinte (9).
  ini.add('Destinatario', r ? { CNPJCPF: r.doc, xNome: r.name, indIEDest: r.ie ? 1 : 9, IE: r.ie, Email: r.email, ...(r.street && { xLgr: r.street, nro: r.number, xCpl: r.complement, xBairro: r.district, cMun: r.cityCode, xMun: r.city, UF: r.uf, CEP: r.zip, cPais: 1058, xPais: 'BRASIL' }) } : { indIEDest: 9 });
  const t = { bc: 0, icms: 0, pis: 0, cofins: 0, base: 0, uf: 0, mun: 0, cbs: 0, reform: false };
  doc.items.forEach((x, n) => {
    const k = String(n + 1).padStart(3, '0'), p = x.profile, unit = x.unit.toUpperCase(), ean = x.ean && [8, 12, 13, 14].includes(x.ean.length) ? x.ean : 'SEM GTIN';
    ini.add('Produto' + k, { cProd: x.code, cEAN: ean, xProd: x.name.slice(0, 120), NCM: x.ncm, CEST: x.cest, CFOP: p.cfop, uCom: unit, qCom: (x.qty / 1000).toFixed(4), vUnCom: money(x.unitPrice), vProd: money(x.total), cEANTrib: ean, uTrib: unit, qTrib: (x.qty / 1000).toFixed(4), vUnTrib: money(x.unitPrice), vDesc: x.discount ? money(x.discount) : null, indTot: 1 });
    const icms: Fields = { orig: p.origin, [usesCsosn(i.crt) ? 'CSOSN' : 'CST']: p.icms };
    if (p.icms === '00' || p.icms === '20') { const bc = applyRate(x.net, 1_000_000 - p.icmsReduction), v = applyRate(bc, p.icmsRate); Object.assign(icms, { modBC: 3, vBC: money(bc), pICMS: rateText(p.icmsRate), vICMS: money(v), ...(p.icms === '20' && { pRedBC: rateText(p.icmsReduction) }) }); t.bc += bc; t.icms += v; }
    ini.add('ICMS' + k, icms);
    // Sai da base de PIS e COFINS o ICMS destacado.
    const base = p.icms === '00' || p.icms === '20' ? x.net - applyRate(applyRate(x.net, 1_000_000 - p.icmsReduction), p.icmsRate) : x.net;
    const pis = p.pis === '01' ? applyRate(base, p.pisRate) : 0, cofins = p.cofins === '01' ? applyRate(base, p.cofinsRate) : 0; t.pis += pis; t.cofins += cofins;
    ini.add('PIS' + k, { CST: p.pis, ...(pis && { vBC: money(base), pPIS: rateText(p.pisRate), vPIS: money(pis) }) });
    ini.add('COFINS' + k, { CST: p.cofins, ...(cofins && { vBC: money(base), pCOFINS: rateText(p.cofinsRate), vCOFINS: money(cofins) }) });
    if (p.ibscbs) {
      // Base sem os tributos que IBS e CBS substituem.
      const b = base - pis - cofins, uf = applyRate(b, p.ibscbs.ibsUf), mun = applyRate(b, p.ibscbs.ibsMun), cbs = applyRate(b, p.ibscbs.cbs); t.reform = true; t.base += b; t.uf += uf; t.mun += mun; t.cbs += cbs;
      ini.add('IBSCBS' + k, { CST: p.ibscbs.cst, cClassTrib: p.ibscbs.cClass }); ini.add('gIBSCBS' + k, { vBC: money(b), vIBS: money(uf + mun) });
      ini.add('gIBSUF' + k, { pIBSUF: rateText(p.ibscbs.ibsUf), vIBSUF: money(uf) }); ini.add('gIBSMun' + k, { pIBSMun: rateText(p.ibscbs.ibsMun), vIBSMun: money(mun) }); ini.add('gCBS' + k, { pCBS: rateText(p.ibscbs.cbs), vCBS: money(cbs) });
    }
  });
  ini.add('Total', { vBC: money(t.bc), vICMS: money(t.icms), vProd: money(doc.gross), vDesc: money(doc.discount), vPIS: money(t.pis), vCOFINS: money(t.cofins), vNF: money(doc.total) });
  if (t.reform) { ini.add('IBSCBSTot', { vBCIBSCBS: money(t.base) }); ini.add('gIBS', { vIBS: money(t.uf + t.mun) }); ini.add('gIBSUFTot', { vIBSUF: money(t.uf) }); ini.add('gIBSMunTot', { vIBSMun: money(t.mun) }); ini.add('gCBSTot', { vCBS: money(t.cbs) }); }
  ini.add('Transportador', { modFrete: 9 });
  doc.payments.forEach((p, n) => ini.add('pag' + String(n + 1).padStart(3, '0'), { indPag: p.method === 'fiado' ? 1 : 0, tPag: p.method === 'pix' && doc.pixDynamic ? '17' : PAY[p.method] ?? '99', xPag: p.method === 'adiantamento' ? 'Sinal recebido antes' : null, vPag: money(p.amount), ...(['credito', 'debito'].includes(p.method) && { tpIntegra: 2 }) }));
  ini.add('DadosAdicionais', { infCpl: doc.info });
  return ini.toString();
}

export function dpsId({ series, number, doc }: NoteRef): string {
  return `${doc.issuer.cityCode}2${doc.issuer.cnpj}${String(series).padStart(5, '0')}${String(number).padStart(15, '0')}`;
}
/** Nota de serviço no padrão nacional: a declaração vai ao governo, que devolve a nota. */
export function serviceIni({ series, number, doc }: NoteRef): string {
  const ini = new Ini(), i = doc.issuer, r = doc.recipient!, p = doc.items[0].profile;
  const stamp = localStamp(doc.at, i.uf), simples = i.crt === '1' || i.crt === '2';
  ini.add('IdentificacaoNFSe', { TipoXML: 'RPS' });
  ini.add('IdentificacaoRps', { Numero: number, Serie: series, Tipo: 1, DataEmissao: stamp, Competencia: stamp.slice(0, 10), verAplic: 'MarketPDV', tpEmit: 1, finNFSe: 0, cLocEmi: i.cityCode });
  // Regime de apuração 1: tributos federais e ISS pelo Simples. 2: ISS por fora, quem passou do sublimite.
  ini.add('Prestador', { CNPJ: i.cnpj, InscricaoMunicipal: i.im, RazaoSocial: i.name, CodigoMunicipio: i.cityCode, UF: i.uf, Telefone: i.phone, OptanteSN: i.crt === '4' ? 2 : simples ? 3 : 1, RegimeApuracaoSN: simples ? (i.crt === '2' ? 2 : 1) : null, Regime: 0 });
  ini.add('Tomador', { CNPJCPF: r.doc, RazaoSocial: r.name, Logradouro: r.street, Numero: r.number, Complemento: r.complement, Bairro: r.district, CEP: r.zip, CodigoMunicipio: r.cityCode, UF: r.uf, Email: r.email });
  const text = doc.items.map((x) => `${(x.qty / 1000).toLocaleString('pt-BR')} x ${x.name}: R$ ${money(x.net).replace('.', ',')}`).join('; ');
  ini.add('Servico', { CodigoMunicipio: i.cityCode, ItemListaServico: p.service, CodigoTributacaoMunicipio: p.cityService, CodigoNBS: p.nbs, Discriminacao: [text, doc.info].filter(Boolean).join('. ').slice(0, 1900) });
  ini.add('Valores', { ValorServicos: money(doc.gross), DescontoIncondicionado: doc.discount ? money(doc.discount) : null });
  ini.add('tribMun', { tribISSQN: 1, tpRetISSQN: p.issRetained ? 2 : 1, pAliq: p.issRate ? rateText(p.issRate) : null });
  ini.add('totTrib', { indTotTrib: 0, pTotTribSN: simples && p.totalTax ? rateText(p.totalTax) : null, pTotTribFed: !simples && p.totalTax ? rateText(p.totalTax) : null });
  if (p.ibscbs) { ini.add('IBSCBSDPS', { indFinal: 1, cIndOp: p.indOp, indDest: 0 }); ini.add('gIBSCBS', { CST: p.ibscbs.cst, cClassTrib: p.ibscbs.cClass }); }
  return ini.toString();
}
