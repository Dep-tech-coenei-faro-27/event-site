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

  it('envia os campos (data=, valor=, …) tal como foram escritos', async () => {
    const { calls } = await openList({
      'POST /admin/payments/search': () => json(200, { items: [ANA], next_before_id: null }),
    });
    search('data=05/12/2026..10/12/2026 valor=10..50 codigo="early bird"');
    await waitFor(() => expect(searchCalls(calls)).toHaveLength(1));
    expect(searchCalls(calls)[0].body).toEqual({ q: 'data=05/12/2026..10/12/2026 valor=10..50 codigo="early bird"', limit: 50 });
  });

  it('um campo que não existe diz que não existe', async () => {
    await openList({
      'POST /admin/payments/search': () => json(422, { detail: { code: 'query_field_unknown', message: 'x' } }),
    });
    search('cor=azul');
    await screen.findByText(/Esse campo não existe nesta pesquisa/);
  });

  it('um campo que o departamento não pode usar diz que não pode', async () => {
    await openList({
      'POST /admin/payments/search': () => json(422, { detail: { code: 'query_field_not_allowed', message: 'x' } }),
    });
    search('email=ana@');
    await screen.findByText(/O teu departamento não pesquisa por esse campo/);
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

describe('Pagamentos: reembolsar', () => {
  const REFUNDER = [...PERMS, 'payments.refund'];
  const REF = 'ENEI-0000103';
  const REFUND = `POST /admin/payments/${REF}/refund`;
  const done = { reference: REF, status: 'refunded', amount_cents: 4594, ticket_cancelled: true, already_refunded: false };
  const error = (status: number, code: string, message: string) => () => json(status, { detail: { code, message } });

  const openRefund = (routes: Record<string, Handler | Response> = {}, extra: Record<string, unknown> = {}, permissions = REFUNDER) =>
    openAdmin(`/admin/pagamentos/${REF}`, {
      'GET /admin/me': meWith(permissions, ['tesoureiro']),
      [`GET /admin/payments/${REF}`]: () => json(200, detail(extra)),
      ...routes,
    });

  it('sem payments.refund não há cartão nem botão', async () => {
    await openRefund({}, {}, PERMS);
    await screen.findByRole('heading', { level: 1, name: REF }, SLOW);
    expect(screen.queryByRole('heading', { name: 'Reembolso' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Reembolsar/ })).toBeNull();
  });

  it.each(['pending', 'refunded', 'failed', 'expired'])('um pagamento %s não se reembolsa', async (status) => {
    await openRefund({}, { status, confirmed_at: null });
    await screen.findByRole('heading', { level: 1, name: REF }, SLOW);
    expect(screen.queryByRole('button', { name: /Reembolsar/ })).toBeNull();
  });

  it('um pagamento confirmado avisa que o bilhete se cancela e só deixa confirmar com motivo', async () => {
    await openRefund();
    fireEvent.click(await screen.findByRole('button', { name: 'Reembolsar…' }, SLOW));
    const dialog = await screen.findByRole('dialog', { name: 'Reembolsar este pagamento' });
    expect(within(dialog).getByText(/45,94/, { selector: 'strong' })).toBeTruthy();
    expect(within(dialog).getByText(/Ana Silva/)).toBeTruthy();
    expect(within(dialog).getByText(/O bilhete deste pagamento fica cancelado/)).toBeTruthy();
    const confirm = within(dialog).getByRole('button', { name: /Reembolsar 45,94/ }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: 'site_error' } });
    expect(confirm.disabled).toBe(false);
  });

  it('a reembolsar, sem bilhete: não fala de bilhete', async () => {
    await openRefund({}, { status: 'refund_due', ticket_status: null });
    fireEvent.click(await screen.findByRole('button', { name: 'Reembolsar…' }, SLOW));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText(/bilhete deste pagamento/)).toBeNull();
    expect(screen.getByText(/não há bilhete para dar/)).toBeTruthy();
  });

  it('reembolsa com o motivo escolhido, diz o resultado e recarrega o pagamento', async () => {
    let refunded = false;
    const { calls } = await openRefund(
      { [REFUND]: () => ((refunded = true), json(200, done)) },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Reembolsar…' }, SLOW));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: 'duplicate' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Reembolsar 45,94/ }));
    await screen.findByText('Reembolsado: 45,94 €. O bilhete ficou cancelado e o lugar livre.');
    expect(refunded).toBe(true);
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe(`/admin/payments/${REF}/refund`);
    expect(post.headers['X-Admin-Request']).toBe('1');
    expect(post.body).toEqual({ reason: 'duplicate' });
    expect(screen.queryByRole('dialog')).toBeNull();
    // O recarregamento é um efeito, depois de o resultado aparecer: com a máquina carregada, não é logo.
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'GET' && c.path === `/admin/payments/${REF}`).length).toBeGreaterThan(1),
    );
  });

  it('já reembolsado: diz que já estava', async () => {
    await openRefund({ [REFUND]: () => json(200, { ...done, ticket_cancelled: false, already_refunded: true }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Reembolsar…' }, SLOW));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: 'duplicate' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Reembolsar 45,94/ }));
    await screen.findByText('Este pagamento já estava reembolsado.');
  });

  it.each([
    [502, 'provider_error', 'O fornecedor não conseguiu devolver o dinheiro. O pagamento ficou como estava: tenta outra vez daqui a pouco.'],
    [403, 'own_payment', 'Não podes tratar de um pagamento da tua própria conta. Pede a outra pessoa com acesso.'],
    [409, 'nothing_to_refund', 'Este pagamento não chegou a ser pago: não há dinheiro para devolver.'],
  ])('o erro %s fica no diálogo, com a frase do servidor, e dá para tentar outra vez', async (status, code, message) => {
    await openRefund({ [REFUND]: error(status, code, message) });
    fireEvent.click(await screen.findByRole('button', { name: 'Reembolsar…' }, SLOW));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: 'site_error' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Reembolsar 45,94/ }));
    await within(dialog).findByText(message);
    expect((within(dialog).getByRole('button', { name: /Reembolsar 45,94/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/^Reembolsado/)).toBeNull();
  });

  it('um 429 diz quando tentar outra vez', async () => {
    await openRefund({
      [REFUND]: () => new Response(JSON.stringify({ detail: { code: 'rate_limited', message: 'x' } }), { status: 429, headers: { 'Retry-After': '30' } }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Reembolsar…' }, SLOW));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: 'duplicate' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Reembolsar 45,94/ }));
    await within(dialog).findByText(/dentro de 30 segundos/);
  });

  it('uma resposta que não é a esperada manda confirmar o estado antes de repetir', async () => {
    await openRefund({ [REFUND]: () => json(200, { ok: true }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Reembolsar…' }, SLOW));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: 'duplicate' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Reembolsar 45,94/ }));
    await within(dialog).findByText(/Confirma o estado do pagamento antes de repetir/);
  });

  it('Cancelar fecha o diálogo sem pedir nada ao servidor', async () => {
    const { calls } = await openRefund();
    fireEvent.click(await screen.findByRole('button', { name: 'Reembolsar…' }, SLOW));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('o diálogo passa a axe', async () => {
    await openRefund();
    fireEvent.click(await screen.findByRole('button', { name: 'Reembolsar…' }, SLOW));
    const dialog = await screen.findByRole('dialog');
    expect((await axe(dialog, AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});
