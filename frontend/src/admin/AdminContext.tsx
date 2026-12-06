import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { setAdminUnauthorizedHandler } from '../utils/http';
import { useAuth } from '../utils/useAuth';
import { AdminError, adminApi, onAdminForbidden, onAdminSessionEnded } from './adminApi';
import { AdminContext, type AdminContextValue, type AdminState } from './adminContextValue';
import { CODE } from './errors';
import { parseProfile } from './adminProfile';
import type { Permission } from './permissions';

function stateFromError(error: unknown, previous: AdminState): AdminState {
  if (error instanceof AdminError) {
    if (error.status === 401) {
      // Só «nunca entrou no painel» não é uma sessão gasta: o resto (a do painel ou a do site) é.
      return { status: 'login_required', expired: error.code !== CODE.LOGIN_REQUIRED };
    }
    // Qualquer 403 de /admin/me: a conta não tem departamento (ou o email não está verificado).
    if (error.status === 403) return { status: 'denied' };
  }
  // Uma falha passageira ao reler não deita fora quem já estava dentro.
  return previous.status === 'ready' ? previous : { status: 'error', error };
}

/**
 * O estado do painel para quem o usa. Lê `/admin/me` ao abrir, **a cada mudança de página** e
 * depois de um 403 (as permissões mudam enquanto a página está aberta), valida a forma da resposta
 * e esquece tudo quando a sessão do painel ou a do site terminam. Montar com `key` = conta, para
 * que outra conta nunca veja o estado da anterior.
 */
export function AdminProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const { pathname } = useLocation();
  const [state, setState] = useState<AdminState>({ status: 'loading' });
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    controller.current?.abort(); // só conta a resposta do último pedido
    const mine = new AbortController();
    controller.current = mine;
    try {
      const raw = await adminApi.get<unknown>('/me', { signal: mine.signal, quiet: true });
      const profile = parseProfile(raw);
      if (!mine.signal.aborted) setState({ status: 'ready', profile });
    } catch (error) {
      if (!mine.signal.aborted) setState((previous) => stateFromError(error, previous));
    }
  }, []);

  const signedIn = auth.user !== null;
  const authLoading = auth.loading;
  const refreshAuth = auth.refresh;
  useEffect(() => {
    if (authLoading || !signedIn) return;
    void load();
    return () => controller.current?.abort();
  }, [authLoading, signedIn, pathname, load]);

  // A sessão do painel terminou (outro pedido recebeu o 401), ou a do site: tudo se limpa.
  useEffect(() => {
    const stopEnded = onAdminSessionEnded((error) =>
      setState({ status: 'login_required', expired: error.code === CODE.SESSION_EXPIRED }),
    );
    const stopForbidden = onAdminForbidden(() => void load());
    setAdminUnauthorizedHandler(() => {
      setState({ status: 'login_required', expired: true });
      void refreshAuth(); // a sessão do site também acabou: /auth/me confirma-o
    });
    return () => {
      stopEnded();
      stopForbidden();
      setAdminUnauthorizedHandler(null);
    };
  }, [load, refreshAuth]);

  // Sem sessão no site não há painel: nunca se mostra um perfil antigo.
  const effective = useMemo<AdminState>(
    () => (authLoading ? { status: 'loading' } : !signedIn ? { status: 'login_required', expired: false } : state),
    [authLoading, signedIn, state],
  );
  const profile = effective.status === 'ready' ? effective.profile : null;

  const can = useCallback((permission: Permission) => profile?.permissions.includes(permission) ?? false, [profile]);

  const value = useMemo<AdminContextValue>(
    () => ({ state: effective, profile, can, refresh: load }),
    [effective, profile, can, load],
  );

  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
}
