// Arquivos da tela (build do Vite em dist/) servidos pelo próprio servidor local no app instalado:
// a janela do Electron abre http://127.0.0.1:4317 e /api fica na mesma origem (cookie SameSite=Strict).
import { readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import type { ServerResponse } from 'node:http';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

/** Serve `pathname` de `root`; SPA cai no index.html. Devolve false se não achou nada. */
export function serveStatic(root: string, pathname: string, res: ServerResponse): boolean {
  let rel: string;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  const base = normalize(root + sep);
  let file = normalize(join(base, rel));
  if (!file.startsWith(base)) return false; // ../ fora da pasta
  try {
    if (!statSync(file).isFile()) file = join(base, 'index.html');
  } catch {
    file = join(base, 'index.html');
  }
  let body: Buffer;
  try {
    body = readFileSync(file);
  } catch {
    return false;
  }
  const html = file.endsWith('.html');
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': html ? 'no-store' : 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    ...(html ? { 'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" } : {}),
  });
  res.end(body);
  return true;
}
