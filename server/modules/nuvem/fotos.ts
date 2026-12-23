// Fotos e assinaturas das OS: a loja guarda a própria cópia numa pasta ao lado do banco.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Db } from '../../db.ts';
import type { Link } from './ponte.ts';

const LIMIT = 4_100_000;
export function photosDir(db: Db): string | null { const f = db.location(); return f ? join(dirname(f), 'fotos-os') : null; }
const typeOf = (b: Buffer) => (b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b.subarray(0, 4).toString('latin1') === '\x89PNG' ? 'png' : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'webp' : null);
const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** Baixa as que faltam, das mais novas para as mais antigas. O que falhar tenta de novo na próxima vez. */
export async function downloadPhotos(db: Db, link: Link | null, send: typeof fetch = fetch, max = 20): Promise<number> {
  const dir = photosDir(db);
  if (!link || link.rejected || !dir || !db.isOpen) return 0;
  const rows = db.prepare("SELECT id FROM service_order_files WHERE file = '' ORDER BY at DESC LIMIT ?").all(max) as { id: string }[];
  let n = 0;
  for (const { id } of rows) {
    const r = await send(`${link.url}/api/pdv/anexos/${id}`, { redirect: 'error', signal: AbortSignal.timeout(30_000), headers: { authorization: 'Bearer ' + link.token } });
    if (r.status === 404) { await r.arrayBuffer(); continue; }
    if (r.status !== 200) break;
    const b = Buffer.from(await r.arrayBuffer()), ext = b.length <= LIMIT ? typeOf(b) : null;
    if (!ext || !db.isOpen) continue;
    mkdirSync(dir, { recursive: true });
    const name = `${id}.${ext}`, tmp = join(dir, name + '.parte');
    writeFileSync(tmp, b); renameSync(tmp, join(dir, name));
    db.prepare("UPDATE service_order_files SET file = ? WHERE id = ? AND file = ''").run(name, id); n++;
  }
  return n;
}
export function readPhoto(db: Db, id: string): { body: Buffer; type: string } | null {
  const r = db.prepare("SELECT file FROM service_order_files WHERE id = ? AND file <> ''").get(id) as { file: string } | undefined, dir = photosDir(db);
  if (!r || !dir || !/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(r.file) || !existsSync(join(dir, r.file))) return null;
  return { body: readFileSync(join(dir, r.file)), type: MIME[r.file.split('.')[1]] };
}
