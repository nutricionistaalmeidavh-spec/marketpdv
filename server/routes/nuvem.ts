// Ligação com o app do dono: só o administrador, neste computador. A chave nunca volta para a tela.
import { registerRoute } from '../routes.ts';
import { audit } from '../audit.ts';
import { bridgeStatus, connect, disconnect } from '../modules/nuvem/ponte.ts';
import { storeProfile } from '../commands/servicos.ts';

registerRoute({ method: 'GET', path: '/api/nuvem', permission: 'settings', handler: ({ db }) => bridgeStatus(db) });
registerRoute({
  method: 'POST', path: '/api/nuvem/ligar', permission: 'settings',
  handler: async ({ db, body, user }) => {
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    await connect(db, { url: b.url, code: b.code, store: storeProfile(db).name });
    audit(db, { action: 'cloud.connect', userId: user!.id, userName: user!.name, detail: { url: bridgeStatus(db).url }, at: Date.now() });
    return bridgeStatus(db);
  },
});
registerRoute({
  method: 'POST', path: '/api/nuvem/desligar', permission: 'settings',
  handler: async ({ db, user }) => {
    await disconnect(db);
    audit(db, { action: 'cloud.disconnect', userId: user!.id, userName: user!.name, at: Date.now() });
    return bridgeStatus(db);
  },
});
