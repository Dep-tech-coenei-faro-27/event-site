import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../utils/AuthContext';
import { ME, SITE_USER, json, stubFetch, type Handler } from '../test/adminApiStub';
import { AdminProvider } from './AdminContext';
import RequirePermission from './RequirePermission';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{pathname + search}</p>;
}

function setup(me: Handler | Response) {
  stubFetch({ 'GET /auth/me': json(200, SITE_USER), 'GET /admin/me': me });
  render(
    <MemoryRouter initialEntries={['/admin/acessos']}>
      <AuthProvider>
        <AdminProvider>
          <Routes>
            <Route
              path="/admin/acessos"
              element={
                <RequirePermission permission="access.manage">
                  <h1>Acessos</h1>
                </RequirePermission>
              }
            />
            <Route path="*" element={<Where />} />
          </Routes>
        </AdminProvider>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('RequirePermission', () => {
  it('mostra a página a quem tem a permissão', async () => {
    setup(json(200, ME));
    await screen.findByRole('heading', { name: 'Acessos' });
  });

  it('com departamento mas sem esta permissão: aviso dentro do painel, sem a página', async () => {
    setup(json(200, { ...ME, permissions: ['audit.read'] }));
    await screen.findByRole('heading', { name: /Sem permissão para esta página/ });
    expect(screen.queryByRole('heading', { name: 'Acessos' })).toBeNull();
  });

  it('sem sessão do painel vai à entrada', async () => {
    setup(json(401, { detail: { code: 'admin_login_required', message: 'x' } }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/admin/entrar'));
  });

  it('com a sessão do painel gasta vai à entrada com o motivo', async () => {
    setup(json(401, { detail: { code: 'admin_session_expired', message: 'x' } }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/admin/entrar?motivo=sessao'));
  });

  it('sem departamento vai a «Sem permissão»', async () => {
    setup(json(403, { detail: 'Administrator access is required.' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/admin/sem-permissao'));
  });

  it('enquanto carrega não mostra a página', async () => {
    setup(() => new Promise<Response>(() => {}));
    await screen.findByRole('status');
    expect(screen.queryByRole('heading', { name: 'Acessos' })).toBeNull();
  });

  it('com um erro do servidor mostra «Tentar novamente», nunca a página', async () => {
    setup(json(500, {}));
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: /tentar novamente/i })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Acessos' })).toBeNull();
  });

  it('uma resposta de /admin/me que não encaixa nunca dá acesso', async () => {
    setup(json(200, {}));
    await screen.findByRole('alert');
    expect(screen.queryByRole('heading', { name: 'Acessos' })).toBeNull();
  });
});
