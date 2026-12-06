import { Link, Navigate, useLocation } from 'react-router-dom';
import LoadStatus from './ui/LoadStatus';
import { adminLoadErrorMessage } from './loadError';
import { usePageMeta } from '../utils/usePageMeta';
import { useAuth } from '../utils/useAuth';
import AdminCard, { CARD_BUTTON, CARD_LINK, CARD_LINK_BUTTON, CARD_TEXT, CARD_TITLE } from './AdminCard';
import { ADMIN_ENTRY, ADMIN_HOME } from './routes';
import { useAdmin } from './useAdmin';
import { useEligibility } from './useEligibility';

/** A conta está no site mas não tem nenhum departamento com acesso ao painel. */
export default function AdminNoAccess() {
  usePageMeta('Sem permissão · Painel ENEI 2027', 'Esta conta não tem acesso ao painel de administração.');
  const auth = useAuth();
  const admin = useAdmin();
  const location = useLocation();
  const { eligible, error, retry } = useEligibility();

  if (auth.loading || admin.state.status === 'loading') return <LoadStatus state="loading" />;
  // Sem conta no site não há nada a explicar: a entrada manda para o início de sessão.
  if (!auth.user) return <Navigate to={ADMIN_ENTRY} replace state={{ from: location }} />;
  // Afinal tem acesso (por exemplo, deram-lho entretanto): vai ao painel.
  if (admin.state.status === 'ready') return <Navigate to={ADMIN_HOME} replace />;

  // Só diz «sem permissão» a quem o servidor confirma que não tem departamento. Quem tem (e só
  // abriu esta página por engano ou pelo histórico) vai à entrada, em vez de ouvir uma mentira.
  if (admin.state.status !== 'denied') {
    if (eligible === true) return <Navigate to={ADMIN_ENTRY} replace />;
    if (error) {
      return (
        <AdminCard>
          <LoadStatus
            state="error"
            titleLevel={1}
            title="Não foi possível confirmar o acesso."
            message={adminLoadErrorMessage(error)}
            onRetry={retry}
          />
        </AdminCard>
      );
    }
    if (eligible === null) return <LoadStatus state="loading" />;
  }

  return (
    <AdminCard>
      <h1 className={CARD_TITLE}>Sem permissão para entrar no painel</h1>
      <p className={CARD_TEXT}>
        A conta <strong className="text-branco">{auth.user.email}</strong> não tem acesso à administração do ENEI.
      </p>
      <p className={CARD_TEXT}>
        Se devias ter, pede à equipa Tech ou ao Presidente que te deem acesso, ou escreve para{' '}
        <a href="mailto:geral@eneiconf.pt" className={CARD_LINK}>
          geral@eneiconf.pt
        </a>
        .
      </p>
      <p className="adm-card-actions">
        <Link to="/" className={CARD_BUTTON}>
          Voltar ao site
        </Link>
        <button
          type="button"
          onClick={() => void auth.logout()}
          className={CARD_LINK_BUTTON}
        >
          Sair da conta
        </button>
      </p>
    </AdminCard>
  );
}
