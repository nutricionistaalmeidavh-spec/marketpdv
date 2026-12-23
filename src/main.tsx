import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AuthGate, useSession } from './auth/AuthGate.tsx';
import './styles.css';

// A Gestão (P2) carrega sob demanda para não pesar na abertura do caixa.
const GestaoApp = lazy(() => import('./features/gestao/GestaoApp.tsx'));

function Root() {
  const [gestao, setGestao] = useState(() => location.hash.startsWith('#/gestao'));
  useEffect(() => {
    const on = () => setGestao(location.hash.startsWith('#/gestao'));
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  // Quem não vende (estoquista) trabalha só na própria aba.
  const { user, online } = useSession(), only = online && !!user && !user.effectivePermissions.includes('sale') && user.effectivePermissions.includes('picking');
  useEffect(() => { if (only && !gestao) location.hash = '#/gestao/separacao'; }, [only, gestao]);
  if (only && !gestao) return null;
  return gestao ? (
    <Suspense fallback={null}>
      <GestaoApp />
    </Suspense>
  ) : (
    <App />
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthGate>
      <Root />
    </AuthGate>
  </StrictMode>,
);
