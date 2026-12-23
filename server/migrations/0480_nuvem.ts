import type {Migration} from './index.ts';
// Fila para a nuvem: guarda a versão e a marca do que já foi aceito. O conteúdo é sempre refeito a partir do banco.
export default {version:480,name:'app do dono: fila de envio',sql:`
CREATE TABLE cloud_sent (
  key TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  hash TEXT NOT NULL,
  sent_at INTEGER NOT NULL
) STRICT;
`} satisfies Migration;
