import { useState, type SyntheticEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import LoadStatus from './ui/LoadStatus';
import { formMessage, NETWORK_MESSAGE, useAuthForm } from '../utils/authForm';
import { adminLoadErrorMessage } from './loadError';
import { retryAfterMessage } from '../utils/RetryAfter';
import { usePageMeta } from '../utils/usePageMeta';
import { useAuth } from '../utils/useAuth';
import { AdminError, adminApi } from './adminApi';
import AdminCard, { CARD_BUTTON, CARD_LINK, CARD_LINK_BUTTON, CARD_TEXT, CARD_TITLE } from './AdminCard';
import { CODE } from './errors';
import { ADMIN_NO_ACCESS, safeAdminTarget } from './routes';
import { useAdmin } from './useAdmin';
import AdminRedirectNotice from './AdminRedirectNotice';
import { useEligibility } from './useEligibility';

/**
 * A entrada do painel: quem já tem conta iniciada no site só escreve a palavra-passe outra vez.
 * O servidor volta a verificar a palavra-passe e o departamento. Nunca salta o formulário só porque
 * o site diz que há sessão: só avança quando `/admin/me` responde 200 (senão haveria um ciclo com a
 * sessão do painel gasta).
 */
export default function AdminEntry() {
  usePageMeta('Entrar no painel · ENEI 2027', 'Entrada no painel de administração do ENEI 2027.');
  const auth = useAuth();
  const admin = useAdmin();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const target = safeAdminTarget(location.state);

  const [password, setPassword] = useState('');
  const { eligible, error: statusError, retry: retryStatus } = useEligibility();
  const { pending, errors, fail, submit, formRef, alertRef } = useAuthForm();

  const authRefresh = auth.refresh;

  const onSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submit(async () => {
      try {
        await adminApi.post('/session', { password });
        setPassword('');
        await admin.refresh();
        navigate(target, { replace: true });
      } catch (error) {
        if (!(error instanceof AdminError)) return fail(formMessage(NETWORK_MESSAGE));
        if (error.code === CODE.PASSWORD_INCORRECT) return fail({ fields: { password: [error.message] }, message: null });
        if (error.code === CODE.ADMIN_REQUIRED) return void navigate(ADMIN_NO_ACCESS, { replace: true });
        if (error.status === 401) return void authRefresh(); // a sessão do site acabou
        if (error.status === 429) return fail(formMessage(retryAfterMessage(error.retryAfter, 'Demasiadas tentativas.')));
        return fail(formMessage(error.message));
      }
    });
  };

  if (auth.loading) return <LoadStatus state="loading" />;
  if (!auth.user) {
    // Não se sabe se há sessão (rede, servidor): não é «sem sessão», por isso não vai ao login.
    if (auth.error) {
      return (
        <AdminCard>
          <LoadStatus
            state="error"
            titleLevel={1}
            title="Não foi possível confirmar a tua sessão."
            message={adminLoadErrorMessage(auth.error)}
            onRetry={() => void auth.retry()}
          />
        </AdminCard>
      );
    }
    // O painel pede primeiro a conta do site; depois de entrar volta-se aqui.
    // Uma página de transição (explica e segue sozinha). O destino pedido vai junto (já validado):
    // depois de entrar no site, o início de sessão volta diretamente a essa página do painel, que
    // passa pela entrada se for preciso. (O início de sessão do site junta `pathname`, `search` e
    // `hash`; o destino já traz a pesquisa e a âncora.)
    return <AdminRedirectNotice to="/conta" state={{ from: { pathname: target, search: '', hash: '' } }} />;
  }

  if (admin.state.status === 'ready') return <Navigate to={target} replace />;
  if (admin.state.status === 'denied' || eligible === false) return <Navigate to={ADMIN_NO_ACCESS} replace />;

  if (statusError) {
    return (
      <AdminCard>
        <LoadStatus
          state="error"
          titleLevel={1}
          title="Não foi possível abrir a entrada do painel."
          message={adminLoadErrorMessage(statusError)}
          onRetry={retryStatus}
        />
      </AdminCard>
    );
  }
  if (eligible === null || admin.state.status === 'loading') return <LoadStatus state="loading" />;

  const expired = params.get('motivo') === 'sessao' || (admin.state.status === 'login_required' && admin.state.expired);
  const passwordError = errors.fields.password?.[0];

  return (
    <AdminCard>
      <h1 className={CARD_TITLE}>Entrar no painel</h1>
      <p className={CARD_TEXT}>
        Entras como <strong className="text-branco">{auth.user.name}</strong> ({auth.user.email}). Escreve a tua
        palavra-passe para continuar.
      </p>
      {expired && (
        <p role="status" className="note">
          A sessão do painel terminou. Volta a escrever a palavra-passe para entrar.
        </p>
      )}

      <form ref={formRef} onSubmit={onSubmit} noValidate className="grid gap-3">
        <label className="field">
          <span>Palavra-passe</span>
          <input
            type="password"
            name="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            autoFocus
            required
            maxLength={128}
            aria-invalid={passwordError ? true : undefined}
            aria-describedby={passwordError ? 'admin-password-error' : undefined}
            className="input"
          />
          {passwordError && (
            <span id="admin-password-error" className="error-text">
              {passwordError}
            </span>
          )}
        </label>

        {errors.message && (
          <p ref={alertRef} role="alert" tabIndex={-1} className="note bad">
            {errors.message}
          </p>
        )}

        <button type="submit" disabled={pending || password === ''} aria-busy={pending} className={CARD_BUTTON}>
          {pending ? 'A entrar…' : 'Entrar no painel'}
        </button>
      </form>

      <p className="adm-card-actions">
        <Link to="/" className={CARD_LINK}>
          Voltar ao site
        </Link>
        <button
          type="button"
          onClick={() => void auth.logout()}
          className={CARD_LINK_BUTTON}
        >
          Não és tu? Sair
        </button>
      </p>
    </AdminCard>
  );
}
