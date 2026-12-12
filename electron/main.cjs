// Casca desktop do MarketPDV.
// - App instalado (ou MARKETPDV_SERVER=1): sobe o servidor local (server/main.ts) com o Node empacotado,
//   dados na pasta do usuário (%APPDATA%/MarketPDV/dados), e abre a janela em http://127.0.0.1:4317.
// - Desenvolvimento sem servidor: carrega o build do Vite (dist/) direto, em modo local.
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const {randomUUID}=require('node:crypto');
const { existsSync } = require('node:fs');
const path = require('node:path');
const update = require('./update.cjs');
const {trustedUrl,externalUrl,trustedIpc}=require('./security.cjs');
const LOCAL_FILE=require('node:url').pathToFileURL(path.join(__dirname,'..','dist','index.html')).pathname;
const trusted=(url)=>trustedUrl(url,useServer?ORIGIN:null,LOCAL_FILE);
const ipcTrusted=(event)=>trustedIpc(event,useServer?ORIGIN:null,LOCAL_FILE);

const PORT = Number(process.env.MARKETPDV_PORT || 4317);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(__dirname, '..');
const useServer = app.isPackaged || process.env.MARKETPDV_SERVER === '1';
let server = null;

// Uma instância só: duas abrindo o mesmo banco seria corrupção certa.
if (!app.requestSingleInstanceLock()) app.quit();

function nodeRuntime() {
  // Node 22 empacotado em resources/runtime (ver electron-builder.yml); em dev, o node do PATH.
  const bundled = path.join(process.resourcesPath || '', 'runtime', process.platform === 'win32' ? 'node.exe' : 'node');
  if(app.isPackaged){if(!existsSync(bundled))throw Error('Runtime local ausente. Reinstale o MarketPDV preservando os dados.');return bundled;}
  return process.env.MARKETPDV_NODE || 'node';
}

async function startServer() {
  const dataDir = path.join(app.getPath('userData'), 'dados');
  const instance=randomUUID();
  const env = {
    ...process.env,
    MARKETPDV_DATA: dataDir,
    MARKETPDV_INSTANCE: instance,
    MARKETPDV_PORT: String(PORT),
    MARKETPDV_STATIC: path.join(ROOT, 'dist'),
  };
  // A distribuição comercial exige licença; a chave pública vai em resources/licenca.jwk.json.
  const keyFile = path.join(process.resourcesPath || '', 'licenca.jwk.json');
  if (app.isPackaged && existsSync(keyFile)) {
    env.MARKETPDV_LICENSE = 'required';
    env.MARKETPDV_LICENSE_KEY = require('node:fs').readFileSync(keyFile, 'utf8');
  }
  server = spawn(nodeRuntime(), ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'server', 'main.ts')], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
  });
  let spawnError;
  server.on('error',e=>{spawnError=e;});
  server.on('exit', (code) => {
    if (code && !app.isQuitting) {
      dialog.showErrorBox('MarketPDV', 'O servidor local parou (código ' + code + '). Seus dados estão preservados; abra o MarketPDV de novo.');
      app.quit();
    }
  });
  for (let i = 0; i < 100; i++) {
    try {
      const r=await fetch(ORIGIN+'/api/health',{signal:AbortSignal.timeout(1000)});if(r.ok&&(await r.json()).instance===instance)return;
    } catch {
      /* subindo */
    }
    if(spawnError)throw spawnError;
    if(server.exitCode!==null)throw Error('Servidor local não iniciou. Verifique a porta '+PORT);
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('O servidor local não respondeu.');
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 860,
    minWidth: 1024,
    minHeight: 640,
    frame: false,
    backgroundColor: '#f3f5f8',
    title: 'MarketPDV',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  // Web Serial: escolha explícita da porta, apenas na origem local da aplicação.
  win.webContents.session.on('select-serial-port',(event,ports,contents,callback)=>{
    event.preventDefault();
    if(contents!==win.webContents||!contents.getURL().startsWith(ORIGIN+'/')||!ports.length){callback('');return;}
    const candidates=ports.slice(0,20);
    dialog.showMessageBox(win,{type:'question',title:'Balança serial',message:'Selecione a porta da balança',buttons:[...candidates.map(p=>p.displayName||p.portName||p.portId),'Cancelar'],cancelId:candidates.length,defaultId:candidates.length}).then(({response})=>callback(candidates[response]?.portId||''),()=>callback(''));
  });
  win.webContents.session.setPermissionCheckHandler((contents,permission,origin)=>permission==='serial'&&contents===win.webContents&&useServer&&origin===ORIGIN&&trusted(contents.getURL()));
  win.webContents.session.setPermissionRequestHandler((contents,permission,callback,details)=>callback(permission==='serial'&&contents===win.webContents&&useServer&&trusted(contents.getURL())&&details.isMainFrame===true));
  win.webContents.session.setDevicePermissionHandler(details=>useServer&&details.deviceType==='serial'&&details.origin===ORIGIN);
  // Links externos abrem no navegador do sistema, nunca dentro do app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    const external=externalUrl(url);if(external&&trusted(win.webContents.getURL()))void shell.openExternal(external).catch(()=>{});
    return { action: 'deny' };
  });
  const guardNavigation=(e,url)=>{if(!trusted(url))e.preventDefault();};
  win.webContents.on('will-navigate',guardNavigation);
  win.webContents.on('will-redirect',guardNavigation);
  win.webContents.on('will-attach-webview',e=>e.preventDefault());
  if (useServer) win.loadURL(ORIGIN + '/');
  else win.loadFile(path.join(ROOT, 'dist', 'index.html'));
  return win;
}

/** Aviso de atualização: nunca instala sem o usuário autorizar; falha de rede é silenciosa. */
async function checkForUpdate(win) {
  if (!app.isPackaged) return;
  try {
    const release = await update.latestRelease();
    if (!release || !update.isNewer(release.tag_name || '', app.getVersion())) return;
    const { response } = await dialog.showMessageBox(win, {
      type: 'info',
      buttons: ['Atualizar agora', 'Depois'],
      defaultId: 1,
      cancelId: 1,
      title: 'Atualização disponível',
      message: 'MarketPDV ' + release.tag_name + ' está disponível (você usa a ' + app.getVersion() + ').',
      detail: 'Feche o caixa antes de atualizar. Um backup do banco é feito automaticamente antes da nova versão mexer nos dados.',
    });
    if (response !== 0) return;
    const canUpdate=async()=>{const r=await fetch(ORIGIN+'/api/update/readiness',{signal:AbortSignal.timeout(5000)});return r.ok&&(await r.json()).ready===true;};
    if(!(await canUpdate())){dialog.showMessageBox(win,{type:'warning',message:'Feche os turnos e resolva pagamentos e impressões pendentes antes de atualizar.'});return;}
    const file = await update.downloadVerified(release, path.join(app.getPath('temp'), 'marketpdv-updates'));
    if (!(await update.verifyFile(file.file, file.sha256))) throw new Error('Checksum não confere');
    if(!(await canUpdate())){dialog.showMessageBox(win,{type:'warning',message:'Há operações abertas. Atualização adiada.'});return;}
    const error=await shell.openPath(file.file);if(error)throw Error(error);
    app.quit();
  } catch (e) {
    console.error('Atualização:', e.message);
  }
}

ipcMain.on('window:minimize', (e) => {if(ipcTrusted(e))BrowserWindow.fromWebContents(e.sender)?.minimize();});
ipcMain.on('window:maximize', (e) => {
  if(!ipcTrusted(e))return;
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w) (w.isMaximized() ? w.unmaximize() : w.maximize());
});
ipcMain.on('window:close', (e) => {if(ipcTrusted(e))BrowserWindow.fromWebContents(e.sender)?.close();});

app.on('second-instance', () => {
  const w = BrowserWindow.getAllWindows()[0];
  if (w) (w.isMinimized() && w.restore(), w.focus());
});

app.whenReady().then(async () => {
  try {
    if (useServer) await startServer();
  } catch (e) {
    dialog.showErrorBox('MarketPDV', e.message);
    return app.quit();
  }
  const win = createWindow();
  setTimeout(() => checkForUpdate(win), 15000);
});

app.on('before-quit', () => {
  app.isQuitting = true;
  if (server && !server.killed) server.kill();
});
app.on('window-all-closed', () => app.quit());
