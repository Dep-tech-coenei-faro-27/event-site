import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkError, setUnauthorizedHandler } from '../utils/http';
import { AdminError, adminApi, onAdminForbidden, onAdminSessionEnded, setReauthPrompt } from './adminApi';
import { countCalls, json, stubFetch } from '../test/adminApiStub';

afterEach(() => {
  vi.unstubAllGlobals();
  setReauthPrompt(null);
  setUnauthorizedHandler(() => {});
});

const reauthRequired = () =>
  json(403, { detail: { code: 'reauth_required', message: 'Confirm your password to continue.' } });

describe('adminApi', () => {
  it('põe X-Admin-Request em todos os pedidos, leituras e escritas', async () => {
    const { calls } = stubFetch({ 'GET /admin/me': json(200, {}), 'POST /admin/reauth': json(200, {}) });
    await adminApi.get('/me');
    await adminApi.post('/reauth', { password: 'x' });
    expect(calls.map((c) => c.headers['X-Admin-Request'])).toEqual(['1', '1']);
    expect(calls[1].body).toEqual({ password: 'x' });
  });

  it('traduz o erro: código, estado e frase em português (nunca o texto do servidor)', async () => {
    stubFetch({
      'POST /admin/access': json(422, { detail: { code: 'reason_invalid', message: 'Give a reason of up to 500' } }),
    });
    const error = await adminApi.post('/access', {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AdminError);
    expect(error).toMatchObject({ code: 'reason_invalid', status: 422 });
    expect((error as AdminError).message).toMatch(/motivo/i);
    expect((error as AdminError).message).not.toMatch(/Give a reason/);
  });

  it('sem código usa uma frase pelo estado (403, 429, o resto)', async () => {
    stubFetch({
      'GET /admin/a': json(403, { detail: 'You do not have permission to do this.' }),
      'GET /admin/b': json(429, { detail: 'Too many requests' }),
      'GET /admin/c': json(500, {}),
    });
    const [a, b, c] = (await Promise.all(
      ['/a', '/b', '/c'].map((p) => adminApi.get(p).catch((e: unknown) => e)),
    )) as AdminError[];
    expect(a.message).toMatch(/permissão/);
    expect(b.message).toMatch(/Demasiados/);
    expect(c.message).toMatch(/Tenta novamente/);
  });

  it('uma falha de rede não é traduzida: quem chamou decide', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(adminApi.get('/me')).rejects.toBeInstanceOf(NetworkError);
  });

  describe('palavra-passe outra vez', () => {
    let allow: boolean;
    let prompt: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      allow = true;
      prompt = vi.fn(async () => allow);
      setReauthPrompt(prompt as () => Promise<boolean>);
    });

    it('pede a palavra-passe e repete o pedido UMA vez', async () => {
      let attempts = 0;
      const { calls } = stubFetch({
        'POST /admin/access': () => (attempts++ === 0 ? reauthRequired() : json(201, { id: 1 })),
      });
      await expect(adminApi.post('/access', { a: 1 })).resolves.toEqual({ id: 1 });
      expect(prompt).toHaveBeenCalledTimes(1);
      expect(countCalls(calls, 'POST /admin/access')).toBe(2);
      expect(calls[1].body).toEqual({ a: 1 });
    });

    it('se continuar a pedir a confirmação depois de repetir, desiste (sem ciclo)', async () => {
      const { calls } = stubFetch({ 'POST /admin/access': reauthRequired() });
      await expect(adminApi.post('/access', {})).rejects.toMatchObject({ code: 'reauth_required' });
      expect(countCalls(calls, 'POST /admin/access')).toBe(2);
      expect(prompt).toHaveBeenCalledTimes(1);
    });

    it('se a pessoa cancela, não repete e o erro chega a quem chamou', async () => {
      allow = false;
      const { calls } = stubFetch({ 'POST /admin/access': reauthRequired() });
      await expect(adminApi.post('/access', {})).rejects.toMatchObject({ code: 'reauth_required', status: 403 });
      expect(countCalls(calls, 'POST /admin/access')).toBe(1);
    });

    it('se o diálogo falha, conta como cancelado', async () => {
      prompt.mockRejectedValueOnce(new Error('boom'));
      stubFetch({ 'POST /admin/access': reauthRequired() });
      await expect(adminApi.post('/access', {})).rejects.toMatchObject({ code: 'reauth_required' });
    });

    it('vários pedidos ao mesmo tempo partilham um só diálogo', async () => {
      let release: (ok: boolean) => void = () => {};
      prompt.mockImplementation(() => new Promise<boolean>((resolve) => { release = resolve; }));
      const done = new Set<string>();
      stubFetch({
        'POST /admin/a': () => (done.has('a') ? json(200, 'a') : reauthRequired()),
        'POST /admin/b': () => (done.has('b') ? json(200, 'b') : reauthRequired()),
      });
      const both = Promise.all([adminApi.post('/a'), adminApi.post('/b')]);
      await vi.waitFor(() => expect(prompt).toHaveBeenCalled());
      done.add('a'); done.add('b');
      release(true);
      await expect(both).resolves.toEqual(['a', 'b']);
      expect(prompt).toHaveBeenCalledTimes(1);
    });

    it('se o diálogo desaparece sem responder, os pedidos à espera não ficam pendurados', async () => {
      prompt.mockImplementation(() => new Promise<boolean>(() => {})); // nunca responde
      stubFetch({ 'POST /admin/access': reauthRequired() });
      const waiting = adminApi.post('/access', {}).catch((e: unknown) => e);
      await vi.waitFor(() => expect(prompt).toHaveBeenCalled());
      setReauthPrompt(null); // quem desenhava o diálogo saiu
      await expect(waiting).resolves.toMatchObject({ code: 'reauth_required' });

      // e o próximo pedido sensível volta a poder abrir um diálogo novo
      setReauthPrompt(prompt as () => Promise<boolean>);
      prompt.mockImplementation(async () => true);
      let attempts = 0;
      stubFetch({ 'POST /admin/access': () => (attempts++ === 0 ? reauthRequired() : json(201, { id: 2 })) });
      await expect(adminApi.post('/access', {})).resolves.toEqual({ id: 2 });
    });

    it('se a sessão do painel acaba com o diálogo aberto, o diálogo é desfeito', async () => {
      prompt.mockImplementation(() => new Promise<boolean>(() => {}));
      stubFetch({
        'POST /admin/access': reauthRequired(),
        'GET /admin/audit': json(401, { detail: { code: 'admin_session_expired', message: 'x' } }),
      });
      const waiting = adminApi.post('/access', {}).catch((e: unknown) => e);
      await vi.waitFor(() => expect(prompt).toHaveBeenCalled());
      await adminApi.get('/audit').catch(() => {});
      await expect(waiting).resolves.toMatchObject({ code: 'reauth_required' });
    });

    it('só o reauth_required abre o diálogo', async () => {
      stubFetch({ 'POST /admin/access': json(403, { detail: { code: 'own_access', message: 'x' } }) });
      await expect(adminApi.post('/access', {})).rejects.toMatchObject({ code: 'own_access' });
      expect(prompt).not.toHaveBeenCalled();
    });
  });

  it('sem diálogo registado, o reauth_required é um erro normal (nunca repete às cegas)', async () => {
    const { calls } = stubFetch({ 'POST /admin/access': reauthRequired() });
    await expect(adminApi.post('/access', {})).rejects.toMatchObject({ code: 'reauth_required' });
    expect(countCalls(calls, 'POST /admin/access')).toBe(1);
  });

  describe('avisos ao contexto', () => {
    const ended = vi.fn();
    const forbidden = vi.fn();
    let stop: Array<() => void>;
    beforeEach(() => {
      ended.mockReset(); forbidden.mockReset();
      stop = [onAdminSessionEnded(ended), onAdminForbidden(forbidden)];
    });
    afterEach(() => stop.forEach((fn) => fn()));

    it.each(['admin_login_required', 'admin_session_expired'])('o 401 %s avisa que a sessão do painel acabou', async (code) => {
      const siteHandler = vi.fn();
      setUnauthorizedHandler(siteHandler);
      stubFetch({ 'GET /admin/audit': json(401, { detail: { code, message: 'x' } }) });
      await expect(adminApi.get('/audit')).rejects.toMatchObject({ code, status: 401 });
      expect(ended).toHaveBeenCalledTimes(1);
      expect(siteHandler).not.toHaveBeenCalled(); // a sessão do site não acaba
    });

    it.each([
      ['sem código (sem permissão)', json(403, { detail: 'You do not have permission to do this.' }), 1],
      ['admin_required', json(403, { detail: { code: 'admin_required', message: 'x' } }), 1],
      ['permission_lost', json(403, { detail: { code: 'permission_lost', message: 'x' } }), 1],
      ['own_access', json(403, { detail: { code: 'own_access', message: 'x' } }), 0],
      ['password_incorrect', json(403, { detail: { code: 'password_incorrect', message: 'x' } }), 0],
    ])('o 403 %s → releitura das permissões: %i', async (_name, response, times) => {
      stubFetch({ 'POST /admin/access': response });
      await adminApi.post('/access', {}).catch(() => {});
      expect(forbidden).toHaveBeenCalledTimes(times);
    });

    it('com quiet não avisa ninguém (é o contexto a pedir /me: evita ciclos)', async () => {
      stubFetch({ 'GET /admin/me': json(403, { detail: 'Administrator access is required.' }) });
      await adminApi.get('/me', { quiet: true }).catch(() => {});
      expect(forbidden).not.toHaveBeenCalled();
    });
  });
});
