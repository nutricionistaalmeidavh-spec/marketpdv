// Fila da nota fiscal. Regra que manda em tudo: depois de enviar, sem resposta clara, consulta. Nunca reenvia às cegas.
import { transaction, type Db } from '../../db.ts';
import { audit } from '../../audit.ts';
import { emitChange } from '../rede/events.ts';
import { KIND_LABEL, OFFLINE_UFS } from '../../../src/features/fiscal/fiscal.ts';
import { dueJobs, fiscalSettings, getJob, logEvent, readFile, saveFile, setDoc, type Job } from './repo.ts';
import { NoteError, type Engine, type Outcome } from './motor.ts';

const MIN = 60_000;
/** Espera crescente entre tentativas: 5 s, 15 s, 45 s... até 10 min. */
const backoff = (tries: number) => Math.min(10 * MIN, 5000 * 3 ** Math.min(tries, 6));

export function createFiscalQueue(opts: { db: () => Db; engine: Engine; now?: () => number }) {
  const now = opts.now ?? Date.now; let busy = false, stopped = false;
  const db = () => opts.db();
  const save = (id: string, v: Parameters<typeof setDoc>[3], what?: string, detail?: string, files: [Parameters<typeof saveFile>[2], string][] = []) => transaction(db(), () => {
    const at = now(); setDoc(db(), id, at, v); for (const [k, body] of files) saveFile(db(), id, k, body, at); if (what) logEvent(db(), id, at, what, detail);
  });
  const wait = (j: Job, reason: string, v: Parameters<typeof setDoc>[3] = {}) => { setDoc(db(), j.id, now(), { reason, tries: j.tries + 1, nextAt: now() + backoff(j.tries), ...v }); };

  function settle(j: Job, r: Outcome) {
    if (r.state === 'autorizada') {
      save(j.id, { status: 'autorizada', key: r.key, protocol: r.protocol, cityNumber: r.cityNumber ?? '', reason: '', authorizedAt: now(), tries: 0 }, 'autorizada', `Protocolo ${r.protocol}`, [['autorizado', r.xml]]);
      audit(db(), { at: now(), action: 'fiscal.autorizada', userName: 'Sistema', entity: `nota:${KIND_LABEL[j.kind]} ${j.number}`, detail: { venda: j.saleNumber, total: j.total } });
    } else if (r.state === 'rejeitada') save(j.id, { status: 'rejeitada', reason: `${r.reason} (${r.code})`, tries: 0 }, 'recusada', `${r.code}: ${r.reason}`);
    else if (r.state === 'cancelada') save(j.id, { status: 'cancelada', reason: '', tries: 0 }, 'cancelada', 'Já constava como cancelada', [['cancelamento', r.xml]]);
    else if (r.state === 'incerta') wait(j, r.reason, { status: j.status === 'contingencia' ? 'contingencia' : 'enviando' });
  }
  async function transmit(j: Job) {
    const xml = readFile(db(), j.id, 'assinado')!;
    // Já houve envio antes: primeiro pergunta se a nota existe.
    if (j.tries > 0) { const r = await opts.engine.consult(j.ref, j.kind === 'nfse' ? '' : j.key, xml); if (r.state !== 'nao_consta') return settle(j, r); }
    settle(j, await opts.engine.send(j.ref, xml));
  }
  async function step(j: Job) {
    if (j.status === 'pronta') {
      const s = fiscalSettings(db()), d = j.ref.doc, canOffline = j.kind === 'nfce' && s.offline && OFFLINE_UFS.includes(d.issuer.uf);
      // Só entra em contingência antes do primeiro envio: depois dele haveria risco de duas notas.
      if (canOffline && !d.offline && !(await opts.engine.online(j.ref))) d.offline = { at: Math.max(now(), d.at), reason: 'Sem comunicação com a SEFAZ no momento da venda' };
      const { xml, key } = await opts.engine.prepare(j.ref);
      if (d.offline) return save(j.id, { status: 'contingencia', key, offline: true, doc: d, reason: '', tries: 0, nextAt: now() + MIN }, 'sem internet', d.offline.reason, [['assinado', xml]]);
      // Gravado antes de sair: se o computador desligar no meio, a volta começa pela consulta.
      save(j.id, { status: 'enviando', key, reason: '', tries: 1, nextAt: now() + 5000 }, 'enviada', '', [['assinado', xml]]);
      return settle({ ...j, status: 'enviando', key, tries: 1 }, await opts.engine.send(j.ref, xml));
    }
    if (j.status === 'enviando') return transmit(j);
    if (j.status === 'contingencia') { const first = j.tries === 0; if (first) setDoc(db(), j.id, now(), { tries: 1, nextAt: now() + MIN }); await transmit(j); const after = getJob(db(), j.id)!; if (after.status === 'contingencia') setDoc(db(), j.id, now(), { nextAt: Math.min(now() + backoff(after.tries), now() + 2 * MIN) }); return; }
    if (j.status === 'cancelando') {
      const xml = readFile(db(), j.id, 'autorizado')!;
      if (j.tries > 0 && (await opts.engine.cancelled(j.ref, j.key, xml))) return save(j.id, { status: 'cancelada', reason: '', tries: 0 }, 'cancelada', 'Confirmado na consulta');
      setDoc(db(), j.id, now(), { tries: j.tries + 1, nextAt: now() + backoff(j.tries) });
      const r = await opts.engine.cancel(j.ref, j.key, xml, j.request);
      if (r.state === 'cancelada') return save(j.id, { status: 'cancelada', reason: '', tries: 0 }, 'cancelada', j.request, [['cancelamento', r.xml]]);
      if (r.state === 'rejeitada') return save(j.id, { status: 'autorizada', reason: `Cancelamento recusado: ${r.reason} (${r.code})`, tries: 0 }, 'cancelamento recusado', `${r.code}: ${r.reason}`);
      return setDoc(db(), j.id, now(), { reason: r.state === 'incerta' ? r.reason : '' });
    }
    // NFS-e recusada não gasta número no governo: basta fechar aqui.
    if (j.kind === 'nfse') return save(j.id, { status: 'inutilizada', reason: '', tries: 0 }, 'número encerrado', j.request);
    const r = await opts.engine.voidNumber(j.ref, j.request);
    if (r.state === 'cancelada') return save(j.id, { status: 'inutilizada', reason: '', tries: 0 }, 'número inutilizado', j.request);
    if (r.state === 'rejeitada') return save(j.id, { status: 'rejeitada', reason: `Inutilização recusada: ${r.reason} (${r.code})`, tries: 0 }, 'inutilização recusada', `${r.code}: ${r.reason}`);
    wait(j, r.state === 'incerta' ? r.reason : '');
  }
  async function tick(): Promise<number> {
    if (busy || stopped || !db().isOpen) return 0;
    busy = true; let n = 0;
    try {
      for (const id of dueJobs(db(), now())) {
        if (stopped || !db().isOpen) break;
        const j = getJob(db(), id); if (!j) continue;
        try { await step(j); } catch (e) {
          if (!db().isOpen) break;
          // Recusada pela própria biblioteca, antes de sair: precisa de correção. Outro erro: tenta de novo.
          const m = (e as Error).message, cur = getJob(db(), id)!;
          if (e instanceof NoteError && cur.status === 'pronta') save(id, { status: 'rejeitada', reason: m, tries: 0 }, 'não enviada', m); else wait(cur, m);
        }
        n++;
      }
    } finally { busy = false; if (n) emitChange('vendas'); }
    return n;
  }
  return { tick, busy: () => busy, stop: () => { stopped = true; } };
}
