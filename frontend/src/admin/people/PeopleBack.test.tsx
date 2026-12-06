// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { json, type Handler } from '../../test/adminApiStub';
import { SLOW, meWith, openAdmin } from '../../test/adminRender';
import { clearView } from './peopleView';

beforeEach(() => clearView());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row = (id: number, name: string) => ({
  id,
  name,
  email: `p${id}@example.com`,
  contact_hidden: false,
  ticket_tier: 'geral',
  ticket_status: 'paid',
  student_status: 'none',
  is_active: true,
  created_at: '2026-11-01T10:00:00Z',
});

const PERSON = (id: number, name: string) => ({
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
  payments: [],
  timeline: [],
});

const PERMS = ['people.search', 'people.contact', 'people.fix_name'];

function open(routes: Record<string, Handler | Response> = {}) {
  return openAdmin('/admin/pessoas', {
    'GET /admin/me': meWith(PERMS, ['mesa']),
    'GET /admin/people?limit=50': () => json(200, { items: [row(1, 'Ana Silva'), row(2, 'Bruno Reis')], next_before_id: 2 }),
    'GET /admin/people?limit=50&before_id=2': () => json(200, { items: [row(3, 'Carla Dias')], next_before_id: null }),
    'GET /admin/people?limit=50&tier=geral': () => json(200, { items: [row(1, 'Ana Silva')], next_before_id: null }),
    'GET /admin/people/1': () => json(200, PERSON(1, 'Ana Silva')),
    'GET /admin/people/3': () => json(200, PERSON(3, 'Carla Dias')),
    ...routes,
  });
}

const listCalls = (calls: { method: string; path: string }[]) => calls.filter((c) => c.path.startsWith('/admin/people?')).length;

describe('Pessoas: «Voltar às pessoas» deixa a lista como estava', () => {
  it('mantém os filtros, as páginas carregadas e não pede a lista outra vez', async () => {
    const { calls } = open();
    await screen.findByRole('link', { name: 'Ana Silva' }, SLOW);
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    await screen.findByRole('link', { name: 'Carla Dias' });
    const before = listCalls(calls);
    fireEvent.click(screen.getByRole('link', { name: 'Carla Dias' }));
    await screen.findByRole('heading', { level: 2, name: 'Conta' });
    fireEvent.click(screen.getByRole('link', { name: '← Voltar às pessoas' }));
    await screen.findByRole('link', { name: 'Carla Dias' });
    expect(screen.getByRole('link', { name: 'Ana Silva' })).toBeTruthy();
    expect(screen.getByText('3 contas carregadas.')).toBeTruthy();
    expect(listCalls(calls)).toBe(before);
  });

  it('mantém o filtro escolhido', async () => {
    open();
    await screen.findByRole('link', { name: 'Ana Silva' }, SLOW);
    fireEvent.change(screen.getByLabelText('Bilhete'), { target: { value: 'geral' } });
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Bruno Reis' })).toBeNull());
    fireEvent.click(screen.getByRole('link', { name: 'Ana Silva' }));
    await screen.findByRole('heading', { level: 2, name: 'Conta' });
    fireEvent.click(screen.getByRole('link', { name: '← Voltar às pessoas' }));
    await screen.findByRole('link', { name: 'Ana Silva' });
    expect((screen.getByLabelText('Bilhete') as HTMLSelectElement).value).toBe('geral');
    expect(screen.queryByRole('link', { name: 'Bruno Reis' })).toBeNull();
  });

  it('um nome corrigido na ficha já aparece corrigido na lista', async () => {
    open({ 'PATCH /admin/people/1': () => json(200, { id: 1, changed: true }) });
    await screen.findByRole('link', { name: 'Ana Silva' }, SLOW);
    fireEvent.click(screen.getByRole('link', { name: 'Ana Silva' }));
    await screen.findByRole('button', { name: 'Corrigir nome' });
    fireEvent.click(screen.getByRole('button', { name: 'Corrigir nome' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(dialog.querySelector('input')!, { target: { value: 'Ana Sousa Silva' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar nome' }));
    await screen.findByText('Nome corrigido. Ficou no registo de ações.');
    fireEvent.click(screen.getByRole('link', { name: '← Voltar às pessoas' }));
    await screen.findByRole('link', { name: 'Ana Sousa Silva' });
  });

  it('a lista guardada só serve para quem a tinha: sem ela, pede-se de novo', async () => {
    const { calls } = open();
    await screen.findByRole('link', { name: 'Ana Silva' }, SLOW);
    expect(listCalls(calls)).toBe(1);
  });
});
