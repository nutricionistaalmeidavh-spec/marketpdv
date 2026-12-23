import { useEffect, useState } from 'react';
import { api } from '../../api/client.ts';

interface Status { mode: 'livre' | 'ativa' | 'avaliacao' | 'expirada' | 'revogada'; usable: boolean; daysLeft?: number; clockWarning?: boolean }
/** Aviso do caixa: antes de vencer e quando vence. O servidor é quem bloqueia. */
export function useLicenca(online: boolean): { blocked: boolean; text: string } {
  const [s, setS] = useState<Status | null>(null);
  useEffect(() => {
    if (!online) return;
    const load = () => void api.get<Status>('/api/licenca').then(setS, () => { /* sem resposta não muda o aviso */ });
    load(); addEventListener('focus', load); const t = setInterval(load, 30 * 60_000);
    return () => { clearInterval(t); removeEventListener('focus', load); };
  }, [online]);
  if (!s) return { blocked: false, text: '' };
  if (!s.usable) return { blocked: true, text: s.mode === 'revogada' ? 'Licença revogada: a venda está bloqueada. Consultas, caixa e backup continuam.' : s.clockWarning ? 'O relógio do computador voltou no tempo. Corrija a data do Windows para vender.' : 'Licença vencida: a venda está bloqueada. Consultas, caixa e backup continuam.' };
  return { blocked: false, text: s.mode === 'avaliacao' && s.daysLeft! <= 5 ? `A avaliação termina em ${s.daysLeft} ${s.daysLeft === 1 ? 'dia' : 'dias'}. Depois disso a venda é bloqueada.` : '' };
}
