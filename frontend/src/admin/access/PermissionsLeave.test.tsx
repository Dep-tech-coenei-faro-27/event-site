// @vitest-environment jsdom
// Num ficheiro à parte de propósito: aqui o router do browser monta antes de o painel carregar, como no site,
// e é essa ordem que decide quem vê o «Voltar» primeiro.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, type Handler } from '../../test/adminApiStub';
import { SLOW, openAdminInBrowser } from '../../test/adminRender';
import { PERMISSION_LINES } from './permissionCatalog';
import { EDITABLE_DEPARTMENTS } from './permissionsApi';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

const levels = (agenda = 0) => ({
  soon: [],
  levels: Object.fromEntries(
    EDITABLE_DEPARTMENTS.map((d) => [d, { ...Object.fromEntries(PERMISSION_LINES.map(({ id }) => [id, 0])), agenda }]),
  ),
});

const where = () => screen.getByTestId('where').textContent;
const warning = () => screen.queryByRole('dialog', { name: 'Sair sem guardar?' });
const menu = (name: string) => within(screen.getByRole('navigation', { name: 'Painel' })).getByRole('link', { name });
const agenda = () =>
  within(screen.getByRole('group', { name: /^Agenda/, hidden: true })).getByRole('checkbox', {
    name: 'Alterar',
    hidden: true,
  }) as HTMLInputElement;

async function openView() {
  fireEvent.click(await screen.findByRole('button', { name: 'Permissões' }, SLOW));
  await screen.findByRole('combobox', { name: 'Departamento' });
}

/** Início → Acessos → Permissões, com duas entradas no histórico. */
async function fromHome(routes: Record<string, Handler | Response> = {}) {
  openAdminInBrowser('/admin', {
    'GET /admin/access?include_revoked=false': () => json(200, []),
    'GET /admin/permissions': () => json(200, levels()),
    ...routes,
  });
  await screen.findByRole('navigation', { name: 'Painel' }, SLOW);
  fireEvent.click(menu('Acessos'));
  await openView();
}

describe('Permissões: o «Voltar» e o «Avançar» do browser', () => {
  // Com o browser a repor o scroll sozinho, a página saltava antes de o aviso a segurar.
  it('no painel o scroll não é reposto pelo browser, e fora dele volta a ser', async () => {
    await fromHome();
    expect(window.history.scrollRestoration).toBe('manual');
    cleanup();
    expect(window.history.scrollRestoration).toBe('auto');
  });

  it('«Voltar» com marcas fica na página e pergunta; confirmado, volta mesmo', async () => {
    await fromHome();
    fireEvent.click(agenda());

    window.history.back();
    await waitFor(() => expect(warning()).toBeTruthy());
    await waitFor(() => expect(window.location.pathname).toBe('/admin/acessos'));
    expect(where()).toBe('/admin/acessos');
    fireEvent.click(within(warning()!).getByRole('button', { name: 'Cancelar' }));
    expect(agenda().checked).toBe(true);

    // Uma segunda vez: o histórico ficou como estava.
    window.history.back();
    await waitFor(() => expect(warning()).toBeTruthy());
    await waitFor(() => expect(window.location.pathname).toBe('/admin/acessos'));
    fireEvent.click(within(warning()!).getByRole('button', { name: 'Sair sem guardar' }));
    await waitFor(() => expect(where()).toBe('/admin'));
    expect(window.location.pathname).toBe('/admin');
    expect(warning()).toBeNull();
  });

  it('«Avançar» com marcas também pergunta', async () => {
    await fromHome();
    fireEvent.click(menu('Início'));
    await waitFor(() => expect(where()).toBe('/admin'));
    window.history.back();
    await waitFor(() => expect(where()).toBe('/admin/acessos'));
    await openView();
    fireEvent.click(agenda());

    window.history.forward();
    await waitFor(() => expect(warning()).toBeTruthy());
    await waitFor(() => expect(window.location.pathname).toBe('/admin/acessos'));
    expect(where()).toBe('/admin/acessos');
    fireEvent.click(within(warning()!).getByRole('button', { name: 'Sair sem guardar' }));
    await waitFor(() => expect(where()).toBe('/admin'));
  });

  it('se a gravação acabar com o aviso aberto, o aviso desaparece', async () => {
    let release: (r: Response) => void = () => {};
    await fromHome({ 'PUT /admin/permissions': () => new Promise<Response>((resolve) => (release = resolve)) });
    fireEvent.click(agenda());
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Guardar permissões' })).getByRole('button', { name: 'Guardar' }));
    window.history.back();
    await waitFor(() => expect(warning()).toBeTruthy());
    release(json(200, levels(1)));
    await screen.findByText(/Permissões guardadas/);
    expect(warning()).toBeNull();
    expect(where()).toBe('/admin/acessos');
  });

  it('sem marcas, o «Voltar» volta logo', async () => {
    await fromHome();
    window.history.back();
    await waitFor(() => expect(where()).toBe('/admin'));
    expect(warning()).toBeNull();
  });
});
