// Conversa com a ACBrLib pelo programa `ponte` (fiscal/ponte.lpr): um processo por operação, sem janela.
// Sem os arquivos da nota fiscal instalados, o resto do sistema funciona igual.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from '../../db.ts';
import { getSetting } from '../../db.ts';
import type { FiscalKind } from '../../../src/features/fiscal/fiscal.ts';
import { dpsId, goodsIni, localStamp, serviceIni, zoneText, type NoteRef } from './nota.ts';

export type Outcome =
  | { state: 'autorizada'; xml: string; key: string; protocol: string; cityNumber?: string }
  | { state: 'rejeitada'; code: string; reason: string }
  /** O governo não tem a nota: pode enviar de novo o mesmo arquivo. */
  | { state: 'nao_consta' }
  | { state: 'cancelada'; xml: string }
  | { state: 'incerta'; reason: string };
export interface Engine {
  missing(): string[];
  online(ref: NoteRef): Promise<boolean>;
  /** Monta, assina e confere no esquema oficial, sem internet. */
  prepare(ref: NoteRef): Promise<{ xml: string; key: string }>;
  send(ref: NoteRef, xml: string): Promise<Outcome>;
  consult(ref: NoteRef, key: string, xml: string): Promise<Outcome>;
  /** O cancelamento pedido antes valeu? Pergunta sem pedir de novo. */
  cancelled(ref: NoteRef, key: string, xml: string): Promise<boolean>;
  cancel(ref: NoteRef, key: string, xml: string, reason: string): Promise<Outcome>;
  voidNumber(ref: NoteRef, reason: string): Promise<Outcome>;
  pdf(ref: NoteRef, xml: string, cancelled: boolean): Promise<Buffer>;
}
/** Recusa da própria biblioteca antes do envio: a pessoa precisa corrigir o cadastro. */
export class NoteError extends Error {}

const win = process.platform === 'win32';
export function engineDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return process.env.MARKETPDV_FISCAL || resolve(here, '../../../../fiscal'); // instalado: resources/fiscal
}
export const files = (dir = engineDir()) => ({ ponte: join(dir, win ? 'ponte.exe' : 'ponte'), nfe: join(dir, win ? 'ACBrNFe64.dll' : 'libacbrnfe64.so'), nfse: join(dir, win ? 'ACBrNFSe64.dll' : 'libacbrnfse64.so'), schemas: join(dir, 'Schemas') });
/** Pasta com o certificado, ao lado do banco. Não entra no backup de propósito. */
export function certDir(db: Db): string | null { const f = db.location(); return process.env.MARKETPDV_FISCAL_DATA || (f ? join(dirname(f), 'fiscal') : null); }

interface Call { fn: string; args?: (string | number)[]; out?: boolean }
interface Answer { fn: string; ret: number; out?: string; erro?: string }
const MARK = '#PONTE#';
/** A biblioteca às vezes responde em ANSI: tenta UTF-8 e cai para Latin-1. */
const decode = (b: Buffer) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return b.toString('latin1'); } };
function run(ponte: string, lib: string, calls: Call[], cwd: string, timeout: number): Promise<Answer[]> {
  return new Promise((ok, fail) => {
    const child = execFile(ponte, [], { cwd, timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024, encoding: 'buffer', env: { ...process.env, PATH: dirname(lib) + (win ? ';' : ':') + (process.env.PATH ?? ''), ...(!win && { LD_LIBRARY_PATH: dirname(lib) }) } }, (error, stdout) => {
      const text = decode(stdout as unknown as Buffer), at = text.lastIndexOf(MARK);
      if (at < 0) return fail(new Error(error?.killed ? 'A biblioteca fiscal demorou demais' : 'A biblioteca fiscal não respondeu'));
      try { const r = JSON.parse(text.slice(at + MARK.length)) as { calls: Answer[]; falha?: string }; if (r.falha) fail(new Error(r.falha)); else ok(r.calls); } catch { fail(new Error('Resposta inválida da biblioteca fiscal')); }
    });
    child.stdin!.on('error', () => {});
    // No Windows a DLL fica ao lado da ponte: o nome basta.
    child.stdin!.end(JSON.stringify({ lib: win ? basename(lib) : lib, calls }));
  });
}

const tag = (xml: string, name: string) => new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([^<]*)</`).exec(xml)?.[1]?.trim() ?? '';
const block = (xml: string, name: string) => new RegExp(`<(?:\\w+:)?${name}[\\s>][\\s\\S]*?</(?:\\w+:)?${name}>`).exec(xml)?.[0] ?? '';
const clean = (s: string) => s.replace(/\\"/g, '"').replace(/\\[nr]|[\u0000-\u001f]+/g, ' ').replace(/\{http:[^}]*\}/g, '').replace(/Rejei[cç][aã]o: */gi, '').replace(/\s+/g, ' ').trim().slice(0, 600);
/** Campos soltos em qualquer nível da resposta. */
function walk(v: unknown, seen: Record<string, string>[] = []): Record<string, string>[] {
  if (v && typeof v === 'object') { const flat: Record<string, string> = {}; for (const [k, x] of Object.entries(v)) if (x && typeof x === 'object') walk(x, seen); else flat[k.toLowerCase()] = String(x ?? ''); seen.unshift(flat); }
  return seen;
}
const parse = (s?: string) => { try { return walk(JSON.parse(s ?? '')); } catch { return []; } };
/** Evento de cancelamento (101101) registrado para esta chave, no XML ou na lista de eventos. */
const hasCancel = (all: Record<string, string>[], key: string) => all.some((x) => { const t = (x.xmlretorno ?? '').replace(/\\"/g, '"'); return t.includes(key) && (new RegExp(`EVT${key}101101`).test(t) || /"tipoEvento"\s*:\s*"?101101/.test(t)); });
/** Respostas que não dizem se a nota valeu: consultar, nunca concluir. */
/** Posição de "cancelamento" na lista de eventos da biblioteca. */
const CANCEL_EVENT = 0;
const UNSURE = new Set(['0', '103', '104', '105', '106', '107', '108', '109', '204', '656', '999']);

export function createEngine(db: () => Db, dir = engineDir()): Engine {
  const f = files(dir);
  const cert = () => { const d = certDir(db()), s = getSetting<{ pass: string } | null>(db(), 'fiscal.cert', null); if (!d || !s || !existsSync(join(d, 'certificado.pfx'))) throw new NoteError('Envie o certificado digital da empresa'); return { file: join(d, 'certificado.pfx'), pass: s.pass, dir: d }; };
  const missing = () => { const out: string[] = []; if (!existsSync(f.ponte) || !existsSync(f.nfe) || !existsSync(f.schemas)) out.push('Módulo de nota fiscal não instalado neste computador'); return out; };
  /** Tudo vai por parâmetro a cada chamada: o arquivo de configuração da biblioteca não guarda senha. */
  async function call(prefix: 'NFE' | 'NFSE', ref: { env?: string; kind: FiscalKind; uf: string; doc?: NoteRef['doc'] }, calls: Call[], timeout = 90_000, needsCert = true): Promise<Answer[]> {
    if (missing().length) throw new Error(missing()[0]);
    const c = needsCert ? cert() : null, work = join(c?.dir ?? certDir(db()) ?? dir, 'trabalho');
    mkdirSync(work, { recursive: true, mode: 0o700 });
    const ini = join(work, `acbr-${process.pid}-${Math.random().toString(36).slice(2)}.ini`), nfe = prefix === 'NFE', section = nfe ? 'NFe' : 'NFSe';
    const set = (s: string, k: string, v: string | number): Call => ({ fn: prefix + '_ConfigGravarValor', args: [s, k, String(v)] });
    // A biblioteca não entende acento no caminho do Windows (C:\\Users\\José): tudo vai relativo à pasta de trabalho.
    const at = (p: string) => { const r = relative(work, p); return isAbsolute(r) ? p : r; };
    const csc = getSetting<{ id: string; value: string } | null>(db(), 'fiscal.csc', null), ssl = win ? [3, 2] : [1, 3];
    const config: Call[] = [
      { fn: prefix + '_Inicializar', args: [at(ini), ''] }, set('Principal', 'TipoResposta', 2), set('Principal', 'LogNivel', 0),
      set('DFe', 'SSLCryptLib', ssl[0]), set('DFe', 'SSLHttpLib', ssl[1]), set('DFe', 'SSLXmlSignLib', 4), set('DFe', 'UF', ref.uf), set('DFe', 'TimeZone.Modo', 2), set('DFe', 'TimeZone.Str', zoneText(ref.uf)),
      ...(c ? [set('DFe', 'ArquivoPFX', at(c.file)), set('DFe', 'Senha', c.pass)] : []),
      set(section, 'Ambiente', ref.env === 'producao' ? 0 : 1), set(section, 'SSLType', 5), set(section, 'Timeout', 30_000), set(section, 'SalvarGer', 0), set(section, 'SalvarWS', 0), set(section, 'SalvarArq', 0),
      ...(nfe
        ? [set(section, 'PathSchemas', at(join(f.schemas, 'NFe'))), set(section, 'ModeloDF', ref.kind === 'nfce' ? 1 : 0), set(section, 'VersaoDF', 3), set(section, 'FormaEmissao', ref.doc?.offline ? 8 : 0), set(section, 'VersaoQRCode', csc ? 2 : 3), ...(csc ? [set(section, 'IdCSC', csc.id), set(section, 'CSC', csc.value)] : [])]
        : [set(section, 'PathSchemas', at(join(f.schemas, 'NFSe'))), set(section, 'LayoutNFSe', 3), ...(ref.doc ? [set(section, 'CodigoMunicipio', ref.doc.issuer.cityCode), set(section, 'Emitente.CNPJ', ref.doc.issuer.cnpj), set(section, 'Emitente.RazSocial', ref.doc.issuer.name)] : [])]),
    ];
    try {
      const all = await run(f.ponte, nfe ? f.nfe : f.nfse, [...config, ...calls], work, timeout), bad = all.find((a, n) => a.ret !== 0 && n < config.length);
      if (bad) throw new NoteError(clean(bad.erro || `Configuração fiscal recusada (${bad.fn})`));
      return all.slice(config.length);
    } finally { rmSync(ini, { force: true }); }
  }
  const to = (r: NoteRef) => ({ env: r.env, kind: r.kind, uf: r.doc.issuer.uf, doc: r.doc });
  const goods = (r: NoteRef) => r.kind !== 'nfse';
  const uncertain = (e: unknown): Outcome => ({ state: 'incerta', reason: clean((e as Error).message ?? '') || 'Sem resposta' });

  /** Só vale como autorizada com protocolo no próprio XML e a mesma chave. */
  function readGoods(answers: Answer[], key: string, xml: string): Outcome {
    const reply = answers.find((a) => /_(Enviar|Consultar)$/.test(a.fn)), prot = block(xml, 'infProt');
    const code = tag(prot, 'cStat'), protocol = tag(prot, 'nProt');
    const all = parse(reply?.out);
    if (all.some((x) => ['101', '151', '155'].includes(x.cstat ?? ''))) return { state: 'cancelada', xml: reply?.out ?? '' };
    if ((code === '100' || code === '150') && protocol && tag(prot, 'chNFe') === key) return { state: 'autorizada', xml, key, protocol };
    // A situação da própria nota vem no bloco com a chave dela; sem isso, vale a do lote.
    const own = all.find((x) => (x.chdfe ?? x.chnfe ?? '').replace(/\D/g, '') === key && x.cstat) ?? all.find((x) => x.cstat), status = own?.cstat ?? '';
    if (status === '217') return { state: 'nao_consta' };
    if (status && !UNSURE.has(status) && Number(status) >= 200) return { state: 'rejeitada', code: status, reason: clean(own?.xmotivo ?? own?.motivo ?? own?.msg ?? '') || 'Recusada pela SEFAZ' };
    return { state: 'incerta', reason: clean(own?.xmotivo ?? reply?.erro ?? 'Sem resposta da SEFAZ') };
  }
  function readService(a: Answer | undefined, key: string): Outcome {
    const all = parse(a?.out), xml = all.map((x) => x.xmlretorno ?? '').find((x) => x.includes('<NFSe') || x.includes(':NFSe')) ?? '', body = xml.replace(/\\"/g, '"');
    const nfse = /Id="NFS(\d{50})"/.exec(body)?.[1];
    if (nfse && tag(body, 'nNFSe')) return { state: 'autorizada', xml: body, key: nfse, protocol: tag(body, 'nDFSe') || tag(body, 'nNFSe'), cityNumber: tag(body, 'nNFSe') };
    const errors = all.filter((x) => x.codigo && x.descricao), e = errors[0];
    if (!e) return { state: 'incerta', reason: clean(a?.erro ?? '') || 'Sem resposta do sistema nacional' };
    const local = /^X8\d\d$/.test(e.codigo) || /^X00\d$/.test(e.codigo), official = /^E\d{4}$/.test(e.codigo) && e.codigo !== 'E9999';
    // E0014: a declaração já virou nota; a consulta traz qual.
    if (e.codigo === 'E0014' || (!local && !official)) return { state: 'incerta', reason: clean(e.descricao) };
    return { state: 'rejeitada', code: e.codigo, reason: clean(errors.map((x) => [x.descricao, x.correcao].filter(Boolean).join('. ')).join(' | ')) };
  }
  const reload = (xml: string): Call[] => [{ fn: 'NFE_LimparLista' }, { fn: 'NFE_CarregarXML', args: [xml] }];
  const must = (all: Answer[]) => { const bad = all.find((a) => a.ret !== 0); if (bad) throw new NoteError(clean(bad.erro || 'Nota recusada pela biblioteca fiscal')); return all; };

  return {
    missing,
    async online(ref) {
      try { const [a] = await call('NFE', to(ref), [{ fn: 'NFE_StatusServico', out: true }], 20_000); return parse(a.out).some((x) => x.cstat === '107'); } catch (e) { if (e instanceof NoteError) throw e; return false; }
    },
    async prepare(ref) {
      if (!goods(ref)) { must(await call('NFSE', to(ref), [{ fn: 'NFSE_CarregarINI', args: [serviceIni(ref)] }])); return { xml: serviceIni(ref), key: dpsId(ref) }; }
      const all = must(await call('NFE', to(ref), [{ fn: 'NFE_CarregarINI', args: [goodsIni(ref)] }, { fn: 'NFE_Assinar' }, { fn: 'NFE_ObterXml', args: [0], out: true }, { fn: 'NFE_Validar' }, { fn: 'NFE_ValidarRegrasdeNegocios', out: true }]));
      const xml = all[2].out ?? '', key = /Id="NFe(\d{44})"/.exec(xml)?.[1], i = ref.doc.issuer;
      if (!key || key.slice(6, 20) !== i.cnpj || Number(key.slice(22, 25)) !== ref.series || Number(key.slice(25, 34)) !== ref.number || !xml.includes('<SignatureValue>')) throw new NoteError('A nota montada não confere com a empresa ou com o número');
      if (tag(block(xml, 'ICMSTot'), 'vNF') !== (ref.doc.total / 100).toFixed(2)) throw new NoteError('O total da nota não bate com o da venda');
      // Mesmas regras que a SEFAZ aplica, conferidas antes de gastar um envio.
      const rules = [...(all[4].out ?? '').matchAll(/(\d{3,4})-Rejei[^:]{0,6}: *([^\r\n]+)/g)].map((m) => `${m[2].trim()} (${m[1]})`);
      if (rules.length) throw new NoteError(clean(rules.join('; ')));
      return { xml, key };
    },
    async send(ref, xml) {
      try {
        if (!goods(ref)) { const all = await call('NFSE', to(ref), [{ fn: 'NFSE_CarregarINI', args: [xml] }, { fn: 'NFSE_Emitir', args: [String(ref.number), 3, 0], out: true }]); return readService(all[1] ?? all[0], dpsId(ref)); }
        const key = /Id="NFe(\d{44})"/.exec(xml)?.[1] ?? '', all = await call('NFE', to(ref), [...reload(xml), { fn: 'NFE_Enviar', args: [ref.number, 0, 1, 0], out: true }, { fn: 'NFE_ObterXml', args: [0], out: true }]);
        const sent = all[2];
        // Com recusa a biblioteca pode devolver erro no envio e parar: a resposta oficial está no texto dela.
        if (sent && sent.ret !== 0) { const m = /(?:cStat|Rejei[^:]*)[^\d]{0,12}(\d{3,4})|(\d{3,4})\s*-\s*Rejei/i.exec(sent.erro ?? ''), code = m?.[1] ?? m?.[2]; return code && !UNSURE.has(code) && Number(code) >= 200 ? { state: 'rejeitada', code, reason: clean(sent.erro!) } : { state: 'incerta', reason: clean(sent.erro ?? '') }; }
        return readGoods(all, key, all[3]?.out ?? '');
      } catch (e) { return uncertain(e); }
    },
    async consult(ref, key, xml) {
      try {
        if (!goods(ref)) {
          const id = dpsId(ref); let nfse = key.length === 50 ? key : '';
          if (!nfse) { const [a] = await call('NFSE', to(ref), [{ fn: 'NFSE_ConsultarDPSPorChave', args: [id], out: true }]); const all = parse(a?.out); nfse = /\b\d{50}\b/.exec(JSON.stringify(all))?.[0] ?? ''; if (!nfse) return all.some((x) => /^E\d{4}$/.test(x.codigo ?? '') && x.codigo !== 'E9999' && /n[ãa]o (foi )?(encontrad|localizad|exist)/i.test(x.descricao ?? '')) ? { state: 'nao_consta' } : { state: 'incerta', reason: clean(all.find((x) => x.descricao)?.descricao ?? a?.erro ?? '') || 'Sem resposta do sistema nacional' }; }
          const [b] = await call('NFSE', to(ref), [{ fn: 'NFSE_ConsultarNFSePorChave', args: [nfse], out: true }]); return readService(b, id);
        }
        const all = await call('NFE', to(ref), [...reload(xml), { fn: 'NFE_Consultar', args: [key, 1], out: true }, { fn: 'NFE_ObterXml', args: [0], out: true }]);
        return readGoods(all, key, all[3]?.out ?? '');
      } catch (e) { return uncertain(e); }
    },
    async cancelled(ref, key, xml) {
      if (goods(ref)) return (await this.consult(ref, key, xml)).state === 'cancelada';
      try { const [a] = await call('NFSE', to(ref), [{ fn: 'NFSE_ConsultarEvento', args: [key, CANCEL_EVENT, 1], out: true }]); return hasCancel(parse(a?.out), key); } catch { return false; }
    },
    async cancel(ref, key, xml, reason) {
      try {
        if (!goods(ref)) {
          // No padrão nacional cancelar é um evento; motivo 9 é "outros", com a explicação escrita.
          const ini = ['[Evento]', 'tpAmb=' + (ref.env === 'producao' ? 1 : 2), 'verAplic=MarketPDV', 'dhEvento=' + localStamp(Date.now(), ref.doc.issuer.uf), 'chNFSe=' + key, 'nPedRegEvento=1', 'tpEvento=e101101', 'cMotivo=9', 'xMotivo=' + reason.replace(/[\u0000-\u001f]/g, ' '), ''].join('\n');
          const [a] = await call('NFSE', to(ref), [{ fn: 'NFSE_EnviarEvento', args: [ini], out: true }]), all = parse(a?.out), done = hasCancel(all, key), e = all.find((x) => x.codigo && x.descricao);
          if (done) return { state: 'cancelada', xml: a.out ?? '' };
          return e && /^E\d{4}$/.test(e.codigo) && e.codigo !== 'E9999' ? { state: 'rejeitada', code: e.codigo, reason: clean(e.descricao) } : { state: 'incerta', reason: clean(e?.descricao ?? a?.erro ?? '') };
        }
        const [a] = (await call('NFE', to(ref), [...reload(xml), { fn: 'NFE_Cancelar', args: [key, reason, ref.doc.issuer.cnpj, 1], out: true }])).slice(2), all = parse(a?.out), own = all.find((x) => x.cstat && (x.chdfe ?? x.chnfe ?? '').replace(/\D/g, '') === key) ?? all.find((x) => x.cstat);
        const code = own?.cstat ?? '';
        if (['135', '155'].includes(code) || code === '573') return { state: 'cancelada', xml: a.out ?? '' };
        return Number(code) >= 200 && !UNSURE.has(code) ? { state: 'rejeitada', code, reason: clean(own?.xmotivo ?? '') } : { state: 'incerta', reason: clean(own?.xmotivo ?? a?.erro ?? '') };
      } catch (e) { return uncertain(e); }
    },
    async voidNumber(ref, reason) {
      try {
        const [a] = await call('NFE', to(ref), [{ fn: 'NFE_Inutilizar', args: [ref.doc.issuer.cnpj, reason, new Date(ref.doc.at).getUTCFullYear(), ref.kind === 'nfce' ? 65 : 55, ref.series, ref.number, ref.number], out: true }]), own = parse(a.out).find((x) => x.cstat), code = own?.cstat ?? '';
        if (code === '102' || code === '563') return { state: 'cancelada', xml: a.out ?? '' };
        return Number(code) >= 200 && !UNSURE.has(code) ? { state: 'rejeitada', code, reason: clean(own?.xmotivo ?? '') } : { state: 'incerta', reason: clean(own?.xmotivo ?? a.erro ?? '') };
      } catch (e) { return uncertain(e); }
    },
    async pdf(ref, xml, cancelled) {
      const kind = ref.kind, p = kind === 'nfse' ? 'NFSE' : 'NFE', all = must(await call(p, to(ref), [...(cancelled ? [{ fn: p + '_ConfigGravarValor', args: [kind === 'nfse' ? 'DANFSE' : 'DANFE', 'Cancelada', '1'] }] : []), { fn: p + '_LimparLista' }, { fn: p + '_CarregarXML', args: [xml] }, { fn: p + '_SalvarPDF', out: true }], 60_000, false));
      const b = Buffer.from(all.at(-1)!.out ?? '', 'base64');
      if (b.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('O PDF não foi gerado');
      return b;
    },
  };
}
