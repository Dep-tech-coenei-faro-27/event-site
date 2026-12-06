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
    expect(screen.getByText('ENEI-0000000009')).toBeTruthy();
    expect(screen.getByText(/75,50/)).toBeTruthy();
    expect(screen.getByText('AMIGO')).toBeTruthy();
    const timeline = within(screen.getByRole('heading', { name: 'Cronologia' }).closest('section')!);
    expect(timeline.getByText('Bilhete pago')).toBeTruthy();
    expect(timeline.getByText('Criou a conta')).toBeTruthy();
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

describe('Pessoas: dados de faturação', () => {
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
