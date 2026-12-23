// Licença vencida bloqueia antes de o cliente pagar, nunca depois.
import type { Db } from '../../db.ts';
import { check } from '../../errors.ts';
import { getLicense } from '../licenca/instancia.ts';

/** Já existe cobrança para este identificador? Continuar uma cobrança aberta é sempre permitido. */
const started = (db: Db, id: string) => !!db.prepare('SELECT 1 FROM checkout_pix WHERE id = ? UNION ALL SELECT 1 FROM checkout_point WHERE id = ?').get(id, id);
export const mayCharge = (db: Db, id: string) => check(getLicense().status().usable || started(db, id), 'Licença vencida. Regularize em Gestão > Licença para voltar a vender');
export const paidCheckout = (db: Db, id: string) => !!db.prepare("SELECT 1 FROM checkout_pix WHERE id = ? AND status = 'pago' AND sale_id IS NULL UNION ALL SELECT 1 FROM checkout_point WHERE id = ? AND status = 'processed' AND sale_id IS NULL").get(id, id);
