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

const finding = (kind: string, extra: Record<string, unknown> = {}) => ({
  level: 'problem',
  kind,
  recent: false,
  reference: 'ENEI-0000000302',
  payment_intent: 'pi_000302',
  site_status: 'pending',
  site_amount_cents: 4594,
  stripe_status: 'succeeded',
  stripe_amount_cents: 4594,
  stripe_refunded_cents: 0,
  ...extra,
});

const TOTALS = { stripe_paid: 8, stripe_cents: 40000, stripe_refunded_cents: 6000, site_counted: 6, site_cents: 35000, other_paid: 2 };

const run = (extra: Record<string, unknown> = {}) => ({
  id: 5,
  ran_at: '2026-12-09T10:00:00Z',
  ran_by: 'Rui Costa',
  problems: 3,
  infos: 1,
  totals: TOTALS,
  findings: [
    finding('not_counted'),
    finding('unknown_to_site', { reference: '', payment_intent: 'pi_unknown', site_status: '', site_amount_cents: null }),
    finding('disputed', { reference: 'ENEI-0000000307', site_status: 'confirmed' }),
    finding('partial_refund_ticket_valid', { level: 'info', reference: 'ENEI-0000000306', site_status: 'confirmed', stripe_refunded_cents: 1000 }),
  ],
  compared_with: null,
  findings_left_out: 0,
  ...extra,
});

const PERMS = ['payments.read', 'payments.reconcile'];

async function openPage(routes: Record<string, Handler | Response> = {}, permissions = PERMS) {
  const view = openAdmin('/admin/pagamentos/conferencia', {
    'GET /admin/me': meWith(permissions, ['tesoureiro']),
    'GET /admin/payments/reconcile/latest': () => json(200, { latest: run(), previous: [] }),
    ...routes,
  });
  await screen.findByRole('heading', { level: 1, name: 'Conferir com o Stripe' }, SLOW);
  await screen.findByRole('heading', { level: 2, name: 'Última conferência' });
  return view;
}

describe('Conferir com o Stripe', () => {
  it('mostra a última conferência: quando, quem, totais e a diferença', async () => {
    await openPage();
    expect(screen.getByText(/por Rui Costa/)).toBeTruthy();
    expect(screen.getByText('3 pagamentos não batem')).toBeTruthy();
    expect(screen.getByText('1 a ter em conta')).toBeTruthy();
    expect(screen.getByText(/8 pagamentos, .*400,00.* recebidos/)).toBeTruthy();
    expect(screen.getByText(/60,00.* já reembolsados/)).toBeTruthy();
    expect(screen.getByText(/6 pagamentos, .*350,00.* contados/)).toBeTruthy();
    expect(screen.getByText(/50,00.* a mais no Stripe/)).toBeTruthy();
    expect(screen.getByText(/2 pagamentos de outros produtos/)).toBeTruthy();
  });

  it('cada problema é uma frase e liga à página do pagamento; os que o site não conhece não ligam', async () => {
    await openPage();
    const table = screen.getByRole('table', { name: 'Pagamentos que não batem' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByRole('link', { name: 'ENEI-0000000302' }).getAttribute('href')).toBe('/admin/pagamentos/ENEI-0000000302');
    expect(within(rows[0]).getByText(/O Stripe recebeu .*45,94.* e o site não o contou: está como «Por pagar», sem bilhete/)).toBeTruthy();
    expect(within(rows[1]).queryByRole('link')).toBeNull();
    expect(within(rows[1]).getByText('pi_unknown')).toBeTruthy();
    expect(within(rows[1]).getByText(/pagamento que o site não conhece/)).toBeTruthy();
    expect(within(rows[2]).getByText(/Disputa aberta pelo banco/)).toBeTruthy();
  });

  it('marca o que é novo desde a conferência anterior', async () => {
    const withNew = run({
      compared_with: '2026-12-08T09:00:00Z',
      findings: [finding('not_counted', { is_new: true }), finding('disputed', { reference: 'ENEI-0000000307', site_status: 'confirmed' })],
    });
    await openPage({ 'GET /admin/payments/reconcile/latest': () => json(200, { latest: withNew, previous: [] }) });
    const rows = within(screen.getByRole('table', { name: 'Pagamentos que não batem' })).getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Novo')).toBeTruthy();
    expect(within(rows[1]).queryByText('Novo')).toBeNull();
    expect(screen.getByText(/1 problema novo desde a conferência de/)).toBeTruthy();
  });

  it('sem nada de novo, diz-o; sem conferência anterior, não diz nada', async () => {
    await openPage({
      'GET /admin/payments/reconcile/latest': () => json(200, { latest: run({ compared_with: '2026-12-08T09:00:00Z' }), previous: [] }),
    });
    expect(screen.getByText(/Nenhum problema novo desde a conferência de/)).toBeTruthy();
    cleanup();
    await openPage();
    expect(screen.queryByText(/problema novo|Nenhum problema novo/)).toBeNull();
    expect(screen.queryByText('Novo')).toBeNull();
  });

  it('o que é só informação fica à parte', async () => {
    await openPage();
    const table = screen.getByRole('table', { name: 'Pagamentos a ter em conta' });
    expect(within(table).getByText(/Reembolso parcial de .*10,00.* no Stripe/)).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Pagamentos que não batem' })).queryByText(/Reembolso parcial/)).toBeNull();
  });

  it('uma conferência limpa diz que não há nada por resolver', async () => {
    await openPage({
      'GET /admin/payments/reconcile/latest': () => json(200, { latest: run({ problems: 0, infos: 0, findings: [] }), previous: [] }),
    });
    expect(screen.getByText('Tudo bate')).toBeTruthy();
    expect(screen.getByText(/Nada por resolver/)).toBeTruthy();
  });

  it('sem nenhuma conferência, explica e oferece «Conferir agora»', async () => {
    await openPage({ 'GET /admin/payments/reconcile/latest': () => json(200, { latest: null, previous: [] }) });
    expect(screen.getByText(/Ainda ninguém conferiu/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Conferir agora' })).toBeTruthy();
  });

  it('lista as conferências anteriores só com a data e o resultado', async () => {
    await openPage({
      'GET /admin/payments/reconcile/latest': () =>
        json(200, { latest: run(), previous: [{ id: 4, ran_at: '2026-12-08T09:00:00Z', ran_by: 'Rui Costa', problems: 0, infos: 0 }] }),
    });
    const list = screen.getByRole('heading', { level: 2, name: 'Conferências anteriores' }).closest('section')!;
    expect(within(list).getByText(/por Rui Costa: tudo bate/)).toBeTruthy();
  });

  it('«Conferir agora» corre a conferência e mostra o resultado novo', async () => {
    let latest: unknown = { latest: null, previous: [] };
    const { calls } = await openPage({
      'GET /admin/payments/reconcile/latest': () => json(200, latest),
      'POST /admin/payments/reconcile': () => {
        latest = { latest: run(), previous: [] };
        return json(200, run());
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Conferir agora' }));

    expect(await screen.findByText('Conferido: 3 pagamentos não batem.')).toBeTruthy();
    await screen.findByRole('table', { name: 'Pagamentos que não batem' });
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/admin/payments/reconcile')).toHaveLength(1);
  });

  it('se o Stripe falha, diz-o e não mexe no que estava', async () => {
    await openPage({
      'POST /admin/payments/reconcile': () =>
        json(502, { detail: { code: 'stripe_read_failed', message: 'x' } }),
    });

    fireEvent.click(screen.getByRole('button', { name: 'Conferir agora' }));

    expect(await screen.findByText(/Não foi possível ler o Stripe\. Não ficou nada guardado/)).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Pagamentos que não batem' })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Conferir agora' }).hasAttribute('disabled')).toBe(false));
  });

  it('o limite por hora diz-se por extenso', async () => {
    await openPage({ 'POST /admin/payments/reconcile': () => json(429, { detail: 'x' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Conferir agora' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('se a última conferência não carrega, deixa tentar outra vez', async () => {
    let fail = true;
    openAdmin('/admin/pagamentos/conferencia', {
      'GET /admin/me': meWith(PERMS, ['tesoureiro']),
      'GET /admin/payments/reconcile/latest': () => (fail ? json(500, { detail: 'x' }) : json(200, { latest: null, previous: [] })),
    });
    const retry = await screen.findByRole('button', { name: 'Tentar novamente' }, SLOW);
    fail = false;
    fireEvent.click(retry);
    expect(await screen.findByText(/Ainda ninguém conferiu/)).toBeTruthy();
  });

  it('não tem botões que corrijam nada', async () => {
    await openPage();
    expect(screen.queryByRole('button', { name: /reembols/i })).toBeNull();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(expect.arrayContaining(['Conferir agora']));
  });

  it('passa a axe', async () => {
    const { container } = await openPage();
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});

describe('Pagamentos: a ligação à conferência', () => {
  const LIST = { 'GET /admin/payments?limit=50': () => json(200, { items: [], next_before_id: null }) };

  it('só aparece a quem pode conferir', async () => {
    openAdmin('/admin/pagamentos', { 'GET /admin/me': meWith(['payments.read'], ['comercial']), ...LIST });
    await screen.findByRole('heading', { level: 2, name: 'Pagamentos' }, SLOW);
    expect(screen.queryByRole('link', { name: 'Abrir a conferência' })).toBeNull();
    cleanup();

    openAdmin('/admin/pagamentos', { 'GET /admin/me': meWith(PERMS, ['tesoureiro']), ...LIST });
    const link = await screen.findByRole('link', { name: 'Abrir a conferência' }, SLOW);
    expect(link.getAttribute('href')).toBe('/admin/pagamentos/conferencia');
  });
});
