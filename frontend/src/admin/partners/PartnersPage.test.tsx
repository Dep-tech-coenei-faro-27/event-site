// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { countCalls, json, type Handler } from '../../test/adminApiStub';
import { SLOW, meWith, openAdmin } from '../../test/adminRender';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };

interface Row {
  id: number;
  name: string;
  tier: string;
  image_url: string;
  width: number;
  height: number;
  updated_at: string;
}

const row = (id: number, name: string, tier = 'gold'): Row => ({
  id,
  name,
  tier,
  image_url: `/api/content/media/${id}.webp`,
  width: 300,
  height: 100,
  updated_at: '2026-12-25T05:00:00Z',
});

const webp = (size = 100) => new File([new Uint8Array(size)], 'logo.webp', { type: 'image/webp' });

const page = (items: Row[], routes: Record<string, Handler> = {}) =>
  openAdmin('/admin/parceiros', {
    'GET /admin/me': meWith(['content.partners']),
    'GET /admin/content/partners': () => json(200, { items, max_bytes: 512000, max_side: 2000 }),
    ...routes,
  });

const find = (name: string) => screen.findByRole('button', { name }, SLOW);

describe('PartnersPage', () => {
  it('mostra as empresas por nível, com os botões de subir e descer nos limites', async () => {
    page([row(1, 'Quantix', 'diamond'), row(2, 'Bitora'), row(3, 'Lumen')]);

    await find('Alterar: Quantix');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Diamond (1)', 'Gold (2)']);
    expect(screen.getByRole('button', { name: 'Subir: Bitora' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Descer: Lumen' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Descer: Bitora' }).hasAttribute('disabled')).toBe(false);
    expect((await axe(document.body, AXE)).violations).toEqual([]);
  });

  it('envia o nome, o nível e o logótipo de uma empresa nova', async () => {
    const view = page([], { 'POST /admin/content/partners': () => json(201, row(9, 'Nimbus')) });

    fireEvent.click(await find('Adicionar empresa'));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: '  Nimbus ' } });
    fireEvent.click(within(dialog).getByRole('combobox', { name: 'Nível' }));
    fireEvent.click(within(dialog).getByRole('option', { name: 'Diamond' }));
    const logo = webp();
    fireEvent.change(within(dialog).getByLabelText('Logótipo'), { target: { files: [logo] } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), SLOW);
    const sent = view.calls.find((call) => call.method === 'POST' && call.path === '/admin/content/partners');
    const body = sent!.body as FormData;
    expect([body.get('name'), body.get('tier'), (body.get('logo') as File).name]).toEqual(['Nimbus', 'diamond', 'logo.webp']);
    expect(screen.getByText('Guardado. Já aparece no site.')).toBeTruthy();
  });

  it('escolhe o nível com o teclado, e o Escape fecha só a lista', async () => {
    page([]);

    fireEvent.click(await find('Adicionar empresa'));
    const dialog = screen.getByRole('dialog');
    const level = within(dialog).getByRole('combobox', { name: 'Nível' });
    fireEvent.keyDown(level, { key: 'ArrowDown' });
    fireEvent.keyDown(level, { key: 'Home' });
    fireEvent.keyDown(level, { key: 'Enter' });
    expect(level.textContent).toBe('Diamond');

    fireEvent.keyDown(level, { key: 'ArrowDown' });
    expect((await axe(document.body, AXE)).violations).toEqual([]);
    fireEvent.keyDown(level, { key: 'Escape' });
    expect(level.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('dialog')).not.toBeNull();
  });

  it('não envia um logótipo que não é WebP ou que pesa demais', async () => {
    const view = page([]);

    fireEvent.click(await find('Adicionar empresa'));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: 'Nimbus' } });
    const field = within(dialog).getByLabelText('Logótipo');
    const save = within(dialog).getByRole('button', { name: 'Guardar' });

    fireEvent.change(field, { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } });
    fireEvent.click(save);
    expect(within(dialog).getByRole('alert').textContent).toBe('O logótipo tem de ser WebP.');

    fireEvent.change(field, { target: { files: [webp(512001)] } });
    fireEvent.click(save);
    expect(within(dialog).getByRole('alert').textContent).toBe('O logótipo não pode passar 500 KB.');
    expect(countCalls(view.calls, 'POST /admin/content/partners')).toBe(0);
  });

  it('altera sem trocar o logótipo e não o envia', async () => {
    const view = page([row(2, 'Bitora')], { 'PUT /admin/content/partners/2': () => json(200, row(2, 'Bitora SA')) });

    fireEvent.click(await find('Alterar: Bitora'));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: 'Bitora SA' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), SLOW);
    const body = view.calls.find((call) => call.method === 'PUT')!.body as FormData;
    expect([body.get('name'), body.get('tier'), body.has('logo')]).toEqual(['Bitora SA', 'gold', false]);
  });

  it('ao subir manda a ordem nova do nível', async () => {
    const view = page([row(1, 'Quantix', 'diamond'), row(2, 'Bitora'), row(3, 'Lumen')], {
      'PUT /admin/content/partners/order': () => new Response(null, { status: 204 }),
    });

    fireEvent.click(await find('Subir: Lumen'));

    await waitFor(() => expect(screen.getByText('Ordem guardada.')).toBeTruthy(), SLOW);
    expect(view.calls.find((call) => call.method === 'PUT')!.body).toEqual({ tier: 'gold', ids: [3, 2] });
    expect(countCalls(view.calls, 'GET /admin/content/partners')).toBe(2);
  });

  it('quando a lista mudou entretanto, diz e volta a lê-la', async () => {
    const view = page([row(2, 'Bitora'), row(3, 'Lumen')], {
      'PUT /admin/content/partners/order': () => json(409, { detail: { code: 'order_outdated' } }),
    });

    fireEvent.click(await find('Descer: Bitora'));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/A lista mudou entretanto/), SLOW);
    expect(countCalls(view.calls, 'GET /admin/content/partners')).toBe(2);
  });

  it('pede confirmação para remover', async () => {
    const view = page([row(2, 'Bitora')], {
      'DELETE /admin/content/partners/2': () => new Response(null, { status: 204 }),
    });

    fireEvent.click(await find('Remover: Bitora'));
    expect(countCalls(view.calls, 'DELETE /admin/content/partners/2')).toBe(0);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remover' }));

    await waitFor(() => expect(screen.getByText('Empresa removida.')).toBeTruthy(), SLOW);
    expect(countCalls(view.calls, 'DELETE /admin/content/partners/2')).toBe(1);
  });

  it('sem a permissão não há página nem pedidos', async () => {
    const view = openAdmin('/admin/parceiros', { 'GET /admin/me': meWith(['content.site']) });

    await waitFor(() => expect(countCalls(view.calls, 'GET /admin/me')).toBeGreaterThan(0), SLOW);
    expect(screen.queryByRole('button', { name: 'Adicionar empresa' })).toBeNull();
    expect(countCalls(view.calls, 'GET /admin/content/partners')).toBe(0);
  });
});
