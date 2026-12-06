// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REDIRECT_DELAY_MS, redirectDelay } from './redirectDelay';
import { json, countCalls } from '../test/adminApiStub';
import { LOGIN_REQUIRED, NOT_SIGNED_IN, SESSION_EXPIRED, SLOW, meWith, openAdmin } from '../test/adminRender';

afterEach(() => {
  cleanup();
  redirectDelay.ms = REDIRECT_DELAY_MS;
  vi.unstubAllGlobals();
});

const where = () => screen.getByTestId('where').textContent;
const PASSWORD = 'Password123!';

/** `/admin/me` só responde 200 depois de a entrada (POST /admin/session) ter corrido. */
function afterEntry(entry: Response | (() => Response) = json(200, { expires_at: '2026-12-06T05:00:00Z', departments: ['tech'] })) {
  let entered = false;
  return {
    'GET /admin/me': () => (entered ? meWith(['access.manage']).clone() : LOGIN_REQUIRED.clone()),
    'POST /admin/session': () => {
      const response = typeof entry === 'function' ? entry() : entry.clone();
      if (response.ok) entered = true;
      return response;
    },
  };
}

async function typeAndSubmit(password = PASSWORD) {
  const input = (await screen.findByLabelText('Palavra-passe', {}, SLOW)) as HTMLInputElement;
  fireEvent.change(input, { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Entrar no painel' }));
  return input;
}

describe('entrada do painel', () => {
  it('quem tem conta no site só vê a palavra-passe, com o nome e o email da conta', async () => {
    openAdmin('/admin/entrar', { 'GET /admin/me': LOGIN_REQUIRED });
    await screen.findByRole('heading', { level: 1, name: 'Entrar no painel' }, SLOW);
    expect(screen.queryByLabelText(/email/i)).toBeNull();
    expect(screen.getByText('Rita Chefe')).toBeTruthy();
    expect(screen.getByText(/rita@example.com/)).toBeTruthy();
    expect((screen.getByLabelText('Palavra-passe') as HTMLInputElement).type).toBe('password');
  });

  it('o botão só se ativa com uma palavra-passe escrita', async () => {
    openAdmin('/admin/entrar', { 'GET /admin/me': LOGIN_REQUIRED });
    const button = (await screen.findByRole('button', { name: 'Entrar no painel' }, SLOW)) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Palavra-passe'), { target: { value: 'x' } });
    expect(button.disabled).toBe(false);
  });

  it('palavra-passe certa: envia-a com o cabeçalho do painel e entra no início', async () => {
    const { calls } = openAdmin('/admin/entrar', afterEntry());
    await typeAndSubmit();
    await screen.findByRole('heading', { level: 1, name: /Olá, Rita/ }, SLOW);
    const post = calls.find((c) => c.method === 'POST' && c.path === '/admin/session')!;
    expect(post.body).toEqual({ password: PASSWORD });
    expect(post.headers['X-Admin-Request']).toBe('1');
    expect(where()).toBe('/admin');
  });

  it('volta à página que se pedia antes de entrar (guardada no estado, não no endereço)', async () => {
    openAdmin('/admin/entrar', afterEntry(), { from: { pathname: '/admin/uma-area', search: '?x=1', hash: '' } });
    await typeAndSubmit();
    await screen.findByRole('heading', { level: 1, name: /não existe no painel/ }, SLOW);
    expect(where()).toBe('/admin/uma-area?x=1');
  });

  it('abrir uma página do painel sem sessão leva à entrada e, depois de entrar, de volta a ela', async () => {
    openAdmin('/admin/uma-area', afterEntry());
    await screen.findByRole('heading', { level: 1, name: 'Entrar no painel' }, SLOW);
    expect(where()).toBe('/admin/entrar');
    await typeAndSubmit();
    await screen.findByRole('heading', { level: 1, name: /não existe no painel/ }, SLOW);
    expect(where()).toBe('/admin/uma-area');
  });

  it.each(['//outro-site.example', '/conta', 'https://outro-site.example/admin'])(
    'um destino fora do painel (%s) nunca é seguido: vai ao início',
    async (pathname) => {
      openAdmin('/admin/entrar', afterEntry(), { from: { pathname, search: '', hash: '' } });
      await typeAndSubmit();
      await screen.findByRole('heading', { level: 1, name: /Olá, Rita/ }, SLOW);
      expect(where()).toBe('/admin');
    },
  );

  it('palavra-passe errada: diz-o no campo, fica na entrada e não apaga o que se escreveu', async () => {
    openAdmin('/admin/entrar', {
      'GET /admin/me': LOGIN_REQUIRED,
      'POST /admin/session': json(403, { detail: { code: 'password_incorrect', message: 'Wrong password.' } }),
    });
    const input = await typeAndSubmit('errada');
    await screen.findByText('Palavra-passe errada.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.value).toBe('errada');
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(where()).toBe('/admin/entrar');
    expect(screen.queryByText(/Wrong password/)).toBeNull(); // nunca o texto do servidor
  });

  it('demasiadas tentativas: diz quanto esperar', async () => {
    openAdmin('/admin/entrar', {
      'GET /admin/me': LOGIN_REQUIRED,
      'POST /admin/session': () => new Response('{"detail":"Too many requests"}', { status: 429, headers: { 'Retry-After': '120', 'Content-Type': 'application/json' } }),
    });
    await typeAndSubmit();
    await screen.findByText(/dentro de 2 minutos/);
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('sem departamento (o servidor recusa depois da palavra-passe) vai a «Sem permissão»', async () => {
    // O acesso foi retirado entre abrir a entrada e escrever a palavra-passe.
    let revoked = false;
    openAdmin('/admin/entrar', {
      'GET /admin/me': LOGIN_REQUIRED,
      'GET /admin/session': () => json(200, { eligible: !revoked, active: false }),
      'POST /admin/session': () => {
        revoked = true;
        return json(403, { detail: { code: 'admin_required', message: 'x' } });
      },
    });
    await typeAndSubmit();
    await screen.findByRole('heading', { level: 1, name: /Sem permissão para entrar/ }, SLOW);
    expect(where()).toBe('/admin/sem-permissao');
  });

  it('a conta sem departamento nem vê o formulário: vai logo a «Sem permissão»', async () => {
    const { calls } = openAdmin('/admin/entrar', {
      'GET /admin/me': LOGIN_REQUIRED,
      'GET /admin/session': json(200, { eligible: false, active: false }),
    });
    await screen.findByRole('heading', { level: 1, name: /Sem permissão para entrar/ }, SLOW);
    expect(screen.queryByLabelText('Palavra-passe')).toBeNull();
    expect(countCalls(calls, 'POST /admin/session')).toBe(0);
  });

  it('sessão do painel gasta: explica-o e pede a palavra-passe, sem ciclo de redirecionamentos', async () => {
    const { calls } = openAdmin('/admin/entrar?motivo=sessao', { 'GET /admin/me': SESSION_EXPIRED });
    await screen.findByText(/A sessão do painel terminou/, {}, SLOW);
    expect(screen.getByLabelText('Palavra-passe')).toBeTruthy();
    expect(where()).toBe('/admin/entrar?motivo=sessao');
    await new Promise((r) => setTimeout(r, 200));
    expect(countCalls(calls, 'GET /admin/me')).toBeLessThanOrEqual(2); // sem ciclo de pedidos
  });

  it('a página do painel que expirou leva à entrada com a mensagem de sessão gasta', async () => {
    openAdmin('/admin/uma-area', { 'GET /admin/me': SESSION_EXPIRED });
    await screen.findByText(/A sessão do painel terminou/, {}, SLOW);
    expect(where()).toBe('/admin/entrar?motivo=sessao');
  });

  it('o site dizer «há sessão» não chega: só o /admin/me a 200 salta o formulário', async () => {
    // O /auth/me responde 200 (sessão do site) mas o painel não tem sessão: mostra o formulário.
    openAdmin('/admin/entrar', { 'GET /admin/me': LOGIN_REQUIRED });
    await screen.findByLabelText('Palavra-passe', {}, SLOW);
    expect(where()).toBe('/admin/entrar');
  });

  it('com a sessão do painel válida, a entrada vai direta ao painel', async () => {
    openAdmin('/admin/entrar');
    await screen.findByRole('heading', { level: 1, name: /Olá, Rita/ }, SLOW);
    expect(where()).toBe('/admin');
  });

  it('se não conseguir perguntar ao servidor, mostra o erro com «Tentar novamente»', async () => {
    let fail = true;
    openAdmin('/admin/entrar', {
      'GET /admin/me': LOGIN_REQUIRED,
      'GET /admin/session': () => (fail ? json(500, {}) : json(200, { eligible: true, active: false })),
    });
    await screen.findByRole('alert', {}, SLOW);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));
    await screen.findByLabelText('Palavra-passe');
  });

  it('«Não és tu? Sair» termina a sessão do site', async () => {
    const { calls } = openAdmin('/admin/entrar', { 'GET /admin/me': LOGIN_REQUIRED });
    fireEvent.click(await screen.findByRole('button', { name: /Não és tu/ }, SLOW));
    await waitFor(() => expect(countCalls(calls, 'POST /auth/logout')).toBe(1));
  });

  it('sem conta no site, o destino pedido vai para o início de sessão do site (para voltar lá)', async () => {
    redirectDelay.ms = 1500;
    openAdmin('/admin/uma-area?x=1', { 'GET /auth/me': NOT_SIGNED_IN, 'GET /admin/me': LOGIN_REQUIRED });
    await screen.findByRole('heading', { level: 1, name: /A redirecionar/ }, SLOW);
    await screen.findByText(/Bem-vindo de volta/, {}, SLOW);
    const state = JSON.parse(screen.getByTestId('where').getAttribute('data-state')!);
    expect(state.from.pathname).toBe('/admin/uma-area?x=1');
  });

  it('se o servidor insiste em recusar a sessão mas o site diz que existe, mostra o erro (não fica preso a carregar)', async () => {
    openAdmin('/admin/entrar', {
      'GET /admin/me': LOGIN_REQUIRED,
      'GET /admin/session': json(401, { detail: 'Invalid or expired token' }),
    });
    await screen.findByRole('alert', {}, SLOW);
    expect(screen.getByRole('button', { name: /tentar novamente/i })).toBeTruthy();
  });

  it('depois de entrar o foco vai para o conteúdo (a entrada desapareceu e levava o foco)', async () => {
    openAdmin('/admin/entrar', afterEntry());
    await typeAndSubmit();
    await screen.findByRole('heading', { level: 1, name: /Olá, Rita/ }, SLOW);
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('main')));
  });
});
