// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { json, type Handler } from '../../test/adminApiStub';
import { SLOW, meWith, openAdmin } from '../../test/adminRender';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };

const row = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  email: `${name.split(' ')[0].toLowerCase()}@example.com`,
  contact_hidden: false,
  ticket_tier: 'completo',
  ticket_status: 'paid',
  student_status: 'none',
  email_verified: true,
  is_active: true,
  created_at: '2026-11-01T10:00:00Z',
  ...extra,
});

const ANA = row(3, 'Ana Silva');
const BRUNO = row(2, 'Bruno Reis', { ticket_tier: null, ticket_status: null, student_status: 'verified' });
const CARLA = row(1, 'Carla Dias', { is_active: false, ticket_status: 'cancelled' });

const LIST: Record<string, Handler> = {
  'GET /admin/people?limit=50': () => json(200, { items: [ANA, BRUNO, CARLA], next_before_id: null }),
};

const PERMS = ['people.search', 'people.contact'];

async function openList(routes: Record<string, Handler | Response> = {}, permissions = PERMS) {
  const view = openAdmin('/admin/pessoas', { 'GET /admin/me': meWith(permissions, ['mesa']), ...LIST, ...routes });
  await screen.findByRole('heading', { level: 1, name: 'Pessoas' }, SLOW);
  await screen.findByRole('heading', { level: 2, name: 'Contas' });
  await waitFor(() => expect(screen.queryByText('A carregar…')).toBeNull());
  return view;
}

const search = (text: string) => fireEvent.change(screen.getByLabelText('Pesquisar'), { target: { value: text } });
const searchCalls = (calls: { method: string; path: string; body: unknown }[]) =>
  calls.filter((c) => c.method === 'POST' && c.path === '/admin/people/search');

describe('Pessoas: a lista', () => {
  it('mostra cada pessoa com bilhete e estado de estudante, e leva à ficha', async () => {
    await openList();
    const rows = within(screen.getByRole('table', { name: 'Pessoas' })).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByRole('link', { name: 'Ana Silva' }).getAttribute('href')).toBe('/admin/pessoas/3');
    expect(within(rows[0]).getByText('Experiência completa')).toBeTruthy();
    expect(within(rows[0]).getByText('Pago')).toBeTruthy();
    expect(within(rows[1]).getByText('Sem bilhete')).toBeTruthy();
    expect(within(rows[1]).getByText('Verificado')).toBeTruthy();
    expect(within(rows[2]).getByText('Conta desativada')).toBeTruthy();
    expect(within(rows[2]).getByText('Cancelado')).toBeTruthy();
    expect(screen.getByText('3 contas carregadas.')).toBeTruthy();
  });

  it('avisa, na linha, de quem ainda não confirmou o email', async () => {
    await openList({
      'GET /admin/people?limit=50': () =>
        json(200, { items: [ANA, row(8, 'Duarte Melo', { email_verified: false })], next_before_id: null }),
    });
    const rows = within(screen.getByRole('table', { name: 'Pessoas' })).getAllByRole('row').slice(1);
    expect(within(rows[0]).queryByText('Email por confirmar')).toBeNull();
    expect(within(rows[1]).getByText('Email por confirmar')).toBeTruthy();
  });

  it('sem permissão de contacto, a pessoa vê só o número da conta', async () => {
    await openList(
      { 'GET /admin/people?limit=50': () => json(200, { items: [row(5, 'x', { name: null, email: null, contact_hidden: true })], next_before_id: null }) },
      ['people.search'],
    );
    expect(screen.getByRole('link', { name: 'Conta n.º 5' })).toBeTruthy();
    expect(screen.getByText('Contactos ocultos para o teu departamento')).toBeTruthy();
    expect(screen.getByText(/Pela referência de um pagamento/)).toBeTruthy();
  });

  it('a lista vazia diz que não há contas', async () => {
    await openList({ 'GET /admin/people?limit=50': () => json(200, { items: [], next_before_id: null }) });
    expect(screen.getByText('Ainda não há contas.')).toBeTruthy();
  });

  it('os filtros pedem a lista com o filtro no endereço', async () => {
    const { calls } = await openList({
      'GET /admin/people?limit=50&tier=geral&status=paid&student=verified': () => json(200, { items: [ANA], next_before_id: null }),
    });
    fireEvent.change(screen.getByLabelText('Bilhete'), { target: { value: 'geral' } });
    fireEvent.change(screen.getByLabelText('Estado do bilhete'), { target: { value: 'paid' } });
    fireEvent.change(screen.getByLabelText('Estudante'), { target: { value: 'verified' } });
    await waitFor(() => expect(screen.getByText('1 conta carregada.')).toBeTruthy());
    expect(calls.some((c) => c.path === '/admin/people?limit=50&tier=geral&status=paid&student=verified')).toBe(true);
  });

  it('«Carregar mais» pede a página seguinte pelo cursor e não repete ninguém', async () => {
    const { calls } = await openList({
      'GET /admin/people?limit=50': () => json(200, { items: [ANA, BRUNO], next_before_id: 2 }),
      'GET /admin/people?limit=50&before_id=2': () => json(200, { items: [BRUNO, CARLA], next_before_id: null }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    await waitFor(() => expect(screen.getByText('3 contas carregadas.')).toBeTruthy());
    expect(calls.some((c) => c.path === '/admin/people?limit=50&before_id=2')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Carregar mais' })).toBeNull();
  });

  it('um erro ao carregar oferece «Tentar novamente»', async () => {
    let fail = true;
    openAdmin('/admin/pessoas', {
      'GET /admin/me': meWith(PERMS, ['mesa']),
      'GET /admin/people?limit=50': () => (fail ? json(500, { detail: 'x' }) : json(200, { items: [ANA], next_before_id: null })),
    });
    await screen.findByRole('heading', { name: 'Não foi possível carregar as pessoas.' }, SLOW);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    await screen.findByRole('table');
  });

  it('passa a axe', async () => {
    const { container } = await openList();
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});

describe('Pessoas: a pesquisa', () => {
  it('pesquisa no corpo do pedido (nunca no endereço), com uma pausa na escrita', async () => {
    const { calls } = await openList({
      'POST /admin/people/search': () => json(200, { items: [ANA], next_before_id: null }),
    });
    for (const text of ['a', 'an', 'ana', 'ana s']) search(text);
    await waitFor(() => expect(searchCalls(calls)).toHaveLength(1));
    expect(searchCalls(calls)[0].body).toEqual({ q: 'ana s', limit: 50 });
    expect(calls.some((c) => c.path.includes('ana'))).toBe(false);
    await screen.findByText(/Resultados para «ana s»: 1 conta carregada/);
  });

  it('inclui os filtros escolhidos, e esvaziar a caixa volta à lista inteira', async () => {
    const { calls } = await openList({
      'POST /admin/people/search': () => json(200, { items: [ANA], next_before_id: null }),
    });
    fireEvent.change(screen.getByLabelText('Estudante'), { target: { value: 'verified' } });
    search('bruno');
    await waitFor(() => expect(searchCalls(calls)).toHaveLength(1));
    expect(searchCalls(calls)[0].body).toEqual({ q: 'bruno', limit: 50, student: 'verified' });
    fireEvent.click(screen.getByRole('button', { name: 'Limpar pesquisa' }));
    expect((screen.getByLabelText('Pesquisar') as HTMLInputElement).value).toBe('');
  });

  it('sem resultados diz o que se procurou', async () => {
    await openList({ 'POST /admin/people/search': () => json(200, { items: [], next_before_id: null }) });
    search('zzzz');
    await screen.findByText('Nenhuma pessoa encontrada para «zzzz».');
  });

  it('uma pesquisa lenta mostra a frase do servidor', async () => {
    await openList({
      'POST /admin/people/search': () => json(503, { detail: { code: 'search_too_slow', message: 'texto do servidor' } }),
    });
    search('qualquer');
    await screen.findByText('A pesquisa demorou demasiado. Tenta com menos palavras ou com uma data.');
  });

  it('envia os campos (data=, nome=, …) tal como foram escritos', async () => {
    const { calls } = await openList({
      'POST /admin/people/search': () => json(200, { items: [], next_before_id: null }),
    });
    search('data=01/01/2026..12/12/2026 nome="ana maria"');
    await waitFor(() => expect(calls.filter((c) => c.path === '/admin/people/search')).toHaveLength(1));
    expect(calls.find((c) => c.path === '/admin/people/search')?.body).toMatchObject({
      q: 'data=01/01/2026..12/12/2026 nome="ana maria"',
    });
  });

  it('um campo que não existe, ou que o departamento não pode usar, diz porquê', async () => {
    await openList({
      'POST /admin/people/search': () => json(422, { detail: { code: 'query_field_unknown', message: 'x' } }),
    });
    search('cor=azul');
    await screen.findByText(/Esse campo não existe nesta pesquisa/);
  });

  it('sem os contactos, pesquisar por email diz que o departamento não pesquisa por esse campo', async () => {
    await openList({
      'POST /admin/people/search': () => json(422, { detail: { code: 'query_field_not_allowed', message: 'x' } }),
    });
    search('email=ana@');
    await screen.findByText(/O teu departamento não pesquisa por esse campo/);
  });
});
