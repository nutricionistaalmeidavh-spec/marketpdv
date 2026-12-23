// Entrada do servidor local: `npm run server` (dados em ./data ou em MARKETPDV_DATA).
import {makePrintWorker} from './modules/peripherals/runtime.ts';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openDb, transaction } from './db.ts';
import { createLocalServer, listen } from './http.ts';
import { backupBeforeMigrate, backupDirOf } from './backup.ts';
import { createLanServer, listenLan } from './lan.ts';
import { lanConfig } from './modules/rede/lan-config.ts';
import { runContracts } from './modules/servicos/contratos.ts';
import { emitChange } from './modules/rede/events.ts';
import { createBridge } from './modules/nuvem/ponte.ts';
import { startFiscal } from './modules/fiscal/runtime.ts';
import { isDemo, seedDemo } from './demo.ts';
import { getLicense } from './modules/licenca/instancia.ts';

const dataDir = resolve(process.env.MARKETPDV_DATA || 'data');
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const license = getLicense();
void license.revalidate();
setInterval(() => void license.revalidate(), 24 * 60 * 60 * 1000).unref();
const dbPath = join(dataDir, 'marketpdv.db');
// Atualização com migrations novas: guarda uma cópia antes de mexer no esquema.
const db = openDb(dbPath, { beforeMigrate: backupBeforeMigrate(backupDirOf(dataDir)) });
if (isDemo() && seedDemo(db)) console.log('Demonstração: loja fictícia criada');
// MARKETPDV_STATIC (app instalado): também serve a tela de dist/.
let currentDb = db;
let printing=false;
// Nota fiscal: sem o módulo instalado, a fila fica vazia e nada muda.
const fiscal = startFiscal(() => currentDb);
let lanServer: ReturnType<typeof createLanServer> | null = null;
const server = createLocalServer({ db, dbPath, dataDir, staticDir: process.env.MARKETPDV_STATIC || undefined, onDbReplaced: (d) => (currentDb = d),canRestore:()=>!printing&&!lanServer&&!fiscal.busy() });
const port = await listen(server, Number(process.env.MARKETPDV_PORT || 4317));
console.log(`MarketPDV servidor local em http://127.0.0.1:${port} (dados: ${dataDir})`);

// Rede local (P3): só sobe se o administrador ligou e gerou o certificado. Mudanças valem no próximo início.
const lan = lanConfig(db);
if (lan.enabled && lan.cert && lan.key) {
  lanServer = createLanServer({ db: () => currentDb, tls: { cert: lan.cert, key: lan.key }, staticDir: process.env.MARKETPDV_STATIC || resolve('dist') });
  const lanPort = await listenLan(lanServer.server, lan.port);
  console.log(`Rede local ligada em https://<ip-da-loja>:${lanPort}`);
}

let workerDb=currentDb;let worker=makePrintWorker(workerDb);
const printerTimer=setInterval(async()=>{if(printing)return;printing=true;try{if(workerDb!==currentDb){workerDb=currentDb;worker=makePrintWorker(workerDb);}await worker();}catch(e){console.error('Fila de impressão:',(e as Error).message);}finally{printing=false;}},1000);
// App do dono: envia o retrato da loja quando há ligação feita pelo administrador.
const bridge = createBridge({ db: () => currentDb });
// Contratos: confere ao abrir e de hora em hora.
const contracts=()=>{try{if(currentDb.isOpen){const r=transaction(currentDb,()=>runContracts(currentDb,Date.now()));if(r.charges||r.visits)emitChange('financeiro','vendas');}}catch(e){console.error('Contratos:',(e as Error).message);}};
contracts();const contractTimer=setInterval(contracts,3600_000);
let stopping=false;

const stop = () => {if(stopping)return;stopping=true;clearInterval(printerTimer);clearInterval(contractTimer);bridge.stop();fiscal.stop();lanServer?.close();server.close(()=>{const until=Date.now()+5000;const drain=()=>{if((printing||fiscal.busy())&&Date.now()<until){setTimeout(drain,50);return;}if(currentDb.isOpen)currentDb.close();process.exit(0);};drain();});};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
