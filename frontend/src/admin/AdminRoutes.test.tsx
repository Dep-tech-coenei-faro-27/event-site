// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { MAIN_ID } from '../components/SkipLink';
import { REDIRECT_DELAY_MS, redirectDelay } from './redirectDelay';
import { NO_DEPARTMENT, LOGIN_REQUIRED, NOT_SIGNED_IN, SESSION_EXPIRED, SLOW, meWith, openAdmin } from '../test/adminRender';
import { AREAS } from './areas';
import { json } from '../test/adminApiStub';

afterEach(() => {
  cleanup();
  redirectDelay.ms = REDIRECT_DELAY_MS;
  vi.unstubAllGlobals();
  document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
});

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };

describe('/admin dentro da aplicação', () => {
  it('fica fora da barra, do rodapé e do <main> do site', async () => {
    const { container } = openAdmin('/admin');
    await screen.findByRole('heading', { level: 1, name: /Olá, Rita/ }, SLOW);
    expect(container.querySelector('footer')).toBeNull();
    expect(container.querySelectorAll('main')).toHaveLength(1); // o do painel
    expect(screen.getAllByRole('navigation')).toHaveLength(1); // o menu do painel, não a barra do site
    expect(screen.getByRole('navigation', { name: 'Painel' })).toBeTruthy();
    expect(container.querySelector(`#${MAIN_ID}`)?.tagName).toBe('MAIN');
  });

  // Cada página do painel, em cada estado: um e um só <h1> e zero violações do axe.
  const pages: Array<[string, string, Parameters<typeof openAdmin>[1], RegExp]> = [
    ['início', '/admin', {}, /Olá, Rita/],
    ['página que não existe', '/admin/nada', {}, /não existe no painel/],
    ['entrada', '/admin/entrar', { 'GET /admin/me': LOGIN_REQUIRED }, /Entrar no painel/],
    ['entrada com a sessão gasta', '/admin/entrar?motivo=sessao', { 'GET /admin/me': SESSION_EXPIRED }, /Entrar no painel/],
    ['sem permissão', '/admin/sem-permissao', { 'GET /admin/me': LOGIN_REQUIRED, 'GET /admin/session': json(200, { eligible: false, active: false }) }, /Sem permissão para entrar/],
    ['a redirecionar (sem conta no site)', '/admin', { 'GET /auth/me': NOT_SIGNED_IN, 'GET /admin/me': LOGIN_REQUIRED }, /A redirecionar/],
    ['erro ao abrir', '/admin', { 'GET /admin/me': json(500, {}) }, /Não foi possível abrir o painel/],
  ];
  it.each(pages)('%s: um <h1> e zero violações do axe', async (_name, path, routes, heading) => {
    const { container } = openAdmin(path, routes);
    await screen.findByRole('heading', { level: 1, name: heading }, SLOW);
    await waitFor(() => expect(screen.queryByText(/a carregar/i)).toBeNull());
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
  });

  it('sem sessão no site, o painel mostra a página «A redirecionar» e segue para o início de sessão do site', async () => {
    redirectDelay.ms = 1500; // a página de transição segue sozinha
    openAdmin('/admin', { 'GET /auth/me': NOT_SIGNED_IN, 'GET /admin/me': LOGIN_REQUIRED });
    await screen.findByRole('heading', { level: 1, name: /A redirecionar/ }, SLOW);
    expect(screen.getByText('Login necessário para aceder a esta página.')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/admin/entrar'); // ainda não saiu: dá tempo de ler
    await screen.findByText(/Bem-vindo de volta/, {}, SLOW);
    expect(screen.getByTestId('where').textContent).toBe('/conta');
  });

  it('sem departamento (com sessão do painel) vai a «Sem permissão»', async () => {
    openAdmin('/admin', { 'GET /admin/me': NO_DEPARTMENT, 'GET /admin/session': json(200, { eligible: false, active: false }) });
    await screen.findByRole('heading', { level: 1, name: /Sem permissão para entrar/ }, SLOW);
    expect(screen.getByTestId('where').textContent).toBe('/admin/sem-permissao');
  });

  it('põe noindex enquanto está aberto e tira-o ao sair', async () => {
    const { unmount } = openAdmin('/admin');
    await screen.findByRole('heading', { level: 1 }, SLOW);
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, nofollow');
    unmount();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it('o site público não pede nada do painel', async () => {
    const { calls } = openAdmin('/equipa');
    await screen.findByRole('navigation', {}, SLOW);
    expect(calls.some((c) => c.path.startsWith('/admin'))).toBe(false);
    expect(document.head.querySelector('meta[name="robots"][content*="noindex"]')).toBeNull();
  });
});

describe('os cartões do início abrem a página', () => {
  // Um cartão visível com uma permissão que a rota não aceita dá «Sem permissão» a quem lá carrega.
  const links = AREAS.flatMap((area) => (area.path ? area.anyOf.map((permission) => [area.label, permission, area.path!] as const) : []));
  it.each(links)('%s, só com %s', async (_label, permission, path) => {
    openAdmin(path, { 'GET /admin/me': meWith([permission]) });
    await screen.findByRole('navigation', { name: 'Painel' }, SLOW);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeTruthy(), SLOW);
    expect(screen.queryByRole('heading', { name: /Sem permissão para esta página/ })).toBeNull();
  });
});
