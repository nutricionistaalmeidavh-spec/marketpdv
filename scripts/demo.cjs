// Demonstração no navegador: npm run build && npm run demo. Banco temporário, apagado ao sair.
const { mkdtempSync, rmSync } = require('node:fs');
const { spawn } = require('node:child_process');
const path = require('node:path');
const dir = mkdtempSync(path.join(require('node:os').tmpdir(), 'marketpdv-demo-')), root = path.join(__dirname, '..');
const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(root, 'server/main.ts')], { stdio: 'inherit', env: { ...process.env, MARKETPDV_DEMO: '1', MARKETPDV_DATA: dir, MARKETPDV_PORT: process.env.MARKETPDV_PORT || '4319', MARKETPDV_STATIC: path.join(root, 'dist') } });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => p.kill(s));
p.on('exit', (c) => { rmSync(dir, { recursive: true, force: true }); process.exit(c ?? 0); });
