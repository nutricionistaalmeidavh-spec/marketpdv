import type {Migration} from './index.ts';
// Pedidos vindos do app do dono. A resposta fica guardada: se a confirmação se perder, o mesmo pedido não é aplicado de novo.
export default {version:490,name:'app do dono: pedidos recebidos',sql:`
CREATE TABLE cloud_inbox (
  id TEXT PRIMARY KEY,
  accepted INTEGER NOT NULL CHECK (accepted IN (0,1)),
  reply TEXT NOT NULL,
  at INTEGER NOT NULL,
  delivered INTEGER NOT NULL DEFAULT 0 CHECK (delivered IN (0,1))
) STRICT;
CREATE INDEX cloud_inbox_pending ON cloud_inbox(delivered, at);
`} satisfies Migration;
