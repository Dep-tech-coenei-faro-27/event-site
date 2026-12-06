import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../utils/AuthContext';
import { useAuth } from '../utils/useAuth';
import { ME, SITE_USER, countCalls, json, stubFetch, type Call, type Handler } from '../test/adminApiStub';
import { adminApi } from './adminApi';
import { AdminProvider } from './AdminContext';
import { useAdmin } from './useAdmin';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Probe() {
  const { state, profile, can, refresh } = useAdmin();
  const navigate = useNavigate();
  const auth = useAuth();
  return (
    <div>
      <p data-testid="state">{state.status === 'login_required' ? `login_required:${state.expired}` : state.status}</p>
      <p data-testid="name">{profile?.name ?? '-'}</p>
      <p data-testid="audit">{String(can('audit.read'))}</p>
      <p data-testid="billing">{String(can('billing.read'))}</p>
      <button onClick={() => navigate('/admin/acessos')}>ir</button>
      <button onClick={() => void refresh()}>reler</button>
      <button onClick={() => void auth.logout()}>sair</button>
      <button onClick={() => void adminApi.get('/audit').catch(() => {})}>auditoria</button>
    </div>
  );
}

function setup(routes: Record<string, Handler | Response>, { loggedIn = true } = {}) {
  const stub = stubFetch({
    'GET /auth/me': loggedIn ? json(200, SITE_USER) : json(401, { detail: 'Not authenticated. Missing access token cookie.' }),
    'POST /auth/logout': json(200, {}),
    ...routes,
  });
  render(
    <MemoryRouter initialEntries={['/admin']}>
      <AuthProvider>
        <Routes>
          <Route
            path="/admin/*"
            element={
              <AdminProvider>
                <Probe />
              </AdminProvider>
            }
          />
          <Route path="/conta" element={<p>login do site</p>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
  return stub;
}

const state = () => screen.getByTestId('state').textContent;
const meCalls = (calls: Call[]) => countCalls(calls, 'GET /admin/me');

describe('AdminProvider', () => {
  it('lê /admin/me e mostra o perfil e as permissões', async () => {
    setup({ 'GET /admin/me': json(200, ME) });
    expect(state()).toBe('loading');
    await waitFor(() => expect(state()).toBe('ready'));
    expect(screen.getByTestId('name').textContent).toBe('Rita Chefe');
    expect(screen.getByTestId('audit').textContent).toBe('true');
    expect(screen.getByTestId('billing').textContent).toBe('false'); // o que não veio, não se pode
  });

  it('pede /admin/me com o cabeçalho do painel', async () => {
    const { calls } = setup({ 'GET /admin/me': json(200, ME) });
    await waitFor(() => expect(state()).toBe('ready'));
    expect(calls.find((c) => c.path === '/admin/me')?.headers['X-Admin-Request']).toBe('1');
  });

  it.each([
    ['admin_login_required', 'login_required:false'],
    ['admin_session_expired', 'login_required:true'],
  ])('401 %s → entrar outra vez (%s), sem tocar na sessão do site', async (code, expected) => {
    const { calls } = setup({ 'GET /admin/me': json(401, { detail: { code, message: 'x' } }) });
    await waitFor(() => expect(state()).toBe(expected));
    expect(screen.queryByText('login do site')).toBeNull();
    expect(countCalls(calls, 'POST /auth/logout')).toBe(0);
  });

  it('403 (sem departamento) → denied', async () => {
    setup({ 'GET /admin/me': json(403, { detail: 'Administrator access is required.' }) });
    await waitFor(() => expect(state()).toBe('denied'));
    expect(screen.getByTestId('audit').textContent).toBe('false');
  });

  it.each([
    ['uma resposta vazia', json(200, {})],
    ['permissões em falta', json(200, { ...ME, permissions: null })],
  ])('%s → erro, nunca «sem permissões» em silêncio', async (_n, response) => {
    setup({ 'GET /admin/me': response });
    await waitFor(() => expect(state()).toBe('error'));
  });

  it('um erro do servidor → error; reler recupera', async () => {
    let fail = true;
    setup({ 'GET /admin/me': () => (fail ? json(500, {}) : json(200, ME)) });
    await waitFor(() => expect(state()).toBe('error'));
    fail = false;
    fireEvent.click(screen.getByText('reler'));
    await waitFor(() => expect(state()).toBe('ready'));
  });

  it('volta a ler /admin/me a cada mudança de página (as permissões mudam)', async () => {
    let permissions = ['audit.read'];
    const { calls } = setup({ 'GET /admin/me': () => json(200, { ...ME, permissions }) });
    await waitFor(() => expect(state()).toBe('ready'));
    expect(screen.getByTestId('audit').textContent).toBe('true');

    permissions = ['billing.read']; // retiraram-lhe um acesso e deram-lhe outro
    fireEvent.click(screen.getByText('ir'));
    await waitFor(() => expect(screen.getByTestId('audit').textContent).toBe('false'));
    expect(screen.getByTestId('billing').textContent).toBe('true');
    expect(meCalls(calls)).toBe(2);
  });

  it('se perdeu o último departamento a meio, passa a «denied»', async () => {
    let denied = false;
    setup({
      'GET /admin/me': () => (denied ? json(403, { detail: 'Administrator access is required.' }) : json(200, ME)),
    });
    await waitFor(() => expect(state()).toBe('ready'));
    denied = true;
    fireEvent.click(screen.getByText('ir'));
    await waitFor(() => expect(state()).toBe('denied'));
    expect(screen.getByTestId('name').textContent).toBe('-'); // nada do perfil antigo
  });

  it('uma falha passageira ao reler não deita fora quem já estava dentro', async () => {
    let fail = false;
    setup({ 'GET /admin/me': () => (fail ? json(503, {}) : json(200, ME)) });
    await waitFor(() => expect(state()).toBe('ready'));
    fail = true;
    fireEvent.click(screen.getByText('ir'));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([u]) => String(u).endsWith('/admin/me'))).toHaveLength(2));
    expect(state()).toBe('ready');
  });

  it('a resposta atrasada de uma página antiga não sobrepõe a da página nova', async () => {
    const resolvers: Array<(r: Response) => void> = [];
    setup({ 'GET /admin/me': () => new Promise<Response>((resolve) => resolvers.push(resolve)) });
    await waitFor(() => expect(resolvers).toHaveLength(1));
    fireEvent.click(screen.getByText('ir')); // segundo pedido
    await waitFor(() => expect(resolvers).toHaveLength(2));
    await act(async () => {
      resolvers[1](json(200, { ...ME, name: 'Nova' }));
    });
    await waitFor(() => expect(screen.getByTestId('name').textContent).toBe('Nova'));
    await act(async () => {
      resolvers[0](json(200, { ...ME, name: 'Antiga' }));
    });
    expect(screen.getByTestId('name').textContent).toBe('Nova');
  });

  it('um 401 da sessão do painel noutro pedido limpa o perfil', async () => {
    setup({
      'GET /admin/me': json(200, ME),
      'GET /admin/audit': json(401, { detail: { code: 'admin_session_expired', message: 'x' } }),
    });
    await waitFor(() => expect(state()).toBe('ready'));
    fireEvent.click(screen.getByText('auditoria'));
    await waitFor(() => expect(state()).toBe('login_required:true'));
    expect(screen.getByTestId('name').textContent).toBe('-');
  });

  it('um 403 de «sem permissão» noutro pedido faz reler /admin/me', async () => {
    const { calls } = setup({
      'GET /admin/me': json(200, ME),
      'GET /admin/audit': json(403, { detail: 'You do not have permission to do this.' }),
    });
    await waitFor(() => expect(state()).toBe('ready'));
    fireEvent.click(screen.getByText('auditoria'));
    await waitFor(() => expect(meCalls(calls)).toBe(2));
  });

  it('um 401 genérico (a sessão do site acabou) NÃO leva ao login do site: o painel trata', async () => {
    let siteAlive = true;
    setup({
      'GET /auth/me': () =>
        siteAlive ? json(200, SITE_USER) : json(401, { detail: 'Invalid or expired token' }),
      'GET /admin/me': json(200, ME),
      'GET /admin/audit': json(401, { detail: 'Invalid or expired token' }),
    });
    await waitFor(() => expect(state()).toBe('ready'));
    siteAlive = false;
    fireEvent.click(screen.getByText('auditoria'));
    // Sem sessão no site também (o /auth/me confirmou-o): o painel pede a entrada, sem perfil antigo.
    await waitFor(() => expect(state()).toBe('login_required:false'));
    expect(screen.getByTestId('name').textContent).toBe('-');
    expect(screen.queryByText('login do site')).toBeNull(); // quem decide o destino é o ecrã de entrada
  });

  it('sem sessão no site: nunca pede /admin/me e fica a pedir entrada', async () => {
    const { calls } = setup({ 'GET /admin/me': json(200, ME) }, { loggedIn: false });
    await waitFor(() => expect(state()).toBe('login_required:false'));
    expect(meCalls(calls)).toBe(0);
  });

  it('ao sair do site, o perfil desaparece de imediato', async () => {
    setup({ 'GET /admin/me': json(200, ME) });
    await waitFor(() => expect(state()).toBe('ready'));
    fireEvent.click(screen.getByText('sair'));
    await waitFor(() => expect(screen.queryByTestId('state')).toBeNull()); // foi para /conta
    expect(screen.getByText('login do site')).toBeTruthy();
  });
});
