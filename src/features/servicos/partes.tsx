// Peças de tela comuns às ordens de serviço.
import type { ReactNode } from 'react';
import { Modal } from '../../components/Modal.tsx';
import type { Product } from '../../domain/types.ts';
import type { Orders } from './useOrders.ts';

export const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace('.', '') : '');
export const nameOf = (p?: Product) => (p ? `${p.name} ${p.detail}`.trim() : 'Item inativo');
export const milli = (v: string) => Math.round(Number(v.replace(',', '.')) * 1000);
export const dateBR = (d: string) => d.split('-').reverse().join('/');

export function StepModal({ title, orders, onBack, action, disabled, danger, onSubmit, children }: { title: string; orders: Pick<Orders, 'busy' | 'error'>; onBack: () => void; action: string; disabled?: boolean; danger?: boolean; onSubmit: () => void; children: ReactNode }) {
  return <Modal title={title} width={560} onClose={() => { if (!orders.busy) onBack(); }} footer={<><button className="btn" disabled={orders.busy} onClick={onBack}>Voltar</button><button className={danger ? 'btn danger' : 'btn primary'} disabled={orders.busy || disabled} onClick={onSubmit}>{action}</button></>}>
    <div className="os-form">{children}</div>{orders.error && <p className="os-error" role="alert">{orders.error}</p>}
  </Modal>;
}
