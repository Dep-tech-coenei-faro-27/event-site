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
const FALLBACK = '2027-03-18T23:59:59Z';

const setting = (extra: Record<string, unknown> = {}) => ({
  key: 'dietary_closes_at',
  kind: 'datetime',
  value: FALLBACK,
  source: 'default',
  fallback: FALLBACK,
  minimum: '2026-01-01T00:00:00Z',
  maximum: '2027-04-04T22:59:59Z',
  can_write: true,
  updated_at: null,
  ...extra,
});

const URL = '/admin/settings/dietary_closes_at';

const open = (routes: Record<string, Handler> = {}, permissions = ['meals.read']) =>
  openAdmin('/admin/refeicoes', {
    'GET /admin/me': meWith(permissions),
    [`GET ${URL}`]: () => json(200, setting()),
    ...routes,
  });

const find = (name: string) => screen.findByRole('button', { name }, SLOW);
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), SLOW);

describe('MealsPage', () => {
  it('muda o prazo, incluindo o minuto escolhido, e repõe-no', async () => {
    let sent: string | undefined;
    open({
      [`PUT ${URL}`]: (init) => {
        sent = (JSON.parse(String(init?.body)) as { value: string }).value;
        return json(200, setting({ value: sent, source: 'database', updated_at: '2026-12-26T10:00:00Z' }));
      },
      [`DELETE ${URL}`]: () => json(200, setting()),
    });

    fireEvent.click(await find('Alterar: Data limite das restrições alimentares'));
    let dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Nova data e hora (Lisboa)'), { target: { value: '2027-03-10T18:00' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    await closed();

    expect(sent).toBe('2027-03-10T18:00:59Z');
    expect(screen.getByText('Data guardada.')).toBeTruthy();
    expect((await axe(document.body, AXE)).violations).toEqual([]);

    fireEvent.click(await find('Repor: Data limite das restrições alimentares'));
    dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Repor' }));
    await closed();
    expect(screen.getByText('Data reposta.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Repor:/ })).toBeNull();
  });

  it('quem só consulta vê o prazo sem botões para o mudar', async () => {
    open({ [`GET ${URL}`]: () => json(200, setting({ can_write: false })) });
    expect(await screen.findByText('Inclui o minuto indicado', {}, SLOW)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Alterar:/ })).toBeNull();
  });

  it('sem meals.read não entra', async () => {
    open({}, ['shirts.read']);
    await waitFor(() => expect(screen.queryByText('A carregar…')).toBeNull(), SLOW);
    expect(screen.queryByText('Data limite das restrições alimentares')).toBeNull();
  });
});
