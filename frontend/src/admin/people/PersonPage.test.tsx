// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { json, type Handler } from '../../test/adminApiStub';
import { SLOW, meWith, openAdmin } from '../../test/adminRender';
import { nameProblem } from './peopleText';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };

const PERSON = {
  id: 9,
  contact_hidden: false,
  account: {
    name: 'Ana Silva',
    email: 'ana@example.com',
    phone: '+351912345678',
    email_verified: true,
    email_verified_at: '2026-11-01T10:00:00Z',
    is_active: true,
    created_at: '2026-11-01T09:00:00Z',
    terms_version: '1.1',
    terms_accepted_at: '2026-11-01T09:00:00Z',
  },
  tickets: [
    { id: 4, tier: 'completo', status: 'paid', paid_at: '2026-11-02T10:00:00Z', checked_in_at: null, shirt_size: 'M', created_at: '2026-11-02T10:00:00Z' },
  ],
  student: {
    status: 'verified',
    verified_at: '2026-11-03T10:00:00Z',
    proof: { status: 'verified', submitted_at: '2026-11-02T09:00:00Z', decided_at: '2026-11-03T10:00:00Z' },
  },
  payments: [
    {
      reference: 'ENEI-0000000009',
      tier_name: 'Experiência completa',
      amount_cents: 7550,
      quantity: 1,
      status: 'confirmed',
      discount_code: 'AMIGO',
      created_at: '2026-11-02T09:30:00Z',
      confirmed_at: '2026-11-02T10:00:00Z',
    },
  ],
  timeline: [
    { at: '2026-11-02T10:00:00Z', kind: 'ticket_paid' },
    { at: '2026-11-01T09:00:00Z', kind: 'account_created' },
  ],
};

const BILLING = { items: [{ reference: 'ENEI-0000000009', nif: '123456789', street: 'Rua do Teste 1', postal_code: '8000-100', city: 'Faro' }] };

const ficha = (extra: Record<string, unknown> = {}): Record<string, Handler> => ({
  'GET /admin/people/9': () => json(200, { ...PERSON, ...extra }),
});

async function openPerson(permissions: string[], routes: Record<string, Handler | Response> = {}, path = '/admin/pessoas/9') {
  const view = openAdmin(path, { 'GET /admin/me': meWith(permissions, ['mesa']), ...ficha(), ...routes });
  await screen.findByRole('heading', { level: 2, name: 'Conta' }, SLOW);
  return view;
}

const READ = ['people.search', 'people.contact'];

describe('Pessoas: a ficha', () => {
  it('mostra conta, bilhete, estudante, pagamentos e cronologia em palavras', async () => {
    await openPerson(READ);
    expect(screen.getByRole('heading', { level: 1, name: 'Ana Silva' })).toBeTruthy();
    expect(screen.getAllByText('ana@example.com').length).toBeGreaterThan(0);
    expect(screen.getByText('+351912345678')).toBeTruthy();
    expect(screen.getAllByText('Experiência completa').length).toBeGreaterThan(0);
    expect(screen.getByText('M')).toBeTruthy();
    expect(screen.getByText('Verificado')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ENEI-0000000009' }).getAttribute('href')).toBe('/admin/pagamentos/ENEI-0000000009');
    expect(screen.getByText(/75,50/)).toBeTruthy();
    expect(screen.getByText('AMIGO')).toBeTruthy();
    const timeline = within(screen.getByRole('heading', { name: 'Cronologia' }).closest('section')!);
    expect(timeline.getByText('Bilhete pago')).toBeTruthy();
    expect(timeline.getByText('Criou a conta')).toBeTruthy();
  });

  it('a cronologia mostra quando o bilhete foi cancelado', async () => {
    await openPerson(READ, ficha({ timeline: [{ at: '2026-12-05T16:30:00Z', kind: 'ticket_cancelled' }, ...PERSON.timeline] }));
    const timeline = within(screen.getByRole('heading', { name: 'Cronologia' }).closest('section')!);
    const line = timeline.getByText('Bilhete cancelado').closest('li')!;
    expect(line.textContent).toContain('05/12/2026');
    expect(timeline.queryByText('ticket_cancelled')).toBeNull();
  });

  it('o bilhete com refeições mostra a alimentação, ou que nada foi indicado', async () => {
    const dietary = { vegetarian: false, vegan: true, gluten_free: false, lactose_free: true, other: 'Nozes' };
    await openPerson(READ, ficha({ tickets: [{ ...PERSON.tickets[0], dietary }] }));
    expect(screen.getByText('Vegano · Sem lactose · Nozes')).toBeTruthy();
    cleanup();

    const nothing = { vegetarian: false, vegan: false, gluten_free: false, lactose_free: false, other: null };
    await openPerson(READ, ficha({ tickets: [{ ...PERSON.tickets[0], dietary: nothing }] }));
    expect(screen.getByText('Nada indicado')).toBeTruthy();
  });

  it('sem dados de alimentação não há essa linha', async () => {
    await openPerson(READ);
    expect(screen.queryByText('Alimentação')).toBeNull();
  });

  it('sem acesso a pagamentos, a ficha diz que estão ocultos e não afirma que não há nada', async () => {
    await openPerson(READ, ficha({ payments: [], payments_hidden: true }));
    expect(screen.getByText(/Os pagamentos só os vê quem tem acesso ao dinheiro/)).toBeTruthy();
    expect(screen.queryByText('Nenhum pagamento.')).toBeNull();
    expect(screen.queryByText('ENEI-0000000009')).toBeNull();
  });

  it('nunca mostra NIF nem morada, e sem billing.read nem há o botão', async () => {
    await openPerson(READ);
    expect(screen.queryByText('123456789')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ver dados de faturação' })).toBeNull();
  });

  it('sem people.fix_name não há «Corrigir nome»', async () => {
    await openPerson(READ);
    expect(screen.queryByRole('button', { name: 'Corrigir nome' })).toBeNull();
  });

  it('contactos ocultos: o nome é o número da conta e não há como corrigir', async () => {
    await openPerson(['people.search', 'people.fix_name'], {
      'GET /admin/people/9': () =>
        json(200, { ...PERSON, contact_hidden: true, account: { ...PERSON.account, name: null, email: null, phone: null } }),
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Conta n.º 9' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Corrigir nome' })).toBeNull();
    expect(screen.getAllByText('Oculto')).toHaveLength(3);
  });

  it('uma conta desativada avisa', async () => {
    await openPerson(READ, ficha({ account: { ...PERSON.account, is_active: false } }));
    expect(screen.getByText(/Conta desativada\./)).toBeTruthy();
  });

  it('sem bilhete nem pagamentos diz-o', async () => {
    await openPerson(READ, ficha({ tickets: [], payments: [], timeline: [] }));
    expect(screen.getByText('Esta pessoa ainda não tem bilhete.')).toBeTruthy();
    expect(screen.getByText('Nenhum pagamento.')).toBeTruthy();
    expect(screen.getByText('Ainda não há nada a mostrar.')).toBeTruthy();
  });

  it('uma pessoa que não existe diz que não existe', async () => {
    openAdmin('/admin/pessoas/99', {
      'GET /admin/me': meWith(READ, ['mesa']),
      'GET /admin/people/99': () => json(404, { detail: { code: 'not_found', message: 'x' } }),
    });
    await screen.findByRole('heading', { level: 1, name: 'Pessoa não encontrada' }, SLOW);
    expect(screen.getByRole('link', { name: '← Voltar às pessoas' })).toBeTruthy();
  });

  it('um número que não é um id nem chega a pedir nada', async () => {
    const { calls } = openAdmin('/admin/pessoas/abc', { 'GET /admin/me': meWith(READ, ['mesa']) });
    await screen.findByRole('heading', { level: 1, name: 'Pessoa não encontrada' }, SLOW);
    expect(calls.some((c) => c.path.startsWith('/admin/people/'))).toBe(false);
  });

  it('um erro do servidor oferece «Tentar novamente»', async () => {
    let fail = true;
    openAdmin('/admin/pessoas/9', {
      'GET /admin/me': meWith(READ, ['mesa']),
      'GET /admin/people/9': () => (fail ? json(500, { detail: 'x' }) : json(200, PERSON)),
    });
    await screen.findByRole('heading', { name: 'Não foi possível carregar a ficha.' }, SLOW);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    await screen.findByRole('heading', { level: 1, name: 'Ana Silva' });
  });

  it('passa a axe', async () => {
    const { container } = await openPerson([...READ, 'billing.read', 'people.fix_name']);
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});

describe('Pessoas: bilhete ativo e cancelados', () => {
  const [paid] = PERSON.tickets;
  const old = { ...paid, id: 2, tier: 'acesso', status: 'cancelled', paid_at: null, shirt_size: 'XL' };
  const bilhete = () => screen.getByRole('heading', { name: 'Bilhete' }).closest('section') as HTMLElement;

  it('mostra os dados do ativo; o cancelado fica recolhido, sem dados que confundam', async () => {
    await openPerson(READ, ficha({ tickets: [paid, old] }));
    const section = within(bilhete());
    expect(section.getAllByText('Modalidade')).toHaveLength(1);
    expect(section.getByText('M')).toBeTruthy();
    expect(section.queryByText('XL')).toBeNull();
    const summary = section.getByText('Cancelados (1)');
    expect((summary.closest('details') as HTMLDetailsElement).open).toBe(false);
    expect(section.getByRole('listitem').textContent).toContain('não chegou a ser pago');
  });

  it('só com cancelados, diz que não há bilhete ativo', async () => {
    await openPerson(READ, ficha({ tickets: [old] }));
    expect(within(bilhete()).getByText('Sem bilhete ativo.')).toBeTruthy();
    expect(within(bilhete()).getByText('Cancelados (1)')).toBeTruthy();
  });

  it('sem cancelados, não há nada para abrir', async () => {
    await openPerson(READ);
    expect(bilhete().querySelector('details')).toBeNull();
  });
});

describe('Pessoas: pagamentos que já não valem', () => {
  const [confirmed] = PERSON.payments;
  const expired = { ...confirmed, reference: 'ENEI-0000000007', status: 'expired', confirmed_at: null };
  const refunded = { ...confirmed, reference: 'ENEI-0000000008', status: 'refunded' };
  const pagamentos = () => screen.getByRole('heading', { name: 'Pagamentos' }).closest('section') as HTMLElement;

  it('ficam recolhidos, com a ligação para o pagamento', async () => {
    await openPerson(READ, ficha({ payments: [confirmed, refunded, expired] }));
    const section = pagamentos();
    const old = section.querySelector('details') as HTMLDetailsElement;
    expect(old.open).toBe(false);
    expect(within(old).getByText('Anteriores (2)')).toBeTruthy();
    expect(within(old).getByRole('link', { name: refunded.reference })).toBeTruthy();
    expect(within(old).getByRole('link', { name: expired.reference })).toBeTruthy();
    expect(old.querySelector(`a[href$="${confirmed.reference}"]`)).toBeNull();
    expect(within(section).getAllByText('Referência')).toHaveLength(1);
  });

  it('um pagamento por pagar ou a reembolsar continua à vista', async () => {
    const waiting = { ...expired, status: 'pending' };
    const due = { ...refunded, status: 'refund_due' };
    await openPerson(READ, ficha({ payments: [waiting, due] }));
    expect(within(pagamentos()).getAllByText('Referência')).toHaveLength(2);
    expect(pagamentos().querySelector('details')).toBeNull();
  });

  it('na faturação, o NIF de um pagamento que já não vale fica recolhido', async () => {
    const both = { items: [BILLING.items[0], { ...BILLING.items[0], reference: refunded.reference, nif: '999999990' }] };
    await openPerson([...READ, 'billing.read'], {
      ...ficha({ payments: [confirmed, refunded] }),
      'GET /admin/people/9/billing': () => json(200, both),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ver dados de faturação' }));
    const old = (await screen.findByText('999999990')).closest('details') as HTMLDetailsElement;
    expect(old.open).toBe(false);
    expect(screen.getByText('123456789').closest('details')).toBeNull();
  });
});

describe('Pessoas: dados de faturação', () => {
  it('com os emails e a faturação à vista, não há secções com a mesma chave', async () => {
    const errors = vi.spyOn(console, 'error');
    await openPerson([...READ, 'billing.read', 'people.resend_email']);
    expect(errors.mock.calls.filter((args) => String(args[0]).includes('same key'))).toEqual([]);
    errors.mockRestore();
  });

  it('só se pedem ao clicar, avisam que ficam no registo, e podem esconder-se', async () => {
    const { calls } = await openPerson([...READ, 'billing.read'], { 'GET /admin/people/9/billing': () => json(200, BILLING) });
    expect(screen.getByText(/fica no registo de ações/)).toBeTruthy();
    expect(calls.some((c) => c.path === '/admin/people/9/billing')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Ver dados de faturação' }));
    await screen.findByText('123456789');
    expect(screen.getByText('Rua do Teste 1, 8000-100 Faro')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Esconder' }));
    expect(screen.queryByText('123456789')).toBeNull();
  });

  it('uma falha diz que não se abriu', async () => {
    await openPerson([...READ, 'billing.read'], { 'GET /admin/people/9/billing': () => json(500, { detail: 'x' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Ver dados de faturação' }));
    await screen.findByText(/Não foi possível abrir os dados de faturação/);
    expect(screen.getByRole('button', { name: 'Ver dados de faturação' })).toBeTruthy();
  });
});

describe('Pessoas: corrigir o nome', () => {
  const FIX = [...READ, 'people.fix_name'];
  const open = async (routes: Record<string, Handler | Response> = {}) => {
    const view = await openPerson(FIX, routes);
    fireEvent.click(screen.getByRole('button', { name: 'Corrigir nome' }));
    const dialog = await screen.findByRole('dialog', { name: 'Corrigir o nome' });
    return { ...view, dialog };
  };

  it('o diálogo começa com o nome atual e só deixa guardar um nome diferente', async () => {
    const { dialog } = await open();
    const input = within(dialog).getByLabelText('Nome') as HTMLInputElement;
    expect(input.value).toBe('Ana Silva');
    expect((within(dialog).getByRole('button', { name: 'Guardar nome' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog).getByText(/A pessoa não recebe email/)).toBeTruthy();
  });

  it('guarda só o nome (PATCH com `name` e mais nada) e atualiza a ficha', async () => {
    let name = 'Ana Silva';
    const { calls } = await open({
      'GET /admin/people/9': () => json(200, { ...PERSON, account: { ...PERSON.account, name } }),
      'PATCH /admin/people/9': (init) => {
        name = (JSON.parse(String(init?.body)) as { name: string }).name;
        return json(200, { id: 9, changed: true });
      },
    });
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: '  Ana Sousa Silva ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar nome' }));
    await screen.findByText('Nome corrigido. Ficou no registo de ações.');
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.body).toEqual({ name: 'Ana Sousa Silva' });
    expect(patch.headers['X-Admin-Request']).toBe('1');
    expect(screen.queryByRole('dialog')).toBeNull();
    await screen.findByRole('heading', { level: 1, name: 'Ana Sousa Silva' });
  });

  it('um nome inválido não chega ao servidor', async () => {
    const { calls, dialog } = await open();
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: '12345' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar nome' }));
    expect(within(dialog).getByRole('alert').textContent).toBe('O nome tem de ter pelo menos uma letra.');
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  it('se o servidor recusa o nome, fica no diálogo com a frase certa', async () => {
    const { dialog } = await open({ 'PATCH /admin/people/9': () => json(422, { detail: [{ type: 'name_invalid' }] }) });
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: 'Ana B' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar nome' }));
    await within(dialog).findByText(/Esse nome não é válido/);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('Esc e «Cancelar» fecham sem pedir nada', async () => {
    const { calls, dialog } = await open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  });
});

describe('Pessoas: reenviar emails', () => {
  const RESEND = [...READ, 'people.resend_email'];
  const unverified = { account: { ...PERSON.account, email_verified: false }, tickets: [] };
  const tooSoon = () =>
    new Response(JSON.stringify({ detail: { code: 'resend_too_soon', message: 'x' } }), {
      status: 429,
      headers: { 'Content-Type': 'application/json', 'Retry-After': '420' },
    });

  it('sem people.resend_email não há o cartão', async () => {
    await openPerson(READ);
    expect(screen.queryByRole('heading', { name: 'Emails' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Reenviar/ })).toBeNull();
  });

  it('conta verificada com bilhete pago: só o email do bilhete', async () => {
    await openPerson(RESEND);
    expect(screen.getByRole('button', { name: 'Reenviar email do bilhete' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reenviar email de verificação' })).toBeNull();
  });

  it('conta por verificar sem bilhete pago: só o email de verificação', async () => {
    await openPerson(RESEND, ficha(unverified));
    expect(screen.getByRole('button', { name: 'Reenviar email de verificação' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reenviar email do bilhete' })).toBeNull();
  });

  it('conta desativada não recebe verificação, e sem nada para reenviar não há cartão', async () => {
    await openPerson(RESEND, ficha({ ...unverified, account: { ...unverified.account, is_active: false } }));
    expect(screen.queryByRole('heading', { name: 'Emails' })).toBeNull();
  });

  it('confirma com o email à vista, faz POST sem corpo e diz que ficou na fila', async () => {
    const { calls } = await openPerson(RESEND, { 'POST /admin/people/9/resend-ticket-email': () => json(200, { queued: true }) });
    fireEvent.click(screen.getByRole('button', { name: 'Reenviar email do bilhete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reenviar o email do bilhete' });
    expect(within(dialog).getByText('ana@example.com')).toBeTruthy();
    expect(within(dialog).getByText(/Fica no registo de ações/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar' }));
    await screen.findByText('Email do bilhete na fila.');
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe('/admin/people/9/resend-ticket-email');
    expect(post.headers['X-Admin-Request']).toBe('1');
    expect(post.body).toBeUndefined();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('o email de verificação vai para a sua rota', async () => {
    const { calls } = await openPerson(RESEND, {
      ...ficha(unverified),
      'POST /admin/people/9/resend-verification': () => json(200, { queued: true }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reenviar email de verificação' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Enviar' }));
    await screen.findByText('Email de verificação na fila.');
    expect(calls.some((c) => c.method === 'POST' && c.path === '/admin/people/9/resend-verification')).toBe(true);
  });

  it('com contactos ocultos o diálogo não mostra o email', async () => {
    await openPerson(['people.search', 'people.resend_email'], {
      'GET /admin/people/9': () =>
        json(200, { ...PERSON, contact_hidden: true, account: { ...PERSON.account, name: null, email: null, phone: null } }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reenviar email do bilhete' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/para o email da conta/)).toBeTruthy();
  });

  it('enviado há pouco (por quem for): o botão está indisponível e diz quando volta', async () => {
    const after = new Date(Date.now() + 7 * 60000 - 5000).toISOString();
    const { calls } = await openPerson(RESEND, ficha({ resend_ticket_after: after }));
    const button = screen.getByRole('button', { name: 'Reenviar email do bilhete' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText('Enviado há pouco. Volta a estar disponível dentro de 7 minutos.')).toBeTruthy();
    expect(button.getAttribute('aria-describedby')).toBe('ticket-wait');
    fireEvent.click(button);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('a espera de um tipo não prende o outro', async () => {
    const after = new Date(Date.now() + 5 * 60000).toISOString();
    await openPerson(RESEND, ficha({ ...unverified, tickets: PERSON.tickets, resend_ticket_after: after }));
    expect((screen.getByRole('button', { name: 'Reenviar email do bilhete' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Reenviar email de verificação' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('com a espera acabada o botão volta sozinho', async () => {
    const after = new Date(Date.now() + 800).toISOString();
    await openPerson(RESEND, ficha({ resend_ticket_after: after }));
    const button = screen.getByRole('button', { name: 'Reenviar email do bilhete' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await waitFor(() => expect(button.disabled).toBe(false), { timeout: 4000 });
    expect(screen.queryByText(/Enviado há pouco/)).toBeNull();
  });

  it('depois de enviar, recarrega a ficha e o botão fica indisponível', async () => {
    let sentAt: string | null = null;
    await openPerson(RESEND, {
      'GET /admin/people/9': () => json(200, { ...PERSON, resend_ticket_after: sentAt }),
      'POST /admin/people/9/resend-ticket-email': () => {
        sentAt = new Date(Date.now() + 10 * 60000).toISOString();
        return json(200, { queued: true });
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reenviar email do bilhete' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Enviar' }));
    await screen.findByText('Email do bilhete na fila.');
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Reenviar email do bilhete' }) as HTMLButtonElement).disabled).toBe(true),
    );
    expect(screen.getByText(/dentro de 10 minutos/)).toBeTruthy();
  });

  it('se outra pessoa enviou entretanto (429), o limite de espera diz quanto falta e deixa o diálogo aberto', async () => {
    const { calls } = await openPerson(RESEND, { 'POST /admin/people/9/resend-ticket-email': tooSoon });
    fireEvent.click(screen.getByRole('button', { name: 'Reenviar email do bilhete' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar' }));
    await within(dialog).findByText('Este email já foi enviado há pouco. Tenta novamente dentro de 7 minutos.');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('se a ficha já não é a que se vê (409), diz-o e recarrega-a', async () => {
    let loads = 0;
    await openPerson(RESEND, {
      'GET /admin/people/9': () => {
        loads += 1;
        return json(200, PERSON);
      },
      'POST /admin/people/9/resend-ticket-email': () => json(409, { detail: { code: 'no_paid_ticket', message: 'x' } }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reenviar email do bilhete' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar' }));
    await within(dialog).findByText('Esta pessoa não tem um bilhete pago.');
    await waitFor(() => expect(loads).toBe(2));
  });

  it('sem falhas de acessibilidade, com o diálogo aberto', async () => {
    await openPerson(RESEND);
    fireEvent.click(screen.getByRole('button', { name: 'Reenviar email do bilhete' }));
    await screen.findByRole('dialog');
    const results = await axe(document.body, AXE);
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});

describe('Pessoas: as regras do nome', () => {
  it('as mesmas que o servidor', () => {
    expect(nameProblem('')).toBe('Escreve o nome.');
    expect(nameProblem('   ')).toBe('Escreve o nome.');
    expect(nameProblem('Ana <b>')).toMatch(/sinais/);
    expect(nameProblem('123')).toMatch(/letra/);
    expect(nameProblem('a'.repeat(256))).toMatch(/255/);
    expect(nameProblem('Åsa Cruz')).toBeNull();
  });
});
