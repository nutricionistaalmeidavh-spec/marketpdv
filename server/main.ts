// Entrada do servidor local: `npm run server` (dados em ./data ou em MARKETPDV_DATA).
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openDb } from './db.ts';
import { createLocalServer, listen } from './http.ts';
import { backupBeforeMigrate, backupDirOf } from './backup.ts';

const dataDir = resolve(process.env.MARKETPDV_DATA || 'data');
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const dbPath = join(dataDir, 'marketpdv.db');
// Atualização com migrations novas: guarda uma cópia antes de mexer no esquema.
const db = openDb(dbPath, { beforeMigrate: backupBeforeMigrate(backupDirOf(dataDir)) });
// MARKETPDV_STATIC (app instalado): também serve a tela de dist/.
const server = createLocalServer({ db, dbPath, dataDir, staticDir: process.env.MARKETPDV_STATIC || undefined });
const port = await listen(server, Number(process.env.MARKETPDV_PORT || 4317));
console.log(`MarketPDV servidor local em http://127.0.0.1:${port} (dados: ${dataDir})`);

const stop = () => server.close(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
