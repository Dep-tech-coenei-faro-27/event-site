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

const REF = 'ENEI-0000000601';
const PERMS = ['payments.read', 'people.contact', 'people.search'];
const SYNCER = [...PERMS, 'payments.reconcile'];
const SYNC = `POST /admin/payments/${REF}/sync`;
const synced = { reference: REF, outcome: 'synced', status: 'confirmed', stripe_status: 'confirmed', ticket_issued: true };
const error = (status: number, code: string, message: string) => () => json(status, { detail: { code, message } });

const payment = (extra: Record<string, unknown> = {}) => ({
  reference: REF,
  person_id: 103,
  person_name: 'Ana Silva',
  contact_hidden: false,
  tier_name: 'Passe geral',
  quantity: 1,
  amount_cents: 4594,
  status: 'expired',
  overdue: false,
  created_at: '2026-11-09T10:00:00Z',
  confirmed_at: null,
  provider: 'stripe',
  provider_reference: 'pi_3Abc',
  discount_code: null,
  expires_at: '2026-11-09T10:05:00Z',
  ticket_status: null,
  person_linked: true,
  ...extra,
});

const open = (routes: Record<string, Handler | Response> = {}, extra: Record<string, unknown> = {}, permissions = SYNCER) =>
  openAdmin(`/admin/pagamentos/${REF}`, {
    'GET /admin/me': meWith(permissions, ['tesoureiro']),
    [`GET /admin/payments/${REF}`]: () => json(200, payment(extra)),
    ...routes,
  });

const ask = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Sincronizar…' }, SLOW));
  return screen.findByRole('dialog', { name: 'Sincronizar com o Stripe' });
};

describe('Pagamento: sincronizar com o Stripe', () => {
  it('sem payments.reconcile não há cartão nem botão', async () => {
    await open({}, {}, PERMS);
    await screen.findByRole('heading', { level: 1, name: REF }, SLOW);
    expect(screen.queryByRole('heading', { name: 'Sincronizar com o Stripe' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Sincronizar/ })).toBeNull();
  });

  it.each(['pending', 'failed', 'expired'])('um pagamento %s do Stripe pode sincronizar-se', async (status) => {
    await open({}, { status });
    expect(await screen.findByRole('button', { name: 'Sincronizar…' }, SLOW)).toBeTruthy();
  });

  it.each([
    ['confirmado', { status: 'confirmed', confirmed_at: '2026-11-09T10:01:00Z', ticket_status: 'paid' }],
    ['a reembolsar', { status: 'refund_due' }],
    ['reembolsado', { status: 'refunded' }],
    ['de outro fornecedor', { provider: 'seed' }],
  ])('um pagamento %s não tem botão', async (_name, extra) => {
    await open({}, extra);
    await screen.findByRole('heading', { level: 1, name: REF }, SLOW);
    expect(screen.queryByRole('button', { name: /Sincronizar/ })).toBeNull();
  });

  it('explica o que acontece e sincroniza sem pedir mais nada', async () => {
    let stage = 0;
    const { calls } = await open({
      [SYNC]: () => ((stage = 1), json(200, synced)),
      [`GET /admin/payments/${REF}`]: () => json(200, payment(stage ? { status: 'confirmed', ticket_status: 'paid' } : {})),
    });
    const dialog = await ask();
    expect(within(dialog).getByText(/emite o bilhete/)).toBeTruthy();
    expect(within(dialog).getByText(/Ana Silva/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sincronizar' }));
    await screen.findByText('O Stripe recebeu o dinheiro: o pagamento fica contado e o bilhete foi emitido.');
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe(`/admin/payments/${REF}/sync`);
    expect(post.headers['X-Admin-Request']).toBe('1');
    expect(screen.queryByRole('dialog')).toBeNull();
    // O pagamento passou a confirmado e o cartão desapareceu: a mensagem fica na página.
    await screen.findByText('Confirmado', { selector: 'span' }, SLOW);
    expect(screen.queryByRole('button', { name: 'Sincronizar…' })).toBeNull();
    expect(screen.getByText('O Stripe recebeu o dinheiro: o pagamento fica contado e o bilhete foi emitido.')).toBeTruthy();
    // O recarregamento é um efeito, depois de o resultado aparecer: com a máquina carregada, não é logo.
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'GET' && c.path === `/admin/payments/${REF}`).length).toBeGreaterThan(1),
    );
  });

  it.each([
    ['refund_due', /Ficou «A reembolsar»/],
    ['already_counted', /já conta este pagamento/],
    ['not_paid_at_stripe', /não recebeu este dinheiro/],
    ['not_found_at_stripe', /não conhece este pagamento/],
  ])('o resultado «%s» diz-se', async (outcome, text) => {
    await open({ [SYNC]: () => json(200, { ...synced, outcome, ticket_issued: false, stripe_status: null }) });
    const dialog = await ask();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sincronizar' }));
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it.each([
    [409, 'amount_differs', 'O Stripe recebeu um valor diferente do que o site cobrou: não se sincroniza. Vê o pagamento no painel do Stripe.'],
    [409, 'refunded_at_stripe', 'O Stripe já devolveu dinheiro deste pagamento: não se sincroniza. Vê o pagamento no painel do Stripe.'],
    [409, 'not_syncable_here', 'Este pagamento não é do Stripe: não há nada para sincronizar.'],
    [502, 'stripe_read_failed', 'Não foi possível ler o Stripe. Não ficou nada guardado: tenta outra vez daqui a pouco.'],
    [403, 'own_payment', 'Não podes tratar de um pagamento da tua própria conta. Pede a outra pessoa com acesso.'],
  ])('a falha %i %s mostra o texto no diálogo e deixa tentar outra vez', async (status, code, message) => {
    await open({ [SYNC]: error(status, code, 'texto do servidor') });
    const dialog = await ask();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sincronizar' }));
    expect(await within(dialog).findByText(message)).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: 'Sincronizar' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('o diálogo não tem problemas de acessibilidade', async () => {
    await open();
    const dialog = await ask();
    expect((await axe(dialog, AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});
