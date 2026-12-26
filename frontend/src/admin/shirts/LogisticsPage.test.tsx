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
const URL = '/admin/settings/shirt_size_change_until';
const FALLBACK = '2027-03-31T23:00:00Z';

const setting = (extra: Record<string, unknown> = {}) => ({
  key: 'shirt_size_change_until',
  kind: 'datetime',
  value: FALLBACK,
  source: 'environment',
  fallback: FALLBACK,
  minimum: '2026-01-01T00:00:00Z',
  maximum: '2027-04-04T22:59:59Z',
  can_write: true,
  updated_at: null,
  ...extra,
});

const SHIRTS = {
  sizes: [
    { size: 'XS', count: 0 },
    { size: 'S', count: 2 },
    { size: 'M', count: 4 },
  ],
  missing: [
    { user_id: 3, name: 'Ana Luz', tier: 'Apenas acesso' },
    { user_id: 5, name: 'Rui Paz', tier: 'Experiência completa' },
  ],
};

const open = (routes: Record<string, Handler> = {}, permissions = ['shirts.read']) =>
  openAdmin('/admin/logistica', {
    'GET /admin/me': meWith(permissions),
    'GET /admin/shirts': () => json(200, SHIRTS),
    [`GET ${URL}`]: () => json(200, setting()),
    ...routes,
  });

const find = (name: string) => screen.findByRole('button', { name }, SLOW);
const rows = (name: string) => within(screen.getByRole('list', { name })).getAllByRole('listitem');

describe('LogisticsPage: as camisolas', () => {
  it('mostra quantas há de cada tamanho, com o total, e copia a encomenda', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open();

    await find('Copiar encomenda');
    expect(rows('Camisolas por tamanho').map((row) => row.textContent)).toEqual(['XS 0', 'S 2', 'M 4']);
    expect(screen.getByText('bilhetes com camisola', { exact: false }).textContent).toBe('8 bilhetes com camisola · 6 com tamanho · 2 por escolher');
    expect((await axe(document.body, AXE)).violations).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Copiar encomenda' }));

    await screen.findByText('Encomenda copiada.', {}, SLOW);
    expect(writeText).toHaveBeenCalledWith('Camisolas ENEI 2027\n\nXS: 0\nS: 2\nM: 4\n\nTotal: 6\nAinda sem tamanho: 2');
  });

  it('lista quem falta escolher e só liga à ficha quem a pode abrir', async () => {
    open();
    fireEvent.click(await find('Por escolher'));

    expect(rows('Pessoas por escolher o tamanho').map((row) => row.textContent)).toEqual(['Ana LuzApenas acesso', 'Rui PazExperiência completa']);
    expect(screen.queryByRole('link', { name: /^Ver ficha/ })).toBeNull();
    expect((await axe(document.body, AXE)).violations).toEqual([]);
    cleanup();

    open({}, ['shirts.read', 'people.search']);
    fireEvent.click(await find('Por escolher'));
    expect(screen.getByRole('link', { name: 'Ver ficha: Ana Luz' }).getAttribute('href')).toBe('/admin/pessoas/3');
  });

  it('recuar no histórico devolve a lista em que se estava; entrar pelo menu começa na encomenda', async () => {
    const pressed = async (name: string) => (await find(name)).getAttribute('aria-pressed');
    const menu = (name: string) => within(screen.getByRole('navigation', { name: 'Painel' })).getByRole('link', { name });
    open();
    fireEvent.click(await find('Por escolher'));
    cleanup();

    // O primeiro desenho de um endereço é um `POP`, como o gesto de recuar.
    open();
    expect(await pressed('Por escolher')).toBe('true');

    fireEvent.click(menu('Início'));
    fireEvent.click(menu('Participantes e logística'));
    await waitFor(async () => expect(await pressed('Encomenda')).toBe('true'), SLOW);
  });

  it('muda a data limite', async () => {
    const saved = '2027-03-01T23:59:59Z';
    const put = vi.fn<Handler>(() => json(200, setting({ value: saved, source: 'database', updated_at: '2026-12-26T12:00:00Z' })));
    open({ [`PUT ${URL}`]: put }, ['shirts.read', 'shirts.manage']);

    fireEvent.click(await find('Alterar: Data limite para mudar o tamanho'));
    const dialog = await screen.findByRole('dialog', {}, SLOW);
    fireEvent.change(dialog.querySelector('input')!, { target: { value: '2027-03-01T23:59' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Guardar/ }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), SLOW);
    expect(put).toHaveBeenCalledOnce();
    expect(screen.getByText('Data guardada.')).toBeTruthy();
  });

  it('sem `shirts.read` não se entra', async () => {
    open({}, ['meals.read']);
    await screen.findByRole('heading', { level: 1 }, SLOW);
    expect(screen.queryByText('Camisolas')).toBeNull();
  });
});
