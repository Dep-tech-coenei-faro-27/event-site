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

const row = (n: number, name: string | null, extra: Record<string, unknown> = {}) => ({
  reference: `ENEI-0000${n}`,
  person_id: n,
  person_name: name,
  contact_hidden: name === null,
  tier_name: 'Passe geral',
  quantity: 1,
  amount_cents: 4594,
  status: 'confirmed',
  overdue: false,
  created_at: '2026-11-09T10:00:00Z',
  confirmed_at: '2026-11-09T10:01:00Z',
  ...extra,
});

const ANA = row(103, 'Ana Silva');
const BRUNO = row(102, 'Bruno Reis', { status: 'pending', confirmed_at: null, quantity: 2 });
const CARLA = row(101, 'Carla Dias', { status: 'pending', confirmed_at: null, overdue: true });
const DARIO = row(100, 'Dário Gomes', { status: 'refund_due' });

const LIST: Record<string, Handler> = {
  'GET /admin/payments?limit=50': () => json(200, { items: [ANA, BRUNO, CARLA, DARIO], next_before_id: null }),
};

const PERMS = ['payments.read', 'people.contact', 'people.search'];

async function openList(routes: Record<string, Handler | Response> = {}, permissions = PERMS) {
  const view = openAdmin('/admin/pagamentos', { 'GET /admin/me': meWith(permissions, ['tesoureiro']), ...LIST, ...routes });
  await screen.findByRole('heading', { level: 1, name: 'Pagamentos' }, SLOW);
  await screen.findByRole('heading', { level: 2, name: 'Pagamentos' });
  await waitFor(() => expect(screen.queryByText('A carregar…')).toBeNull());
  return view;
}

const search = (text: string) => fireEvent.change(screen.getByLabelText('Pesquisar'), { target: { value: text } });
const searchCalls = (calls: { method: string; path: string; body: unknown }[]) =>
  calls.filter((c) => c.method === 'POST' && c.path === '/admin/payments/search');

describe('Pagamentos: a lista', () => {
  it('mostra cada pagamento com pessoa, valor e estado, e leva à sua página', async () => {
    await openList();
    const rows = within(screen.getByRole('table', { name: 'Pagamentos' })).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getByRole('link', { name: 'ENEI-0000103' }).getAttribute('href')).toBe('/admin/pagamentos/ENEI-0000103');
    expect(within(rows[0]).getByText('Ana Silva')).toBeTruthy();
    expect(within(rows[0]).getByText(/45,94/)).toBeTruthy();
    expect(within(rows[0]).getByText('Confirmado')).toBeTruthy();
    expect(within(rows[1]).getByText('Passe geral × 2')).toBeTruthy();
    expect(within(rows[3]).getByText('A reembolsar')).toBeTruthy();
    expect(screen.getByText('4 pagamentos carregados.')).toBeTruthy();
  });

  it('põe «Preso» só nos que estão à espera e já passaram o prazo', async () => {
    await openList();
    const rows = within(screen.getByRole('table', { name: 'Pagamentos' })).getAllByRole('row').slice(1);
    expect(within(rows[1]).queryByText('Preso')).toBeNull();
    expect(within(rows[2]).getByText('Preso')).toBeTruthy();
    expect(screen.getAllByText('Preso')).toHaveLength(1);
  });

  it('sem permissão de contacto, mostra só o número da conta', async () => {
    await openList({ 'GET /admin/payments?limit=50': () => json(200, { items: [row(7, null)], next_before_id: null }) }, ['payments.read']);
    expect(screen.getByText('Conta n.º 7')).toBeTruthy();
    expect(screen.getByText(/Pela referência do pagamento/)).toBeTruthy();
  });

  it('a lista vazia diz que não há pagamentos', async () => {
    await openList({ 'GET /admin/payments?limit=50': () => json(200, { items: [], next_before_id: null }) });
    expect(screen.getByText('Ainda não há pagamentos.')).toBeTruthy();
  });

  it('o menu de estado e o de modalidade pedem a lista com o filtro no endereço', async () => {
    const { calls } = await openList({
      'GET /admin/payments?limit=50&status=pending': () => json(200, { items: [BRUNO, CARLA], next_before_id: null }),
      'GET /admin/payments?limit=50&tier=geral&status=pending': () => json(200, { items: [BRUNO], next_before_id: null }),
    });
    expect((screen.getByLabelText('Estado do pagamento') as HTMLSelectElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('Estado do pagamento'), { target: { value: 'pending' } });
    await waitFor(() => expect(screen.getByText('2 pagamentos carregados.')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Modalidade'), { target: { value: 'geral' } });
    await waitFor(() => expect(screen.getByText('1 pagamento carregado.')).toBeTruthy());
    expect(calls.some((c) => c.path === '/admin/payments?limit=50&tier=geral&status=pending')).toBe(true);
  });

  it('a opção «Falhados e expirados» filtra por `closed`', async () => {
    const { calls } = await openList({
      'GET /admin/payments?limit=50&status=closed': () => json(200, { items: [], next_before_id: null }),
    });
    fireEvent.change(screen.getByLabelText('Estado do pagamento'), { target: { value: 'closed' } });
    await waitFor(() => expect(screen.getByText('Nenhum pagamento com estes filtros.')).toBeTruthy());
    expect(calls.some((c) => c.path === '/admin/payments?limit=50&status=closed')).toBe(true);
  });

  it('«Carregar mais» pede a página seguinte pelo cursor e não repete ninguém', async () => {
    const { calls } = await openList({
      'GET /admin/payments?limit=50': () => json(200, { items: [ANA, BRUNO], next_before_id: 102 }),
      'GET /admin/payments?limit=50&before_id=102': () => json(200, { items: [BRUNO, CARLA], next_before_id: null }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    await waitFor(() => expect(screen.getByText('3 pagamentos carregados.')).toBeTruthy());
    expect(calls.some((c) => c.path === '/admin/payments?limit=50&before_id=102')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Carregar mais' })).toBeNull();
  });

  it('um erro ao carregar oferece «Tentar novamente»', async () => {
    let fail = true;
    openAdmin('/admin/pagamentos', {
      'GET /admin/me': meWith(PERMS, ['tesoureiro']),
      'GET /admin/payments?limit=50': () => (fail ? json(500, { detail: 'x' }) : json(200, { items: [ANA], next_before_id: null })),
    });
    await screen.findByRole('heading', { name: 'Não foi possível carregar os pagamentos.' }, SLOW);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    await screen.findByRole('table');
  });

  it('passa a axe', async () => {
    const { container } = await openList();
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
  });

  it('quem não tem `payments.read` não vê a página', async () => {
    openAdmin('/admin/pagamentos', { 'GET /admin/me': meWith(['people.search'], ['mesa']), ...LIST });
    await screen.findByRole('heading', { name: /Sem permissão/i }, SLOW);
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('Pagamentos: a pesquisa', () => {
  it('pesquisa no corpo do pedido (nunca no endereço), com uma pausa na escrita', async () => {
    const { calls } = await openList({
      'POST /admin/payments/search': () => json(200, { items: [ANA], next_before_id: null }),
    });
    for (const text of ['a', 'an', 'ana', 'ana s']) search(text);
    await waitFor(() => expect(searchCalls(calls)).toHaveLength(1));
    expect(searchCalls(calls)[0].body).toEqual({ q: 'ana s', limit: 50 });
    expect(calls.some((c) => c.path.includes('ana'))).toBe(false);
    await waitFor(() => expect(screen.getByText(/Resultados para «ana s»/)).toBeTruthy());
  });

  it('junta os filtros ao texto e diz quando nada foi encontrado', async () => {
    const { calls } = await openList({
      'POST /admin/payments/search': () => json(200, { items: [], next_before_id: null }),
    });
    fireEvent.change(screen.getByLabelText('Estado do pagamento'), { target: { value: 'confirmed' } });
    search('zzz');
    await screen.findByText('Nenhum pagamento encontrado para «zzz» com estes filtros.');
    expect(searchCalls(calls).at(-1)?.body).toEqual({ q: 'zzz', limit: 50, status: 'confirmed' });
  });

  it('«Limpar pesquisa» esvazia a caixa e volta à lista', async () => {
    await openList({ 'POST /admin/payments/search': () => json(200, { items: [ANA], next_before_id: null }) });
    search('ana');
    await screen.findByText(/Resultados para «ana»/);
    fireEvent.click(screen.getByRole('button', { name: 'Limpar pesquisa' }));
    expect((screen.getByLabelText('Pesquisar') as HTMLInputElement).value).toBe('');
    await waitFor(() => expect(screen.getByText('4 pagamentos carregados.')).toBeTruthy());
  });
});

const detail = (extra: Record<string, unknown> = {}) => ({
  ...ANA,
  provider: 'stripe',
  provider_reference: 'pi_3Abc',
  discount_code: 'EARLY',
  expires_at: '2026-11-09T10:05:00Z',
  ticket_status: 'paid',
  person_linked: true,
  ...extra,
});

async function openPayment(reference: string, handler: Handler | Response, permissions = PERMS) {
  const view = openAdmin(`/admin/pagamentos/${reference}`, {
    'GET /admin/me': meWith(permissions, ['tesoureiro']),
    [`GET /admin/payments/${reference}`]: handler,
  });
  return view;
}

describe('Pagamentos: a página de um pagamento', () => {
  it('mostra o valor, o estado, o fornecedor, a pessoa e o bilhete', async () => {
    await openPayment('ENEI-0000103', () => json(200, detail()));
    await screen.findByRole('heading', { level: 1, name: 'ENEI-0000103' }, SLOW);
    expect(screen.getByText('Confirmado')).toBeTruthy();
    expect(screen.getByText('EARLY')).toBeTruthy();
    expect(screen.getByText('Stripe')).toBeTruthy();
    expect(screen.getByText('pi_3Abc')).toBeTruthy();
    expect(screen.getByText('Pago')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ana Silva' }).getAttribute('href')).toBe('/admin/pessoas/103');
    expect(screen.getByRole('link', { name: '← Voltar aos pagamentos' }).getAttribute('href')).toBe('/admin/pagamentos');
    expect(screen.queryByText(/NIF/)).toBeNull();
  });

  it('um pagamento preso diz que passou o prazo, e sem bilhete di-lo', async () => {
    await openPayment('ENEI-0000101', () =>
      json(200, detail({ ...CARLA, status: 'pending', overdue: true, ticket_status: null, provider_reference: null, discount_code: null })),
    );
    await screen.findByRole('heading', { level: 1, name: 'ENEI-0000101' }, SLOW);
    expect(screen.getByText('Preso: passou o prazo')).toBeTruthy();
    expect(screen.getByText('Este pagamento não emitiu bilhete')).toBeTruthy();
    expect(screen.queryByText('Código de desconto')).toBeNull();
  });

  it('só liga à ficha se a pessoa a pode abrir; sem contactos mostra o número da conta', async () => {
    await openPayment(
      'ENEI-00007',
      () => json(200, detail({ ...row(7, null), person_linked: false })),
      ['payments.read'],
    );
    await screen.findByRole('heading', { level: 1, name: 'ENEI-00007' }, SLOW);
    expect(screen.getByText('Conta n.º 7')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Conta n.º 7' })).toBeNull();
  });

  it('uma referência que não existe diz que não existe', async () => {
    await openPayment('ENEI-9999999', () => json(404, { detail: { code: 'not_found', message: 'Pagamento não encontrado.' } }));
    await screen.findByRole('heading', { name: 'Pagamento não encontrado' }, SLOW);
    expect(screen.getByText('Não existe nenhum pagamento com esta referência.')).toBeTruthy();
  });

  it('uma referência com sinais estranhos nem chega ao servidor', async () => {
    const { calls } = openAdmin('/admin/pagamentos/..%2Fpeople', { 'GET /admin/me': meWith(PERMS, ['tesoureiro']) });
    await screen.findByRole('heading', { name: 'Pagamento não encontrado' }, SLOW);
    expect(calls.some((c) => c.path.startsWith('/admin/payments'))).toBe(false);
  });

  it('um erro oferece «Tentar novamente»', async () => {
    let fail = true;
    await openPayment('ENEI-0000103', () => (fail ? json(500, { detail: 'x' }) : json(200, detail())));
    await screen.findByRole('heading', { name: 'Não foi possível carregar o pagamento.' }, SLOW);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    await screen.findByRole('heading', { level: 1, name: 'ENEI-0000103' });
  });

  it('passa a axe', async () => {
    const { container } = await openPayment('ENEI-0000103', () => json(200, detail()));
    await screen.findByRole('heading', { level: 1, name: 'ENEI-0000103' }, SLOW);
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});
