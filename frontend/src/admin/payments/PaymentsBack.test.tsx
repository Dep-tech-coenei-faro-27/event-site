// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { json } from '../../test/adminApiStub';
import { SLOW, meWith, openAdmin } from '../../test/adminRender';
import { clearView } from './paymentsView';

beforeEach(() => clearView());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row = (n: number, name: string) => ({
  reference: `ENEI-0000${n}`,
  person_id: n,
  person_name: name,
  contact_hidden: false,
  tier_name: 'Passe geral',
  quantity: 1,
  amount_cents: 4594,
  status: 'confirmed',
  overdue: false,
  created_at: '2026-11-09T10:00:00Z',
  confirmed_at: '2026-11-09T10:01:00Z',
});

const detail = (n: number, name: string) => ({
  ...row(n, name),
  provider: 'stripe',
  provider_reference: 'pi_3Abc',
  discount_code: null,
  expires_at: '2026-11-09T10:05:00Z',
  ticket_status: 'paid',
  person_linked: true,
});

const person = (id: number, name: string, payments: ReturnType<typeof row>[]) => ({
  id,
  contact_hidden: false,
  account: {
    name,
    email: `p${id}@example.com`,
    phone: null,
    email_verified: true,
    email_verified_at: null,
    is_active: true,
    created_at: '2026-11-01T09:00:00Z',
    terms_version: null,
    terms_accepted_at: null,
  },
  tickets: [],
  student: { status: 'none', verified_at: null, proof: null },
  payments: payments.map((p) => ({ ...p, discount_code: null })),
  timeline: [],
});

const PERMS = ['payments.read', 'people.contact', 'people.search'];

function open(path = '/admin/pagamentos') {
  return openAdmin(path, {
    'GET /admin/me': meWith(PERMS, ['tesoureiro']),
    'GET /admin/payments?limit=50': () => json(200, { items: [row(103, 'Ana Silva'), row(102, 'Bruno Reis')], next_before_id: 102 }),
    'GET /admin/payments?limit=50&before_id=102': () => json(200, { items: [row(101, 'Carla Dias')], next_before_id: null }),
    'GET /admin/payments?limit=50&status=confirmed': () => json(200, { items: [row(103, 'Ana Silva')], next_before_id: null }),
    'GET /admin/payments/ENEI-0000101': () => json(200, detail(101, 'Carla Dias')),
    'GET /admin/payments/ENEI-0000103': () => json(200, detail(103, 'Ana Silva')),
    'GET /admin/people/101': () => json(200, person(101, 'Carla Dias', [row(101, 'Carla Dias')])),
    'GET /admin/people/103': () => json(200, person(103, 'Ana Silva', [row(103, 'Ana Silva')])),
  });
}

const listCalls = (calls: { path: string }[]) => calls.filter((c) => c.path.startsWith('/admin/payments?')).length;

describe('Pagamentos: «Voltar» deixa as coisas como estavam', () => {
  it('a lista volta com as páginas carregadas e sem a pedir outra vez', async () => {
    const { calls } = open();
    await screen.findByRole('link', { name: 'ENEI-0000103' }, SLOW);
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    await screen.findByRole('link', { name: 'ENEI-0000101' });
    const before = listCalls(calls);
    fireEvent.click(screen.getByRole('link', { name: 'ENEI-0000101' }));
    await screen.findByRole('heading', { level: 1, name: 'ENEI-0000101' });
    fireEvent.click(screen.getByRole('link', { name: '← Voltar aos pagamentos' }));
    await screen.findByRole('link', { name: 'ENEI-0000101' });
    expect(screen.getByRole('link', { name: 'ENEI-0000103' })).toBeTruthy();
    expect(screen.getByText('3 pagamentos carregados.')).toBeTruthy();
    expect(listCalls(calls)).toBe(before);
  });

  it('a lista volta com o filtro escolhido e o que estava escrito', async () => {
    open();
    await screen.findByRole('link', { name: 'ENEI-0000103' }, SLOW);
    fireEvent.change(screen.getByLabelText('Estado do pagamento'), { target: { value: 'confirmed' } });
    await waitFor(() => expect(screen.getByText('1 pagamento carregado.')).toBeTruthy());
    fireEvent.click(screen.getByRole('link', { name: 'ENEI-0000103' }));
    await screen.findByRole('heading', { level: 1, name: 'ENEI-0000103' });
    fireEvent.click(screen.getByRole('link', { name: '← Voltar aos pagamentos' }));
    await screen.findByRole('link', { name: 'ENEI-0000103' });
    expect((screen.getByLabelText('Estado do pagamento') as HTMLSelectElement).value).toBe('confirmed');
    expect(screen.getByText('1 pagamento carregado.')).toBeTruthy();
  });

  it('da lista à pessoa, o «voltar» da ficha volta ao pagamento e deste à lista', async () => {
    open();
    await screen.findByRole('link', { name: 'ENEI-0000103' }, SLOW);
    fireEvent.click(screen.getByRole('link', { name: 'ENEI-0000103' }));
    await screen.findByRole('heading', { level: 1, name: 'ENEI-0000103' });
    fireEvent.click(screen.getByRole('link', { name: 'Ana Silva' }));
    await screen.findByRole('heading', { level: 2, name: 'Conta' });
    // A ficha veio de um pagamento: o «voltar» diz-o e leva lá.
    expect(screen.queryByRole('link', { name: '← Voltar às pessoas' })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: '← Voltar ao pagamento' }));
    await screen.findByRole('heading', { level: 1, name: 'ENEI-0000103' });
    fireEvent.click(screen.getByRole('link', { name: '← Voltar aos pagamentos' }));
    await screen.findByRole('link', { name: 'ENEI-0000103' });
    expect(screen.getByRole('heading', { level: 1, name: 'Pagamentos' })).toBeTruthy();
  });

  it('do pagamento aberto a partir da ficha, o «voltar» volta à pessoa', async () => {
    open('/admin/pessoas/103');
    await screen.findByRole('heading', { level: 2, name: 'Conta' }, SLOW);
    fireEvent.click(screen.getByRole('link', { name: 'ENEI-0000103' }));
    await screen.findByRole('heading', { level: 1, name: 'ENEI-0000103' });
    expect(screen.queryByRole('link', { name: '← Voltar aos pagamentos' })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: '← Voltar à pessoa' }));
    await screen.findByRole('heading', { level: 2, name: 'Conta' });
    expect(screen.getByRole('link', { name: '← Voltar às pessoas' })).toBeTruthy();
  });

  it('a ficha deixa-se na posição em que estava', async () => {
    open('/admin/pessoas/103');
    await screen.findByRole('heading', { level: 2, name: 'Conta' }, SLOW);
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    Object.defineProperty(window, 'scrollY', { value: 640, configurable: true });
    fireEvent.click(screen.getByRole('link', { name: 'ENEI-0000103' }));
    await screen.findByRole('heading', { level: 1, name: 'ENEI-0000103' });
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    scrollTo.mockClear();
    fireEvent.click(screen.getByRole('link', { name: '← Voltar à pessoa' }));
    await screen.findByRole('heading', { level: 2, name: 'Conta' });
    expect(scrollTo).toHaveBeenCalledWith({ top: 640, behavior: 'instant' });
  });
});
