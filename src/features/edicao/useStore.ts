import { useEffect, useState } from 'react';
import { api } from '../../api/client.ts';
import { DEFAULT_STORE, type StoreProfile } from './edicao.ts';

const KEY = 'marketpdv:loja';
const EVENT = 'marketpdv:loja';

function initial(online: boolean): StoreProfile {
  if (!online) return new URLSearchParams(location.search).get('edicao') === 'servicos' ? { edition: 'servicos', name: 'Loja Exemplo', niche: 'cftv' } : DEFAULT_STORE;
  // Última edição conhecida, para a tela não abrir com uma cor e trocar em seguida.
  try { return { ...DEFAULT_STORE, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return DEFAULT_STORE; }
}

export const announceStore = (s: StoreProfile) => dispatchEvent(new CustomEvent(EVENT, { detail: s }));

export function useStore(online: boolean): StoreProfile {
  const [store, setStore] = useState(() => initial(online));
  useEffect(() => {
    if (!online) return;
    const apply = (s: StoreProfile) => {
      localStorage.setItem(KEY, JSON.stringify(s));
      setStore((old) => (old.edition === s.edition && old.name === s.name && old.niche === s.niche ? old : s));
    };
    const on = (e: Event) => apply((e as CustomEvent<StoreProfile>).detail);
    addEventListener(EVENT, on);
    api.get<StoreProfile>('/api/store').then(apply).catch(() => { /* mantém a última edição conhecida */ });
    return () => removeEventListener(EVENT, on);
  }, [online]);
  useEffect(() => { document.documentElement.dataset.edicao = store.edition; }, [store.edition]);
  return store;
}
