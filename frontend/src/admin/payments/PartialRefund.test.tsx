// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { json, type Handler } from '../../test/adminApiStub';
import { SLOW, meWith, openAdmin } from '../../test/adminRender';
import { parseEuros } from './paymentsText';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };

const REF = 'ENEI-0000103';
const PERMS = ['payments.read', 'people.contact', 'people.search'];
const BOTH = [...PERMS, 'payments.refund', 'tickets.cancel'];
const PARTIAL = `POST /admin/payments/${REF}/partial-refund`;
const done = { reference: REF, status: 'refunded', charged_cents: 4594, refunded_cents: 2000, ticket_cancelled: true, already_done: false, resumed: false };
const error = (status: number, code: string, message: string) => () => json(status, { detail: { code, message } });

const payment = (extra: Record<string, unknown> = {}) => ({
  reference: REF,
  person_id: 103,
  person_name: 'Ana Silva',
  contact_hidden: false,
  tier_name: 'Passe geral',
  quantity: 1,
  amount_cents: 4594,
  status: 'confirmed',
  overdue: false,
  created_at: '2026-11-09T10:00:00Z',
  confirmed_at: '2026-11-09T10:01:00Z',
  provider: 'stripe',
  provider_reference: 'pi_3Abc',
  discount_code: null,
  expires_at: '2026-11-09T10:05:00Z',
  ticket_status: 'paid',
  person_linked: true,
  refunds: [],
  ...extra,
});

const open = (routes: Record<string, Handler | Response> = {}, extra: Record<string, unknown> = {}, permissions = BOTH) =>
  openAdmin(`/admin/pagamentos/${REF}`, {
    'GET /admin/me': meWith(permissions, ['tesoureiro']),
    [`GET /admin/payments/${REF}`]: () => json(200, payment(extra)),
    ...routes,
  });

const fill = async (amount: string, reason = 'cannot_attend', day = '2027-01-05') => {
  fireEvent.click(await screen.findByRole('button', { name: 'Reembolsar em parte…' }, SLOW));
  const dialog = await screen.findByRole('dialog', { name: 'Reembolsar em parte' });
  fireEvent.change(within(dialog).getByLabelText('Valor a devolver (€)'), { target: { value: amount } });
  fireEvent.change(within(dialog).getByLabelText('Dia em que a pessoa pediu'), { target: { value: day } });
  if (reason) fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: reason } });
  return dialog;
};

describe('parseEuros', () => {
  it.each([
    ['12,50', 1250],
    ['12.5', 1250],
    ['12', 1200],
    ['0,01', 1],
    [' 7,05 ', 705],
  ])('«%s» são %i cêntimos', (text, cents) => expect(parseEuros(text)).toBe(cents));
  it.each(['', 'abc', '1,234', '-3', '1,2,3', '12 €', '1234567'])('«%s» não é um valor', (text) => expect(parseEuros(text)).toBeNull());
});

describe('Pagamento: reembolso parcial', () => {
  it.each([
    ['sem payments.refund', ['payments.read', 'tickets.cancel']],
    ['sem tickets.cancel', ['payments.read', 'payments.refund']],
  ])('%s não há cartão nem botão', async (_name, permissions) => {
    await open({}, {}, permissions);
    await screen.findByRole('heading', { level: 1, name: REF }, SLOW);
    expect(screen.queryByRole('heading', { name: 'Reembolso parcial' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Reembolsar em parte/ })).toBeNull();
  });

  it.each([
    ['a reembolsar', { status: 'refund_due', ticket_status: null }],
    ['por pagar', { status: 'pending', ticket_status: 'pending' }],
    ['já reembolsado', { status: 'refunded', ticket_status: 'cancelled' }],
  ])('um pagamento %s não se reembolsa em parte', async (_name, extra) => {
    await open({}, extra);
    await screen.findByRole('heading', { level: 1, name: REF }, SLOW);
    expect(screen.queryByRole('button', { name: /Reembolsar em parte/ })).toBeNull();
  });

  it('avisa que o bilhete fica retirado, mostra o máximo e só deixa confirmar com tudo preenchido', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Reembolsar em parte…' }, SLOW));
    const dialog = await screen.findByRole('dialog', { name: 'Reembolsar em parte' });
    expect(within(dialog).getByText(/O bilhete fica retirado/)).toBeTruthy();
    expect(within(dialog).getByText(/Máximo 45,93/)).toBeTruthy();
    const confirm = within(dialog).getByRole('button', { name: 'Reembolsar' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Valor a devolver (€)'), { target: { value: '20' } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Dia em que a pessoa pediu'), { target: { value: '2027-01-05' } });
    fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: 'other' } });
    expect((within(dialog).getByRole('button', { name: /Reembolsar 20,00/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Qual é o motivo?'), { target: { value: 'Pedido da direção' } });
    expect((within(dialog).getByRole('button', { name: /Reembolsar 20,00/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('o motivo escrito vai no pedido', async () => {
    const { calls } = await open({ [PARTIAL]: () => json(200, done) });
    const dialog = await fill('20', 'other');
    fireEvent.change(within(dialog).getByLabelText('Qual é o motivo?'), { target: { value: 'Pedido da direção' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Reembolsar 20,00/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ amount_cents: 2000, reason: 'other', note: 'Pedido da direção', requested_on: '2027-01-05' });
  });

  it.each(['0', '45,94', '50', 'abc', '1,234'])('o valor «%s» não deixa confirmar', async (value) => {
    await open();
    const dialog = await fill(value);
    expect((within(dialog).getByRole('button', { name: /^Reembolsar/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('devolve o valor pedido com a chave do pedido, diz o resultado e recarrega', async () => {
    let refunded = false;
    const { calls } = await open({
      [PARTIAL]: () => ((refunded = true), json(200, done)),
      [`GET /admin/payments/${REF}`]: () => json(200, payment(refunded ? { status: 'refunded', ticket_status: 'cancelled' } : {})),
    });
    const dialog = await fill('20,00', 'personal_or_health');
    fireEvent.click(within(dialog).getByRole('button', { name: /Reembolsar 20,00/ }));
    await screen.findByText('Reembolsado: 20,00 € de 45,94 €. O bilhete ficou retirado e o lugar livre.');
    // O pagamento passou a reembolsado e o cartão desapareceu: a mensagem fica na página.
    await screen.findByText('Reembolsado', { selector: 'span' }, SLOW);
    expect(screen.queryByRole('button', { name: 'Reembolsar em parte…' })).toBeNull();
    expect(screen.getByText('Reembolsado: 20,00 € de 45,94 €. O bilhete ficou retirado e o lugar livre.')).toBeTruthy();
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe(`/admin/payments/${REF}/partial-refund`);
    expect(post.headers['X-Admin-Request']).toBe('1');
    expect(post.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(post.body).toEqual({ amount_cents: 2000, reason: 'personal_or_health', requested_on: '2027-01-05' });
    expect(screen.queryByRole('dialog')).toBeNull();
    // O recarregamento é um efeito, depois de o resultado aparecer: com a máquina carregada, não é logo.
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'GET' && c.path === `/admin/payments/${REF}`).length).toBeGreaterThan(1),
    );
  });

  it('o mesmo pedido já feito diz-se', async () => {
    await open({ [PARTIAL]: () => json(200, { ...done, already_done: true }) });
    const dialog = await fill('20');
    fireEvent.click(within(dialog).getByRole('button', { name: /Reembolsar 20,00/ }));
    await screen.findByText(/Este pedido já estava feito: 20,00 € de 45,94 €/);
  });

  it.each([
    [422, 'invalid_amount', 'O valor tem de ser maior que zero e menor que o total pago.'],
    [422, 'request_too_late', 'Já passou o prazo para pedir um reembolso parcial.'],
    [409, 'refund_in_progress', 'Há um reembolso a meio neste pagamento: retoma-o primeiro.'],
    [409, 'not_partially_refundable', 'Só se devolve parte de um pagamento confirmado com bilhete ativo.'],
    [403, 'own_payment', 'Não podes tratar de um pagamento da tua própria conta. Pede a outra pessoa com acesso.'],
  ])('a falha %i %s mostra o texto e deixa tentar outra vez', async (status, code, message) => {
    await open({ [PARTIAL]: error(status, code, 'texto do servidor') });
    const dialog = await fill('20');
    fireEvent.click(within(dialog).getByRole('button', { name: /Reembolsar 20,00/ }));
    expect(await within(dialog).findByText(message)).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: /Reembolsar 20,00/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('depois de uma falha o pedido seguinte leva outra chave; uma repetição da mesma abertura leva a mesma', async () => {
    let calls = 0;
    const { calls: made } = await open({
      [PARTIAL]: () => (++calls === 1 ? json(502, { detail: { code: 'provider_error', message: 'x' } }) : json(200, done)),
    });
    const dialog = await fill('20');
    fireEvent.click(within(dialog).getByRole('button', { name: /Reembolsar 20,00/ }));
    await within(dialog).findByText(/O fornecedor não conseguiu/);
    fireEvent.click(within(dialog).getByRole('button', { name: /Reembolsar 20,00/ }));
    await screen.findByText(/Reembolsado: 20,00/);
    const keys = made.filter((c) => c.method === 'POST').map((c) => c.headers['Idempotency-Key']);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('se não se sabe se o Stripe devolveu, o diálogo fecha, a página recarrega e o reembolso retoma-se de lá', async () => {
    let stage = 0;
    const row = {
      kind: 'partial',
      amount_cents: 2000,
      reason: 'cannot_attend',
      requested_on: '2027-01-05',
      status: 'started',
      created_at: '2027-01-06T10:00:00Z',
      done_at: null,
      by_name: 'Tânia Tesoureira',
      resume_key: '0a1b2c3d-0000-4000-8000-000000000001',
    };
    const { calls } = await open({
      [PARTIAL]: () => (++stage === 1 ? json(502, { detail: { code: 'refund_outcome_unknown', message: 'x' } }) : json(200, { ...done, resumed: true })),
      [`GET /admin/payments/${REF}`]: () => json(200, payment(stage === 0 ? {} : { refunds: [row] })),
    });
    const dialog = await fill('20');
    fireEvent.click(within(dialog).getByRole('button', { name: /Reembolsar 20,00/ }));
    await screen.findByText(/Não sabemos se o Stripe devolveu o dinheiro/);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Retomar reembolso' }));
    await screen.findByText('Reembolso retomado: 20,00 € de 45,94 €.');
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(2);
    expect(posts[1].headers['Idempotency-Key']).toBe('0a1b2c3d-0000-4000-8000-000000000001');
  });

  it('o diálogo não tem problemas de acessibilidade', async () => {
    await open();
    const dialog = await fill('20');
    expect((await axe(dialog, AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});

describe('Pagamento: histórico de reembolsos', () => {
  const row = (extra: Record<string, unknown> = {}) => ({
    kind: 'partial',
    amount_cents: 2000,
    reason: 'cannot_attend',
    requested_on: '2027-01-05',
    status: 'done',
    created_at: '2027-01-06T10:00:00Z',
    done_at: '2027-01-06T10:00:02Z',
    by_name: 'Tânia Tesoureira',
    resume_key: null,
    ...extra,
  });

  it('sem reembolsos não há cartão', async () => {
    await open();
    await screen.findByRole('heading', { level: 1, name: REF }, SLOW);
    expect(screen.queryByRole('heading', { name: 'Reembolsos' })).toBeNull();
  });

  it('lista o valor, o tipo, quem, o motivo e o dia do pedido', async () => {
    await open({}, { status: 'refunded', ticket_status: 'cancelled', refunds: [row()] });
    const card = (await screen.findByRole('heading', { name: 'Reembolsos' }, SLOW)).closest('section')!;
    expect(within(card).getByText(/20,00/)).toBeTruthy();
    expect(within(card).getByText(/Parcial/)).toBeTruthy();
    expect(within(card).getByText(/Tânia Tesoureira/)).toBeTruthy();
    expect(within(card).getByText(/Não pode vir/)).toBeTruthy();
    expect(within(card).getByText(/pedido a 05\/01\/2027/)).toBeTruthy();
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('um parcial a meio retoma-se com a mesma chave e os mesmos dados', async () => {
    const { calls } = await open(
      { [PARTIAL]: () => json(200, { ...done, resumed: true }) },
      { refunds: [row({ status: 'started', done_at: null, resume_key: '0a1b2c3d-0000-4000-8000-000000000001' })] },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Retomar reembolso' }, SLOW));
    await screen.findByText('Reembolso retomado: 20,00 € de 45,94 €.');
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.headers['Idempotency-Key']).toBe('0a1b2c3d-0000-4000-8000-000000000001');
    expect(post.body).toEqual({ amount_cents: 2000, reason: 'cannot_attend', requested_on: '2027-01-05' });
  });

  it('quem não pode fazer o reembolso parcial vê o que ficou a meio mas não o retoma', async () => {
    await open({}, { refunds: [row({ status: 'started', done_at: null, resume_key: '0a1b2c3d-0000-4000-8000-000000000001' })] }, PERMS);
    await screen.findByText(/O pedido ficou a meio/, undefined, SLOW);
    expect(screen.queryByRole('button', { name: 'Retomar reembolso' })).toBeNull();
  });
});
