import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import LoadStatus from './ui/LoadStatus';
import { adminLoadErrorMessage } from './loadError';
import { ADMIN_NO_ACCESS, entryPath } from './routes';
import { useAdmin } from './useAdmin';

/**
 * Deixa passar só quem tem sessão do painel e algum departamento. Sem sessão do painel vai à
 * entrada (a página pedida fica no estado do router, para voltar a ela); sem departamento vai a
 * «Sem permissão»; com um erro de rede ou do servidor mostra «Tentar novamente». Não decide
 * permissões de cada página (isso é o `RequirePermission`); o servidor decide a cada pedido.
 */
export default function AdminGate({ children }: { children?: ReactNode }) {
  const { state, refresh } = useAdmin();
  const location = useLocation();

  switch (state.status) {
    case 'loading':
      return <LoadStatus state="loading" />;
    case 'login_required':
      return <Navigate to={entryPath(state.expired)} replace state={{ from: location }} />;
    case 'denied':
      return <Navigate to={ADMIN_NO_ACCESS} replace />;
    case 'error':
      return (
        <main className="adm adm-solo">
          <LoadStatus
            state="error"
            titleLevel={1}
            title="Não foi possível abrir o painel."
            message={adminLoadErrorMessage(state.error)}
            onRetry={() => void refresh()}
          />
        </main>
      );
    case 'ready':
      return <>{children ?? <Outlet />}</>;
  }
}
