// Instâncias de Pix dinâmico e TEF montadas a partir das configurações gravadas, uma por banco.
import type { Db } from '../../db.ts';
import { getSetting } from '../../db.ts';
import { createBcbPixGateway, createPixCharges, mtlsHttp } from './pix-dinamico.ts';
import { createTef, createTefSimulator } from './tef.ts';
import type { PixConfig } from './pix.ts';

interface Stored {
  pix: PixConfig | null;
  pixDinamico: { enabled: boolean; baseUrl: string; clientId: string; clientSecret: string; cert: string; key: string; ca?: string } | null;
  tef: { provider: 'simulador' } | null;
}

const cache = new WeakMap<Db, { pix: ReturnType<typeof createPixCharges> | null; tef: ReturnType<typeof createTef> | null }>();

export function resetPaymentRuntime(db: Db): void {
  cache.delete(db);
}

export function paymentRuntime(db: Db) {
  let r = cache.get(db);
  if (r) return r;
  const s = getSetting<Stored>(db, 'pagamentos', { pix: null, pixDinamico: null, tef: null });
  const gateway =
    s.pixDinamico?.enabled
      ? createBcbPixGateway({
          http: mtlsHttp(s.pixDinamico.baseUrl, { cert: s.pixDinamico.cert, key: s.pixDinamico.key, ca: s.pixDinamico.ca }),
          clientId: s.pixDinamico.clientId,
          clientSecret: s.pixDinamico.clientSecret,
        })
      : null;
  r = {
    pix: s.pix ? createPixCharges({ config: s.pix, gateway }) : null,
    tef: s.tef?.provider === 'simulador' ? createTef(createTefSimulator()) : null,
  };
  cache.set(db, r);
  return r;
}
