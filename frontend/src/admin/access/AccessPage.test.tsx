// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { countCalls, json, type Handler } from '../../test/adminApiStub';
import { SLOW, meWith, openAdmin } from '../../test/adminRender';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };

const RITA = { id: 7, name: 'Rita Chefe', email: 'rita@example.com' };
const MARIO = { id: 8, name: 'Mário Mesa', email: 'mesa@example.com' };
const CARLA = { id: 9, name: 'Carla Comercial', email: 'carla@example.com' };
const MARIA = { id: 20, name: 'Maria Candidata', email: 'maria@example.com', departments: ['marketing'] };

const row = (id: number, user: typeof RITA, department: string, extra: Record<string, unknown> = {}) => ({
  id,
  user,
  department,
  granted_at: '2026-10-01T10:00:00Z',
  granted_by_name: 'Rita Chefe',
  revoked_at: null,
  revoked_by_name: null,
  revoke_reason: null,
  ...extra,
});

const ACTIVE = [row(1, RITA, 'tech', { granted_by_name: null }), row(2, MARIO, 'mesa')];
const error = (status: number, code: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ detail: { code, message: 'texto do servidor que nunca se mostra' } }), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

const LIST: Record<string, Handler> = {
  'GET /admin/access?include_revoked=false': () => json(200, ACTIVE),
};

async function openPage(routes: Record<string, Handler | Response> = {}) {
  const view = openAdmin('/admin/acessos', { ...LIST, ...routes });
  await screen.findByRole('heading', { level: 1, name: 'Acessos' }, SLOW);
  await screen.findByRole('table');
  return view;
}

const revokeButton = () => screen.getByRole('button', { name: 'Tirar acesso: Mesa do evento, a Mário Mesa' });
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const dialog = (name: string | RegExp) => screen.findByRole('dialog', { name });

describe('Acessos: a lista', () => {
  it('mostra quem tem o quê, dado por quem e quando; o próprio não se pode mudar', async () => {
    await openPage();
    const table = screen.getByRole('table', { name: 'Quem tem acesso ao painel' });
    expect(within(table).getAllByText('Rita Chefe')).toHaveLength(1);
    expect(within(table).getByText(/Dado por Rita Chefe/)).toBeTruthy(); // quem deu o acesso ao Mário
    expect(within(table).getByText(/Dado por Comando da VPS ou migração/)).toBeTruthy(); // sem pessoa
    expect(within(table).getByText('Acesso total')).toBeTruthy(); // Tech
    expect(within(table).getByText('Não podes mudar o teu acesso')).toBeTruthy();
    expect(within(table).getByText('mesa@example.com')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Tirar acesso:/ })).toHaveLength(1);
  });

  it('só mostra quem tem acesso agora: sem histórico, mesmo que o servidor envie acessos tirados', async () => {
    const tirado = row(3, CARLA, 'comercial', { revoked_at: '2026-10-20T09:00:00Z', revoked_by_name: 'Rita Chefe', revoke_reason: 'Saiu' });
    const { calls } = await openPage({ 'GET /admin/access?include_revoked=false': () => json(200, [...ACTIVE, tirado]) });
    const table = screen.getByRole('table', { name: 'Quem tem acesso ao painel' });
    expect(within(table).queryByText('Carla Comercial')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText(/Tirado|Motivo:/)).toBeNull();
    expect(calls.filter((c) => c.path.startsWith('/admin/access?')).every((c) => c.path.endsWith('include_revoked=false'))).toBe(true);
  });

  it('uma pessoa com vários departamentos aparece numa só linha, com todos', async () => {
    await openPage({
      'GET /admin/access?include_revoked=false': () => json(200, [row(1, RITA, 'tech'), row(2, MARIO, 'mesa'), row(4, MARIO, 'marketing')]),
    });
    const table = screen.getByRole('table');
    expect(within(table).getAllByText('Mário Mesa')).toHaveLength(1);
    expect(within(table).getAllByRole('row')).toHaveLength(3); // cabeçalho + Mário + Rita
    expect(screen.getByRole('button', { name: 'Tirar acesso: Mesa do evento, a Mário Mesa' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tirar acesso: Marketing, a Mário Mesa' })).toBeTruthy();
  });

  it('com acesso total só se mostra esse; tirá-lo diz o que a pessoa continua a ter', async () => {
    await openPage({
      'GET /admin/access?include_revoked=false': () => json(200, [row(1, RITA, 'tech'), row(2, MARIO, 'marketing'), row(4, MARIO, 'presidente')]),
    });
    expect(screen.queryByRole('button', { name: 'Tirar acesso: Marketing, a Mário Mesa' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tirar acesso: Presidente, a Mário Mesa' }));
    const box = await dialog('Tirar o acesso Presidente');
    expect(within(box).getByText('Continua a ter: Marketing.')).toBeTruthy();
  });

  it('uma falha ao carregar mostra o erro e deixa tentar outra vez', async () => {
    let fail = true;
    openAdmin('/admin/acessos', {
      'GET /admin/access?include_revoked=false': () => (fail ? json(500, {}) : json(200, ACTIVE)),
    });
    await screen.findByText(/Não foi possível carregar os acessos/, {}, SLOW);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: /Tentar novamente/i }));
    await screen.findByRole('table');
  });

  it('uma resposta fora da forma combinada é um erro, nunca dados a meio', async () => {
    openAdmin('/admin/acessos', { 'GET /admin/access?include_revoked=false': () => json(200, [{ id: 1 }]) });
    await screen.findByText(/Não foi possível carregar os acessos/, {}, SLOW);
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('Acessos: tirar', () => {
  it('pede o motivo, mostra nome e email e envia o pedido certo', async () => {
    const { calls } = await openPage({ 'POST /admin/access/2/revoke': () => json(200, row(2, MARIO, 'mesa', { revoked_at: '2026-11-01T10:00:00Z' })) });
    fireEvent.click(revokeButton());
    const box = await dialog('Tirar o acesso Mesa do evento');
    expect(within(box).getByText('Mário Mesa')).toBeTruthy();
    expect(within(box).getByText('mesa@example.com')).toBeTruthy();
    const confirm = within(box).getByRole('button', { name: 'Tirar acesso' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true); // sem motivo não se envia
    type(within(box).getByLabelText('Motivo'), '  Saiu da equipa  ');
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const post = calls.find((c) => c.method === 'POST' && c.path === '/admin/access/2/revoke');
    expect(post?.body).toEqual({ reason: 'Saiu da equipa' }); // aparado
    expect(post?.headers['X-Admin-Request']).toBe('1');
    expect(screen.getByText('Tiraste o departamento Mesa do evento a Mário Mesa.')).toBeTruthy();
    await waitFor(() => expect(countCalls(calls, 'GET /admin/access?include_revoked=false')).toBe(2)); // recarregou
  });

  it('quando a linha desaparece, o foco passa para o título da lista (não cai no vazio)', async () => {
    let revoked = false;
    await openPage({
      'GET /admin/access?include_revoked=false': () => json(200, revoked ? [ACTIVE[0]] : ACTIVE),
      'POST /admin/access/2/revoke': () => {
        revoked = true;
        return json(200, row(2, MARIO, 'mesa', { revoked_at: '2026-11-01T10:00:00Z' }));
      },
    });
    revokeButton().focus();
    fireEvent.click(revokeButton());
    const box = await dialog('Tirar o acesso Mesa do evento');
    type(within(box).getByLabelText('Motivo'), 'x');
    fireEvent.click(within(box).getByRole('button', { name: 'Tirar acesso' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Tirar acesso: Mesa/ })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Quem tem acesso' })));
  });

  it('o motivo tem limite de 200 letras e avisa para não pôr dados pessoais', async () => {
    await openPage();
    fireEvent.click(revokeButton());
    const box = await dialog('Tirar o acesso Mesa do evento');
    expect((within(box).getByLabelText('Motivo') as HTMLTextAreaElement).maxLength).toBe(200);
    expect(within(box).getByText(/Não escrevas emails, telefones nem NIF/)).toBeTruthy();
  });

  it('o foco começa no motivo, Esc fecha sem pedir nada e o foco volta ao botão', async () => {
    const { calls } = await openPage();
    revokeButton().focus();
    fireEvent.click(revokeButton());
    const box = await dialog('Tirar o acesso Mesa do evento');
    // O foco chega depois de o diálogo aparecer (efeito): com a máquina carregada, não é logo.
    await waitFor(() => expect(document.activeElement).toBe(within(box).getByLabelText('Motivo')));
    fireEvent.keyDown(box, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(revokeButton());
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('Cancelar não altera nada', async () => {
    const { calls } = await openPage();
    fireEvent.click(revokeButton());
    const box = await dialog('Tirar o acesso Mesa do evento');
    fireEvent.click(within(box).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  // Erros que não mudam o que se vê: ficam no diálogo, com a frase certa e sem texto do servidor.
  it.each([
    [409, 'last_full_access', 'O painel não pode ficar sem uma pessoa com acesso total.'],
    [422, 'reason_invalid', 'Escreve um motivo curto, sem emails, telefones nem NIF.'],
    [403, 'own_access', 'Ninguém altera o próprio acesso.'],
    [403, 'permission_lost', 'O teu acesso foi retirado entretanto. Não foi alterado nada.'],
    [500, 'boom', 'Não foi possível concluir. Tenta novamente.'],
  ])('%i %s fica no diálogo com a frase certa', async (status, code, phrase) => {
    await openPage({ 'POST /admin/access/2/revoke': () => error(status, code) });
    fireEvent.click(revokeButton());
    const box = await dialog('Tirar o acesso Mesa do evento');
    type(within(box).getByLabelText('Motivo'), 'x');
    fireEvent.click(within(box).getByRole('button', { name: 'Tirar acesso' }));
    expect((await within(box).findByRole('alert')).textContent).toBe(phrase);
    expect(screen.queryByText(/texto do servidor/)).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  // Erros em que o ecrã já estava desatualizado: fecha, explica e recarrega a lista.
  it.each([
    ['access_not_found', 404, 'Não encontrámos esse acesso.'],
    ['already_revoked', 409, 'Esse acesso já foi retirado.'],
  ])('%s fecha o diálogo, explica e recarrega a lista', async (code, status, phrase) => {
    const { calls } = await openPage({ 'POST /admin/access/2/revoke': () => error(status, code) });
    fireEvent.click(revokeButton());
    const box = await dialog('Tirar o acesso Mesa do evento');
    type(within(box).getByLabelText('Motivo'), 'x');
    fireEvent.click(within(box).getByRole('button', { name: 'Tirar acesso' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('alert').textContent).toBe(phrase);
    await waitFor(() => expect(countCalls(calls, 'GET /admin/access?include_revoked=false')).toBe(2));
  });

  it('não se envia duas vezes enquanto o pedido corre', async () => {
    let release: (r: Response) => void = () => {};
    const { calls } = await openPage({
      'POST /admin/access/2/revoke': () => new Promise<Response>((resolve) => (release = resolve)),
    });
    fireEvent.click(revokeButton());
    const box = await dialog('Tirar o acesso Mesa do evento');
    type(within(box).getByLabelText('Motivo'), 'x');
    const confirm = within(box).getByRole('button', { name: 'Tirar acesso' });
    fireEvent.click(confirm);
    await waitFor(() => expect((within(box).getByRole('button', { name: /A guardar/ }) as HTMLButtonElement).disabled).toBe(true));
    fireEvent.keyDown(box, { key: 'Escape' }); // nem Esc fecha a meio
    expect(screen.getByRole('dialog')).toBeTruthy();
    release(json(200, row(2, MARIO, 'mesa', { revoked_at: '2026-11-01T10:00:00Z' })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/admin/access/2/revoke')).toHaveLength(1);
  });
});

describe('Acessos: confirmar a palavra-passe', () => {
  const revoked = () => json(200, row(2, MARIO, 'mesa', { revoked_at: '2026-11-01T10:00:00Z' }));

  async function startRevoke(routes: Record<string, Handler | Response>) {
    const view = await openPage(routes);
    fireEvent.click(revokeButton());
    const box = await dialog('Tirar o acesso Mesa do evento');
    type(within(box).getByLabelText('Motivo'), 'Saiu');
    fireEvent.click(within(box).getByRole('button', { name: 'Tirar acesso' }));
    return { ...view, box };
  }

  it('reauth_required abre o diálogo da palavra-passe e, confirmada, repete o pedido uma vez', async () => {
    let attempts = 0;
    const { calls } = await startRevoke({
      'POST /admin/access/2/revoke': () => (++attempts === 1 ? error(403, 'reauth_required') : revoked()),
      'POST /admin/reauth': () => json(200, { valid_until: '2026-11-01T11:00:00Z', valid_for_seconds: 900 }),
    });
    const reauth = await dialog('Confirma a tua palavra-passe');
    await waitFor(() => expect(document.activeElement).toBe(within(reauth).getByLabelText('Palavra-passe')));
    type(within(reauth).getByLabelText('Palavra-passe'), 'Password123!');
    fireEvent.click(within(reauth).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.find((c) => c.path === '/admin/reauth')?.body).toEqual({ password: 'Password123!' });
    expect(calls.filter((c) => c.path === '/admin/access/2/revoke')).toHaveLength(2); // o original e a repetição
    expect(screen.getByText('Tiraste o departamento Mesa do evento a Mário Mesa.')).toBeTruthy();
  });

  it('palavra-passe errada: diz-o, sem contar tentativas, e deixa tentar de novo', async () => {
    let attempts = 0;
    await startRevoke({
      'POST /admin/access/2/revoke': () => (++attempts === 1 ? error(403, 'reauth_required') : revoked()),
      'POST /admin/reauth': () => error(403, 'password_incorrect'),
    });
    const reauth = await dialog('Confirma a tua palavra-passe');
    type(within(reauth).getByLabelText('Palavra-passe'), 'errada');
    fireEvent.click(within(reauth).getByRole('button', { name: 'Confirmar' }));
    const alert = await within(reauth).findByRole('alert');
    expect(alert.textContent).toBe('Palavra-passe errada.');
    expect(alert.textContent).not.toMatch(/\d/); // nada de «restam 3 tentativas»
    expect(document.activeElement).toBe(within(reauth).getByLabelText('Palavra-passe'));
  });

  it('demasiadas tentativas (429) mostra quanto esperar', async () => {
    await startRevoke({
      'POST /admin/access/2/revoke': () => error(403, 'reauth_required'),
      'POST /admin/reauth': () => error(429, 'rate_limited', { 'Retry-After': '120' }),
    });
    const reauth = await dialog('Confirma a tua palavra-passe');
    type(within(reauth).getByLabelText('Palavra-passe'), 'x');
    fireEvent.click(within(reauth).getByRole('button', { name: 'Confirmar' }));
    expect((await within(reauth).findByRole('alert')).textContent).toBe(
      'Demasiadas tentativas. Tenta novamente dentro de 2 minutos.',
    );
  });

  it('Cancelar a palavra-passe não repete o pedido e deixa o aviso no diálogo de baixo', async () => {
    const { calls, box } = await startRevoke({ 'POST /admin/access/2/revoke': () => error(403, 'reauth_required') });
    const reauth = await dialog('Confirma a tua palavra-passe');
    fireEvent.click(within(reauth).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Confirma a tua palavra-passe' })).toBeNull());
    expect((await within(box).findByRole('alert')).textContent).toBe('Confirma a tua palavra-passe para continuar.');
    expect(calls.filter((c) => c.path === '/admin/access/2/revoke')).toHaveLength(1);
    expect(calls.some((c) => c.path === '/admin/reauth')).toBe(false);
  });

  it('a palavra-passe apaga-se do campo quando o diálogo fecha', async () => {
    let attempts = 0;
    await startRevoke({
      'POST /admin/access/2/revoke': () => (++attempts === 1 ? error(403, 'reauth_required') : revoked()),
      'POST /admin/reauth': () => json(200, { valid_until: 'x', valid_for_seconds: 900 }),
    });
    const reauth = await dialog('Confirma a tua palavra-passe');
    type(within(reauth).getByLabelText('Palavra-passe'), 'Password123!');
    fireEvent.click(within(reauth).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.innerHTML).not.toContain('Password123!');
  });

  it('axe: sem violações nos diálogos (tirar e palavra-passe)', async () => {
    await startRevoke({ 'POST /admin/access/2/revoke': () => error(403, 'reauth_required') });
    const reauth = await dialog('Confirma a tua palavra-passe');
    const found = (await axe(document.body, AXE)).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 90)).join(' | ')}`);
    expect(found).toEqual([]);
    expect(reauth.getAttribute('aria-modal')).toBe('true');
  });
});

describe('Acessos: dar', () => {
  const SEARCH: Record<string, Handler> = { 'POST /admin/access/search': () => json(200, [MARIA]) };
  const granted = () => json(201, row(30, MARIA, 'mesa'));

  async function search(routes: Record<string, Handler | Response> = {}, text = 'mar') {
    const view = await openPage({ ...SEARCH, ...routes });
    type(screen.getByLabelText('Nome ou email'), text);
    await screen.findByText(/Resultados para/);
    return view;
  }

  it('pesquisa à medida que se escreve, por POST, sem botão e sem mínimo de letras', async () => {
    const { calls } = await openPage(SEARCH);
    expect(screen.queryByRole('button', { name: 'Procurar' })).toBeNull();
    type(screen.getByLabelText('Nome ou email'), '  m ');
    await screen.findByText('Maria Candidata');
    const post = calls.find((c) => c.path === '/admin/access/search');
    expect(post?.method).toBe('POST');
    expect(post?.body).toEqual({ q: 'm' });
    expect(calls.some((c) => c.method === 'GET' && c.path.includes('search'))).toBe(false); // nada no endereço
  });

  it('várias letras seguidas fazem um só pedido, com o texto final', async () => {
    const { calls } = await openPage(SEARCH);
    const box = screen.getByLabelText('Nome ou email');
    for (const text of ['m', 'ma', 'mar', 'mari']) type(box, text);
    await screen.findByText('Maria Candidata');
    await new Promise((r) => setTimeout(r, 400));
    expect(calls.filter((c) => c.path === '/admin/access/search').map((c) => c.body)).toEqual([{ q: 'mari' }]);
  });

  it('esvaziar a caixa tira os resultados e não faz pedido', async () => {
    const { calls } = await openPage(SEARCH);
    const box = screen.getByLabelText('Nome ou email');
    type(box, 'mar');
    await screen.findByText('Maria Candidata');
    type(box, '');
    await waitFor(() => expect(screen.queryByText('Maria Candidata')).toBeNull());
    expect(screen.queryByText(/Resultados para/)).toBeNull();
    expect(countCalls(calls, 'POST /admin/access/search')).toBe(1);
  });

  it('enquanto chega o resultado novo, o anterior fica esbatido e a resposta atrasada nunca ganha', async () => {
    let releaseOld: (r: Response) => void = () => {};
    await openPage({
      'POST /admin/access/search': (init) => {
        const { q } = JSON.parse(String(init?.body));
        if (q === 'velha') return new Promise<Response>((resolve) => (releaseOld = resolve));
        return json(200, [{ ...MARIA, name: q === 'nova' ? 'Nova Pessoa' : 'Maria Candidata' }]);
      },
    });
    const box = screen.getByLabelText('Nome ou email');
    type(box, 'maria');
    await screen.findByText('Maria Candidata');
    type(box, 'velha');
    await waitFor(() => expect(screen.getByText(/Resultados para «maria»/).parentElement?.getAttribute('aria-busy')).toBe('true'));
    type(box, 'nova');
    await screen.findByText('Nova Pessoa');
    releaseOld(json(200, [{ ...MARIA, name: 'Velha Pessoa' }]));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText('Velha Pessoa')).toBeNull();
    expect(screen.getByText('Nova Pessoa')).toBeTruthy();
  });

  it('1–2 letras esperam mais antes de pedir; a partir de 3 pede mais depressa', async () => {
    const { calls } = await openPage(SEARCH);
    const posts = () => countCalls(calls, 'POST /admin/access/search');
    type(screen.getByLabelText('Nome ou email'), 'm');
    await new Promise((r) => setTimeout(r, 400));
    expect(posts()).toBe(0); // ainda a esperar por mais letras
    await waitFor(() => expect(posts()).toBe(1), { timeout: 1500 });
    type(screen.getByLabelText('Nome ou email'), 'zzz');
    await new Promise((r) => setTimeout(r, 400));
    expect(posts()).toBe(2); // 3 letras: pausa curta
  });

  it('refina no browser uma pesquisa que veio completa, sem perguntar outra vez ao servidor', async () => {
    const OTHER = { id: 21, name: 'Tomás Tesla', email: 'tesla@example.com', departments: [] };
    const { calls } = await openPage({ 'POST /admin/access/search': () => json(200, [MARIA, OTHER]) });
    const box = screen.getByLabelText('Nome ou email');
    type(box, 'mar');
    await screen.findByText('Maria Candidata');
    expect(screen.getByText('Tomás Tesla')).toBeTruthy(); // «tomás» não contém «mar», mas o servidor mandou-o
    type(box, 'maria'); // contém «mar»: filtra a lista que já tem
    await waitFor(() => expect(screen.queryByText('Tomás Tesla')).toBeNull());
    expect(screen.getByText('Maria Candidata')).toBeTruthy();
    type(box, 'MARIA@EXAMPLE'); // também procura no email e ignora maiúsculas
    await waitFor(() => expect(screen.getByText('Maria Candidata')).toBeTruthy());
    type(box, 'mariax');
    expect(await screen.findByText(/Não encontrámos nenhuma conta com «mariax»/)).toBeTruthy();
    expect(countCalls(calls, 'POST /admin/access/search')).toBe(1);
  });

  it('um campo (nome=, email=) vai sempre ao servidor: nunca se refina no browser', async () => {
    const { calls } = await openPage({ 'POST /admin/access/search': () => json(200, [MARIA]) });
    const box = screen.getByLabelText('Nome ou email');
    type(box, 'mar'); // veio completa...
    await screen.findByText('Maria Candidata');
    type(box, 'nome=mar'); // ...mas contém «mar»: mesmo assim é o servidor que responde
    await waitFor(() => expect(countCalls(calls, 'POST /admin/access/search')).toBe(2), { timeout: 1500 });
    type(box, 'nome=mar email=maria'); // e a pesquisa de campo também não serve para refinar a seguinte
    await waitFor(() => expect(countCalls(calls, 'POST /admin/access/search')).toBe(3), { timeout: 1500 });
    expect(calls.filter((c) => c.path === '/admin/access/search').map((c) => c.body)).toEqual([
      { q: 'mar' },
      { q: 'nome=mar' },
      { q: 'nome=mar email=maria' },
    ]);
  });

  it('voltar a um texto já pesquisado responde da memória', async () => {
    const { calls } = await openPage({ 'POST /admin/access/search': () => json(200, [MARIA]) });
    const box = screen.getByLabelText('Nome ou email');
    type(box, 'mar');
    await screen.findByText('Maria Candidata');
    type(box, 'jo');
    await waitFor(() => expect(countCalls(calls, 'POST /admin/access/search')).toBe(2), { timeout: 1500 });
    type(box, 'mar');
    await waitFor(() => expect(screen.getByText(/Resultados para «mar»/)).toBeTruthy());
    await new Promise((r) => setTimeout(r, 400));
    expect(countCalls(calls, 'POST /admin/access/search')).toBe(2);
  });

  it('com o máximo de resultados o servidor pode ter cortado: volta a perguntar em vez de refinar', async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ id: 100 + i, name: `Ana ${i}`, email: `ana${i}@example.com`, departments: [] }));
    const { calls } = await openPage({ 'POST /admin/access/search': () => json(200, many) });
    const box = screen.getByLabelText('Nome ou email');
    type(box, 'ana');
    await screen.findByText('Ana 0');
    type(box, 'ana 1');
    await waitFor(() => expect(countCalls(calls, 'POST /admin/access/search')).toBe(2));
  });

  it('quando a lista de acessos muda (por exemplo ao tirar um acesso), a resposta guardada deixa de valer', async () => {
    const { calls } = await openPage({ 'POST /admin/access/search': () => json(200, [MARIA]), 'POST /admin/access': granted });
    type(screen.getByLabelText('Nome ou email'), 'mar');
    await screen.findByText('Maria Candidata');
    expect(countCalls(calls, 'POST /admin/access/search')).toBe(1);
    // Dar um acesso recarrega a lista de acessos: a pesquisa atual volta a ser pedida.
    fireEvent.change(screen.getByLabelText('Departamento para Maria Candidata'), { target: { value: 'mesa' } });
    fireEvent.click(screen.getByRole('button', { name: 'Dar acesso…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Dar acesso' }));
    await waitFor(() => expect(countCalls(calls, 'POST /admin/access/search')).toBe(2));
  });

  it('o resultado mostra nome, email e os departamentos que já tem; só oferece os que faltam', async () => {
    await search();
    expect(screen.getByText('maria@example.com')).toBeTruthy();
    expect(screen.getByText('Tem: Marketing')).toBeTruthy();
    const select = screen.getByLabelText('Departamento para Maria Candidata');
    const options = within(select).getAllByRole('option').map((o) => o.textContent);
    expect(options).not.toContain('Marketing');
    expect(options).toContain('Mesa do evento');
    expect(options).toHaveLength(7); // «Escolhe…» + os 6 que faltam
  });

  it('confirma com nome, email e departamentos atuais e envia o pedido certo', async () => {
    const { calls } = await search({ 'POST /admin/access': granted });
    type(screen.getByLabelText('Departamento para Maria Candidata'), 'mesa');
    fireEvent.click(screen.getByRole('button', { name: 'Dar acesso…' }));
    const box = await dialog('Dar o acesso Mesa do evento');
    expect(within(box).getByText('Maria Candidata')).toBeTruthy();
    expect(within(box).getByText('maria@example.com')).toBeTruthy();
    expect(within(box).getByText('Já tem: Marketing.')).toBeTruthy();
    expect(within(box).getByText(/recebem um email de aviso/)).toBeTruthy();
    expect(within(box).queryByText(/acesso a tudo/)).toBeNull(); // Mesa não é acesso total
    fireEvent.click(within(box).getByRole('button', { name: 'Dar acesso' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.find((c) => c.method === 'POST' && c.path === '/admin/access')?.body).toEqual({ user_id: 20, department: 'mesa' });
    expect(screen.getByText('Deste o departamento Mesa do evento a Maria Candidata.')).toBeTruthy();
    expect(screen.getByText('Tem: Marketing, Mesa do evento')).toBeTruthy(); // o resultado atualiza-se
    await waitFor(() => expect(countCalls(calls, 'GET /admin/access?include_revoked=false')).toBe(2));
  });

  it.each(['presidente', 'tech'])('dar %s avisa que tem acesso a tudo', async (department) => {
    await search();
    type(screen.getByLabelText('Departamento para Maria Candidata'), department);
    fireEvent.click(screen.getByRole('button', { name: 'Dar acesso…' }));
    const box = await dialog(/^Dar o acesso/);
    expect(within(box).getByText(/tem acesso a tudo e é dos únicos departamentos que dão e tiram acessos/)).toBeTruthy();
  });

  it('dar acesso pede a palavra-passe quando o servidor o exige e repete uma vez', async () => {
    let attempts = 0;
    const { calls } = await search({
      'POST /admin/access': () => (++attempts === 1 ? error(403, 'reauth_required') : granted()),
      'POST /admin/reauth': () => json(200, { valid_until: 'x', valid_for_seconds: 900 }),
    });
    type(screen.getByLabelText('Departamento para Maria Candidata'), 'mesa');
    fireEvent.click(screen.getByRole('button', { name: 'Dar acesso…' }));
    fireEvent.click(within(await dialog('Dar o acesso Mesa do evento')).getByRole('button', { name: 'Dar acesso' }));
    const reauth = await dialog('Confirma a tua palavra-passe');
    type(within(reauth).getByLabelText('Palavra-passe'), 'Password123!');
    fireEvent.click(within(reauth).getByRole('button', { name: 'Confirmar' }));
    await screen.findByText('Deste o departamento Mesa do evento a Maria Candidata.');
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/admin/access')).toHaveLength(2);
  });

  it.each([
    [422, 'user_not_eligible', 'Só uma conta ativa e com o email verificado pode receber acesso.'],
    [404, 'user_not_found', 'Não encontrámos essa conta.'],
    [403, 'own_access', 'Ninguém altera o próprio acesso.'],
  ])('%i %s fica no diálogo com a frase certa', async (status, code, phrase) => {
    await search({ 'POST /admin/access': () => error(status, code) });
    type(screen.getByLabelText('Departamento para Maria Candidata'), 'mesa');
    fireEvent.click(screen.getByRole('button', { name: 'Dar acesso…' }));
    const box = await dialog('Dar o acesso Mesa do evento');
    fireEvent.click(within(box).getByRole('button', { name: 'Dar acesso' }));
    expect((await within(box).findByRole('alert')).textContent).toBe(phrase);
  });

  it('already_has_access fecha o diálogo, explica e atualiza a lista e o resultado', async () => {
    const { calls } = await search({ 'POST /admin/access': () => error(409, 'already_has_access') });
    type(screen.getByLabelText('Departamento para Maria Candidata'), 'mesa');
    fireEvent.click(screen.getByRole('button', { name: 'Dar acesso…' }));
    fireEvent.click(within(await dialog('Dar o acesso Mesa do evento')).getByRole('button', { name: 'Dar acesso' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('alert').textContent).toBe('Essa pessoa já tem este acesso.');
    await waitFor(() => expect(countCalls(calls, 'POST /admin/access/search')).toBe(2));
    await waitFor(() => expect(countCalls(calls, 'GET /admin/access?include_revoked=false')).toBe(2));
  });

  it('sem resultados diz-o', async () => {
    await openPage({ 'POST /admin/access/search': () => json(200, []) });
    type(screen.getByLabelText('Nome ou email'), 'zzz');
    await screen.findByText(/Não encontrámos nenhuma conta com «zzz»/);
  });

  it('quem já tem acesso total aparece sem escolha de departamento', async () => {
    await openPage({ 'POST /admin/access/search': () => json(200, [{ ...MARIA, departments: ['marketing', 'presidente'] }]) });
    type(screen.getByLabelText('Nome ou email'), 'mar');
    await screen.findByText('Já tem acesso total.');
    expect(screen.queryByLabelText(/Departamento para/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Dar acesso…' })).toBeNull();
  });

  it('a própria conta aparece sem controlos', async () => {
    await openPage({ 'POST /admin/access/search': () => json(200, [{ ...RITA, departments: ['tech'] }]) });
    type(screen.getByLabelText('Nome ou email'), 'rita');
    await screen.findByText('Ninguém muda o próprio acesso.');
    expect(screen.queryByLabelText(/Departamento para/)).toBeNull();
  });

  it('demasiadas pesquisas (429) mostra a frase e não deixa resultados antigos', async () => {
    await openPage({ 'POST /admin/access/search': () => error(429, 'rate_limited') });
    type(screen.getByLabelText('Nome ou email'), 'mar');
    expect((await screen.findByRole('alert')).textContent).toBe('Demasiados pedidos. Espera um pouco e tenta novamente.');
    expect(screen.queryByText(/Resultados para/)).toBeNull();
  });

  it('axe: sem violações na página com resultados e no diálogo de dar', async () => {
    const { container } = await search();
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
    type(screen.getByLabelText('Departamento para Maria Candidata'), 'presidente');
    fireEvent.click(screen.getByRole('button', { name: 'Dar acesso…' }));
    await dialog(/^Dar o acesso/);
    expect((await axe(document.body, AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});

describe('Acessos: quem pode ver', () => {
  it('o menu e o início têm «Acessos» com a permissão', async () => {
    openAdmin('/admin', LIST);
    await screen.findByRole('heading', { level: 1, name: /Olá, Rita/ }, SLOW);
    const menu = screen.getByRole('navigation', { name: 'Painel' });
    expect(within(menu).getByRole('link', { name: 'Acessos' }).getAttribute('href')).toBe('/admin/acessos');
  });

  it('sem a permissão o menu não tem «Acessos» e a página dá o aviso, sem pedir nada', async () => {
    const { calls } = openAdmin('/admin', { ...LIST, 'GET /admin/me': meWith(['seats.read'], ['mesa']) });
    await screen.findByRole('heading', { level: 1, name: /Olá, Rita/ }, SLOW);
    expect(within(screen.getByRole('navigation', { name: 'Painel' })).queryByRole('link', { name: 'Acessos' })).toBeNull();
    cleanup();
    const second = openAdmin('/admin/acessos', { ...LIST, 'GET /admin/me': meWith(['seats.read'], ['mesa']) });
    await screen.findByRole('heading', { name: /Sem permissão para esta página/ }, SLOW);
    expect(second.calls.some((c) => c.path.startsWith('/admin/access'))).toBe(false);
    expect(calls.some((c) => c.path.startsWith('/admin/access'))).toBe(false);
  });

  it('a página tem um só <h1> e zero violações do axe', async () => {
    const { container } = await openPage();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});
