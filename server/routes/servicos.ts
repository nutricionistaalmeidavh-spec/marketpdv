import { registerRoute } from '../routes.ts';
import { storeProfile } from '../commands/servicos.ts';
import { listOrders } from '../modules/servicos/repo.ts';

registerRoute({ method: 'GET', path: '/api/store', permission: 'sale', handler: ({ db }) => storeProfile(db) });
registerRoute({ method: 'GET', path: '/api/orders', permission: 'sale', handler: ({ db }) => ({ orders: listOrders(db) }) });
