// Licenciamento pela Central ArtiSys. Portado de POSPDV server/commercial.js, com período de avaliação.
// - Ativação: e-mail + código de 6 dígitos emitido pela Central; o comprovante é assinado (ECDSA P-256)
//   e validado offline a cada abertura.
// - Avaliação (trial) local de N dias a partir da primeira execução.
// - Revalidação periódica: falha de rede nunca bloqueia; só uma revogação explícita da Central bloqueia.
// - Arquivos ficam na pasta de dados do usuário, separados do SQLite, gravados de forma atômica.
import { createPublicKey, randomUUID, verify, type JsonWebKey } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PRODUCT = 'MARKETPDV';
export const DEFAULT_CENTRAL = 'https://pdv-artisys.sistema-artisys.workers.dev';
const DAY = 86_400_000;

export interface EntitlementPayload {
  product: string;
  kind: 'COMMERCIAL';
  installationId: string;
  licenseId: string;
  email: string;
  issuedAt: string;
  expiresAt: string | null;
}

export interface Entitlement {
  payload: EntitlementPayload;
  signature: string; // base64url, ieee-p1363
}

export type LicenseMode = 'livre' | 'ativa' | 'avaliacao' | 'expirada' | 'revogada';

export interface LicenseStatus {
  mode: LicenseMode;
  /** Pode operar o caixa? */
  usable: boolean;
  email?: string;
  daysLeft?: number;
  installationId?: string;
  clockWarning?: boolean;
}

export interface LicenseOptions {
  dir: string;
  /** Chave pública da Central (JWK P-256). */
  key?: JsonWebKey;
  /** false em desenvolvimento e testes: tudo liberado, sem rede. */
  required?: boolean;
  trialDays?: number;
  central?: string;
  send?: typeof fetch;
  now?: () => number;
}

export class LicenseError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const emailOf = (v: unknown) => String(v ?? '').trim().toLowerCase();
const emailValid = (v: string) => v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const codeValid = (v: unknown) => typeof v === 'string' && /^\d{6}$/.test(v);
const dateValid = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));

function atomic(path: string, value: unknown) {
  const tmp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    return null; // arquivo danificado: tratado como ausente, nunca libera
  }
}

interface Installation {
  id: string;
  createdAt: number;
  lastSeen: number;
}

export function createLicense(opts: LicenseOptions) {
  const now = opts.now ?? Date.now;
  if (!opts.required) {
    return {
      status: (): LicenseStatus => ({ mode: 'livre', usable: true }),
      activate: async (): Promise<LicenseStatus> => ({ mode: 'livre', usable: true }),
      revalidate: async () => {},
      requestRecovery: async () => ({ accepted: true }),
      verifyRecovery: async () => {},
    };
  }
  if (!opts.key) throw new Error('Chave pública da licença ausente');
  const publicKey = createPublicKey({ key: opts.key, format: 'jwk' });
  if (publicKey.asymmetricKeyType !== 'ec' || opts.key.crv !== 'P-256') throw new Error('Chave de licença inválida');
  const central = opts.central ?? DEFAULT_CENTRAL;
  const send = opts.send ?? fetch;
  const trialDays = opts.trialDays ?? 15;
  const idPath = join(opts.dir, 'licenca-instalacao.json');
  const entPath = join(opts.dir, 'licenca.json');

  let inst = readJson(idPath) as Installation | undefined | null;
  if (inst === undefined) {
    inst = { id: randomUUID(), createdAt: now(), lastSeen: now() };
    atomic(idPath, inst);
  }
  if (!inst || typeof inst.id !== 'string' || !/^[a-f0-9-]{36}$/.test(inst.id) || !Number.isFinite(inst.createdAt))
    throw new Error('Identidade da instalação danificada; restaure o backup ou reinstale');
  const installation: Installation = inst;

  let entitlement: Entitlement | null = null;
  let revoked = false;
  let busy = false;

  function valid(v: unknown): v is Entitlement {
    const e = v as Entitlement | null;
    const p = e?.payload;
    if (
      !p ||
      p.product !== PRODUCT ||
      p.kind !== 'COMMERCIAL' ||
      p.installationId !== installation.id ||
      typeof p.licenseId !== 'string' ||
      !p.licenseId ||
      !emailValid(emailOf(p.email)) ||
      !dateValid(p.issuedAt) ||
      Date.parse(p.issuedAt) > now() + 300_000 ||
      (p.expiresAt !== null && (!dateValid(p.expiresAt) || Date.parse(p.expiresAt) <= now())) ||
      typeof e.signature !== 'string' ||
      !/^[A-Za-z0-9_-]{86}$/.test(e.signature)
    )
      return false;
    try {
      return verify('sha256', Buffer.from(JSON.stringify(p)), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(e.signature, 'base64url'));
    } catch {
      return false;
    }
  }

  const stored = readJson(entPath) as { revoked?: boolean } | null | undefined;
  revoked = stored?.revoked === true;
  if (valid(stored)) entitlement = stored;

  function status(): LicenseStatus {
    const t = now();
    const clockWarning = t + DAY < installation.lastSeen; // relógio voltou mais de um dia
    if (t > installation.lastSeen) {
      installation.lastSeen = t;
      try {
        atomic(idPath, installation);
      } catch {
        /* disco cheio não bloqueia a operação */
      }
    }
    const base = { installationId: installation.id, ...(clockWarning ? { clockWarning } : {}) };
    if (revoked) return { ...base, mode: 'revogada', usable: false };
    if (valid(entitlement)) return { ...base, mode: 'ativa', usable: true, email: entitlement.payload.email };
    const daysLeft = Math.ceil((installation.createdAt + trialDays * DAY - Math.max(t, installation.lastSeen)) / DAY);
    if (daysLeft > 0 && !clockWarning) return { ...base, mode: 'avaliacao', usable: true, daysLeft };
    return { ...base, mode: 'expirada', usable: false, daysLeft: 0 };
  }

  async function remote(route: string, data?: unknown) {
    let res: Response;
    try {
      res = await send(central + route, {
        method: data ? 'POST' : 'GET',
        headers: data ? { 'content-type': 'application/json' } : {},
        body: data ? JSON.stringify(data) : undefined,
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw new LicenseError('Central indisponível. Confira a conexão e tente de novo.', 503);
    }
    if (!res.ok)
      throw new LicenseError(res.status >= 500 ? 'Central temporariamente indisponível.' : 'Código ou licença inválidos.', res.status >= 500 ? 503 : 400);
    return res.json() as Promise<Record<string, unknown>>;
  }

  async function activate(data: { email: string; code: string }): Promise<LicenseStatus> {
    if (status().mode === 'ativa' || busy) throw new LicenseError('Ativação já realizada ou em andamento.', 409);
    const email = emailOf(data.email);
    if (!emailValid(email) || !codeValid(data.code)) throw new LicenseError('Informe o e-mail e o código de seis dígitos.');
    busy = true;
    try {
      const result = await remote('/v1/activation/verify', { email, code: data.code, product: PRODUCT, installationId: installation.id });
      const ent = result.entitlement;
      if (!valid(ent) || emailOf(ent.payload.email) !== email) throw new LicenseError('Licença assinada incompatível.', 502);
      atomic(entPath, ent);
      entitlement = ent;
      revoked = false;
      return status();
    } finally {
      busy = false;
    }
  }

  async function revalidate() {
    if (busy || !valid(entitlement)) return;
    busy = true;
    try {
      const q = new URLSearchParams({ product: PRODUCT, installationId: installation.id });
      const r = await remote('/v1/license/status?' + q);
      if (r.product === PRODUCT && r.active === false && r.expiresAt === null) {
        revoked = true;
        entitlement = null;
        atomic(entPath, { revoked: true });
      }
    } catch {
      // Falha de rede preserva a licença já validada offline.
    } finally {
      busy = false;
    }
  }

  function recoveryEmail(data: { email: string }) {
    const email = emailOf(data.email);
    if (!valid(entitlement) || email !== emailOf(entitlement.payload.email))
      throw new LicenseError('Use o e-mail vinculado à licença desta instalação.', 403);
    return email;
  }

  async function requestRecovery(data: { email: string }) {
    const email = recoveryEmail(data);
    const r = await remote('/v1/password-recovery/request', { email, installationId: installation.id, product: PRODUCT });
    if (r.accepted !== true) throw new LicenseError('Envio não confirmado pela Central.', 503);
    return { accepted: true };
  }

  async function verifyRecovery(data: { email: string; code: string }) {
    const email = recoveryEmail(data);
    if (!codeValid(data.code)) throw new LicenseError('Código inválido.');
    const r = await remote('/v1/password-recovery/verify', { email, installationId: installation.id, product: PRODUCT, code: data.code });
    if (r.verified !== true || r.accountEmail !== email || r.installationId !== installation.id)
      throw new LicenseError('Recuperação não confirmada.', 403);
  }

  return { status, activate, revalidate, requestRecovery, verifyRecovery };
}

export type License = ReturnType<typeof createLicense>;
