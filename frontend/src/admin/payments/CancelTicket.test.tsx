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

const REF = 'ENEI-0000103';
const PERMS = ['payments.read', 'people.contact', 'people.search'];
const CANCELLER = [...PERMS, 'tickets.cancel'];
const CANCEL = `POST /admin/payments/${REF}/cancel-ticket`;
const done = { reference: REF, status: 'refunded', already_cancelled: false };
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
  ...extra,
});

const open = (routes: Record<string, Handler | Response> = {}, extra: Record<string, unknown> = {}, permissions = CANCELLER) =>
  openAdmin(`/admin/pagamentos/${REF}`, {
    'GET /admin/me': meWith(permissions, ['tesoureiro']),
    [`GET /admin/payments/${REF}`]: () => json(200, payment(extra)),
    ...routes,
  });

const choose = async (reason: string) => {
  fireEvent.click(await screen.findByRole('button', { name: 'Retirar o bilhete…' }, SLOW));
  const dialog = await screen.findByRole('dialog', { name: 'Retirar o bilhete' });
  fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: reason } });
  return dialog;
};

describe('Pagamento: retirar o bilhete', () => {
  it('sem tickets.cancel não há cartão nem botão', async () => {
    await open({}, {}, PERMS);
    await screen.findByRole('heading', { level: 1, name: REF }, SLOW);
    expect(screen.queryByRole('heading', { name: 'Retirar o bilhete' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Retirar o bilhete/ })).toBeNull();
  });

  it.each([
    ['a reembolsar', { status: 'refund_due', ticket_status: null }],
    ['por pagar', { status: 'pending', ticket_status: 'pending' }],
    ['já com o bilhete cancelado', { status: 'refunded', ticket_status: 'cancelled' }],
  ])('um pagamento %s não tem bilhete para retirar', async (_name, extra) => {
    await open({}, extra);
    await screen.findByRole('heading', { level: 1, name: REF }, SLOW);
    expect(screen.queryByRole('button', { name: /Retirar o bilhete/ })).toBeNull();
  });

  it('avisa que o dinheiro não volta e só deixa confirmar com motivo', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Retirar o bilhete…' }, SLOW));
    const dialog = await screen.findByRole('dialog', { name: 'Retirar o bilhete' });
    expect(within(dialog).getByText(/Ana Silva/)).toBeTruthy();
    expect(within(dialog).getByText(/O dinheiro não volta/, { selector: 'strong' })).toBeTruthy();
    const confirm = within(dialog).getByRole('button', { name: 'Retirar o bilhete' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: 'dispute_lost' } });
    expect(confirm.disabled).toBe(false);
  });

  it('o menu só tem os motivos da lista fechada', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Retirar o bilhete…' }, SLOW));
    const dialog = await screen.findByRole('dialog');
    const options = within(dialog).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Escolhe o motivo', 'Reembolso parcial feito no Stripe', 'Disputa perdida', 'O Stripe não tem o pagamento', 'Outro motivo']);
  });

  it('retira com o motivo escolhido, diz o resultado e recarrega o pagamento', async () => {
    const { calls } = await open({ [CANCEL]: () => json(200, done) });
    const dialog = await choose('partial_refund_by_hand');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retirar o bilhete' }));
    await screen.findByText('Bilhete retirado. O lugar ficou livre.');
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe(`/admin/payments/${REF}/cancel-ticket`);
    expect(post.headers['X-Admin-Request']).toBe('1');
    expect(post.body).toEqual({ reason: 'partial_refund_by_hand' });
    expect(screen.queryByRole('dialog')).toBeNull();
    // O recarregamento é um efeito, depois de o resultado aparecer: com a máquina carregada, não é logo.
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'GET' && c.path === `/admin/payments/${REF}`).length).toBeGreaterThan(1),
    );
  });

  it('já retirado: diz que já estava', async () => {
    await open({ [CANCEL]: () => json(200, { ...done, already_cancelled: true }) });
    const dialog = await choose('dispute_lost');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retirar o bilhete' }));
    await screen.findByText('Este bilhete já estava retirado.');
  });

  it('«Outro motivo» abre uma caixa obrigatória e o texto vai no pedido', async () => {
    const { calls } = await open({ [CANCEL]: () => json(200, done) });
    const dialog = await choose('other');
    const confirm = within(dialog).getByRole('button', { name: 'Retirar o bilhete' }) as HTMLButtonElement;
    const box = within(dialog).getByLabelText('Qual é o motivo?');
    expect(confirm.disabled).toBe(true);
    fireEvent.change(box, { target: { value: '   ' } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(box, { target: { value: ' Pedido da direção ' } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await screen.findByText('Bilhete retirado. O lugar ficou livre.');
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ reason: 'other', note: 'Pedido da direção' });
  });

  it('o que se escreveu não segue com um motivo da lista', async () => {
    const { calls } = await open({ [CANCEL]: () => json(200, done) });
    const dialog = await choose('other');
    fireEvent.change(within(dialog).getByLabelText('Qual é o motivo?'), { target: { value: 'Pedido da direção' } });
    fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: 'dispute_lost' } });
    expect(within(dialog).queryByLabelText('Qual é o motivo?')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retirar o bilhete' }));
    await screen.findByText('Bilhete retirado. O lugar ficou livre.');
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ reason: 'dispute_lost' });
  });

  it.each([
    [403, 'own_payment', 'Não podes tratar de um pagamento da tua própria conta. Pede a outra pessoa com acesso.'],
    [409, 'no_ticket_to_cancel', 'Este pagamento não tem nenhum bilhete para retirar.'],
  ])('o erro %s fica no diálogo, em português, e dá para tentar outra vez', async (status, code, message) => {
    await open({ [CANCEL]: error(status, code, 'x') });
    const dialog = await choose('dispute_lost');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retirar o bilhete' }));
    await within(dialog).findByText(message);
    expect((within(dialog).getByRole('button', { name: 'Retirar o bilhete' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/^Bilhete retirado/)).toBeNull();
  });

  it('um 429 diz quando tentar outra vez', async () => {
    await open({
      [CANCEL]: () => new Response(JSON.stringify({ detail: { code: 'rate_limited', message: 'x' } }), { status: 429, headers: { 'Retry-After': '30' } }),
    });
    const dialog = await choose('dispute_lost');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retirar o bilhete' }));
    await within(dialog).findByText(/dentro de 30 segundos/);
  });

  it('uma resposta que não é a esperada manda atualizar a página', async () => {
    await open({ [CANCEL]: () => json(200, { ok: true }) });
    const dialog = await choose('dispute_lost');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retirar o bilhete' }));
    await within(dialog).findByText(/Atualiza a página para ver o estado do bilhete/);
  });

  it('Cancelar fecha o diálogo sem pedir nada ao servidor', async () => {
    const { calls } = await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Retirar o bilhete…' }, SLOW));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('o diálogo passa a axe', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Retirar o bilhete…' }, SLOW));
    const dialog = await screen.findByRole('dialog');
    expect((await axe(dialog, AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});
