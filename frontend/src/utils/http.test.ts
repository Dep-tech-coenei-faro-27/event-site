import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError, http, setAdminUnauthorizedHandler, setUnauthorizedHandler } from './http';

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...headers },
    }),
  );
}

describe('http', () => {
  const onUnauthorized = vi.fn();

  beforeEach(() => {
    onUnauthorized.mockReset();
    setUnauthorizedHandler(onUnauthorized);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setUnauthorizedHandler(() => {});
    setAdminUnauthorizedHandler(null);
  });

  it('um 401 de sessão terminada chama o handler', async () => {
    vi.stubGlobal('fetch', () => reply(401, { detail: 'Invalid or expired token' }));

    await expect(http('/users/me')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['/auth/login', 'Invalid email or password'],
    ['/auth/me', 'Invalid or expired token'],
    ['/auth/password', 'Current password is incorrect'],
    ['/users/me', 'Not authenticated. Missing access token cookie.'],
  ])('o 401 de %s (%s) não é «sessão terminada»', async (path, detail) => {
    vi.stubGlobal('fetch', () => reply(401, { detail }));

    await expect(http(path)).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('uma falha de rede lança NetworkError e nunca chama o handler', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));

    await expect(http('/users/me')).rejects.toBeInstanceOf(NetworkError);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('o ApiError leva o estado, o detalhe e o Retry-After', async () => {
    vi.stubGlobal('fetch', () =>
      reply(429, { detail: 'Too many requests' }, { 'Retry-After': '42' }),
    );

    const error = await http('/auth/login').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(429);
    expect((error as ApiError).retryAfter).toBe('42');
  });
  describe('painel de administração', () => {
    it('lê a mensagem de um erro com a forma {code, message}', async () => {
      vi.stubGlobal('fetch', () => reply(403, { detail: { code: 'own_access', message: 'Nobody changes their own access.' } }));

      const error = (await http('/admin/access').catch((e: unknown) => e)) as ApiError;

      expect(error.message).toBe('Nobody changes their own access.');
      expect(error.detail).toEqual({ code: 'own_access', message: 'Nobody changes their own access.' });
    });

    it.each(['admin_login_required', 'admin_session_expired'])(
      'o 401 %s não é «sessão terminada»: nenhum tratador corre (o painel trata)',
      async (code) => {
        const adminHandler = vi.fn();
        setAdminUnauthorizedHandler(adminHandler);
        vi.stubGlobal('fetch', () => reply(401, { detail: { code, message: 'x' } }));

        await expect(http('/admin/me')).rejects.toBeInstanceOf(ApiError);

        expect(onUnauthorized).not.toHaveBeenCalled();
        expect(adminHandler).not.toHaveBeenCalled();
      },
    );

    it('o 401 de /admin/session (a entrada) não é «sessão terminada»', async () => {
      const adminHandler = vi.fn();
      setAdminUnauthorizedHandler(adminHandler);
      vi.stubGlobal('fetch', () => reply(401, { detail: 'Invalid or expired token' }));

      await expect(http('/admin/session')).rejects.toBeInstanceOf(ApiError);

      expect(onUnauthorized).not.toHaveBeenCalled();
      expect(adminHandler).not.toHaveBeenCalled();
    });

    it('um 401 genérico dentro do painel chama o tratador do painel e não o do site', async () => {
      const adminHandler = vi.fn();
      setAdminUnauthorizedHandler(adminHandler);
      vi.stubGlobal('fetch', () => reply(401, { detail: 'Invalid or expired token' }));

      await expect(http('/admin/audit')).rejects.toBeInstanceOf(ApiError);

      expect(adminHandler).toHaveBeenCalledTimes(1);
      expect(onUnauthorized).not.toHaveBeenCalled();
    });

    it('sem tratador do painel, o 401 genérico volta ao tratador do site', async () => {
      vi.stubGlobal('fetch', () => reply(401, { detail: 'Invalid or expired token' }));

      await expect(http('/users/me')).rejects.toBeInstanceOf(ApiError);

      expect(onUnauthorized).toHaveBeenCalledTimes(1);
    });
  });
});
