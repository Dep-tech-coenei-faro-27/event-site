// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { countCalls, json, type Handler } from '../../test/adminApiStub';
import { SLOW, openAdmin } from '../../test/adminRender';
import { PERMISSION_LINES } from './permissionCatalog';
import { EDITABLE_DEPARTMENTS, parsePermissions } from './permissionsApi';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };

/** Tudo a zero, menos o que cada teste diz. */
function levels(over: Partial<Record<string, Record<string, number>>> = {}, soon: string[] = []) {
  return {
    soon,
    levels: Object.fromEntries(
      EDITABLE_DEPARTMENTS.map((d) => [d, { ...Object.fromEntries(PERMISSION_LINES.map(({ id }) => [id, 0])), ...over[d] }]),
    ),
  };
}

const START = { comercial: { codes: 2, tickets: 1 }, mesa: { people: 2 }, tesoureiro: { payments: 2 } };
const error = (status: number, code: string) => json(status, { detail: { code, message: 'texto do servidor que nunca se mostra' } });

async function openPermissions(routes: Record<string, Handler | Response> = {}) {
  const view = openAdmin('/admin/acessos', {
    'GET /admin/access?include_revoked=false': () => json(200, []),
    'GET /admin/permissions': () => json(200, levels(START)),
    ...routes,
  });
  await screen.findByRole('heading', { level: 1, name: 'Acessos' }, SLOW);
  fireEvent.click(screen.getByRole('button', { name: 'Permissões' }));
  await screen.findByRole('combobox', { name: 'Departamento' });
  return view;
}

function choose(department: string) {
  fireEvent.click(screen.getByRole('combobox', { name: 'Departamento' }));
  fireEvent.click(screen.getByRole('option', { name: department }));
}

const line = (name: string) => screen.getByRole('group', { name: new RegExp(`^${name}`), hidden: true });
const box = (name: string, label: string) => within(line(name)).getByRole('checkbox', { name: label, hidden: true }) as HTMLInputElement;
const save = () => screen.getByRole('button', { name: 'Guardar' });
const confirmSave = async () => {
  fireEvent.click(save());
  const dialog = await screen.findByRole('dialog', { name: 'Guardar permissões' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
  return dialog;
};
const puts = (calls: { method: string; path: string; body: unknown }[]) =>
  calls.filter((c) => c.method === 'PUT' && c.path === '/admin/permissions');

describe('Permissões: ver', () => {
  it('só se pedem ao abrir a vista', async () => {
    const view = openAdmin('/admin/acessos', { 'GET /admin/access?include_revoked=false': () => json(200, []) });
    await screen.findByRole('heading', { level: 1, name: 'Acessos' }, SLOW);
    expect(countCalls(view.calls, 'GET /admin/permissions')).toBe(0);
  });

  it('os cinco departamentos, sem Presidente nem Tech, e as caixas de cada um', async () => {
    await openPermissions();
    fireEvent.click(screen.getByRole('combobox', { name: 'Departamento' }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Tesoureiro',
      'Comercial',
      'Marketing',
      'Logística',
      'Mesa do evento',
    ]);
    fireEvent.click(screen.getByRole('option', { name: 'Comercial' }));
    expect([box('Códigos de desconto', 'Ver').checked, box('Códigos de desconto', 'Alterar').checked]).toEqual([true, true]);
    expect(box('Pessoas e contactos', 'Ver').checked).toBe(false);
  });

  it('o que é fixo está trancado; «Emails à lista» não tem «Aprovar»', async () => {
    await openPermissions();
    for (const name of ['Pagamentos e reembolsos', 'NIF e morada', 'Refeições e restrições']) {
      expect((line(name) as HTMLFieldSetElement).disabled, name).toBe(true);
    }
    expect((line('Agenda') as HTMLFieldSetElement).disabled).toBe(false);
    expect(within(line('Emails à lista')).getAllByRole('checkbox', { hidden: true })).toHaveLength(1);
  });

  it('«em breve» é o que o servidor disser, e a linha continua a poder marcar-se', async () => {
    await openPermissions({ 'GET /admin/permissions': () => json(200, levels(START, ['checkin'])) });
    expect(within(line('Check-in')).getByText('em breve')).toBeTruthy();
    expect((line('Check-in') as HTMLFieldSetElement).disabled).toBe(false);
    expect(within(line('Certificados')).queryByText('em breve')).toBeNull();
  });

  it('uma falha ao carregar deixa tentar outra vez', async () => {
    let tries = 0;
    const view = openAdmin('/admin/acessos', {
      'GET /admin/access?include_revoked=false': () => json(200, []),
      'GET /admin/permissions': () => (++tries === 1 ? json(500, {}) : json(200, levels(START))),
    });
    await screen.findByRole('heading', { level: 1, name: 'Acessos' }, SLOW);
    fireEvent.click(screen.getByRole('button', { name: 'Permissões' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tentar novamente' }));
    await screen.findByRole('combobox', { name: 'Departamento' });
    expect(countCalls(view.calls, 'GET /admin/permissions')).toBe(2);
  });

  it('uma linha que falte na resposta é um erro, nunca «sem acesso»', () => {
    const short = levels();
    delete (short.levels.mesa as Record<string, number>).agenda;
    expect(() => parsePermissions(short)).toThrow();
    expect(() => parsePermissions({ levels: {}, soon: [] })).toThrow();
    expect(() => parsePermissions([])).toThrow();
    expect(() => parsePermissions({ levels: levels().levels })).toThrow();
  });
});

describe('Permissões: marcar e gravar', () => {
  it('«Alterar» marca «Ver»; tirar «Ver» tira «Alterar»', async () => {
    await openPermissions();
    choose('Marketing');
    fireEvent.click(box('Camisolas', 'Alterar'));
    expect([box('Camisolas', 'Ver').checked, box('Camisolas', 'Alterar').checked]).toEqual([true, true]);
    fireEvent.click(box('Camisolas', 'Ver'));
    expect([box('Camisolas', 'Ver').checked, box('Camisolas', 'Alterar').checked]).toEqual([false, false]);
    // Voltou ao que estava: não há nada para gravar.
    expect(screen.queryByRole('button', { name: 'Guardar' })).toBeNull();
  });

  it('dar «Camisolas» pela primeira vez avisa que passa a ver nomes', async () => {
    await openPermissions();
    choose('Marketing');
    fireEvent.click(box('Camisolas', 'Ver'));
    fireEvent.click(save());
    const dialog = await screen.findByRole('dialog', { name: 'Guardar permissões' });
    expect(within(dialog).getByRole('listitem').textContent).toBe(
      'Marketing · Camisolas: sem acesso → verPassa a ver os nomes de quem tem camisola.',
    );
  });

  it('envia só o que mudou, de todos os departamentos, com o que se via', async () => {
    const { calls } = await openPermissions({
      'PUT /admin/permissions': () => json(200, levels({ ...START, comercial: { codes: 1, tickets: 1, people: 1 } })),
    });
    choose('Comercial');
    fireEvent.click(box('Pessoas e contactos', 'Ver'));
    fireEvent.click(box('Códigos de desconto', 'Alterar'));
    choose('Mesa do evento');
    fireEvent.click(box('Agenda', 'Alterar'));
    expect(screen.getByText('3 alterações')).toBeTruthy();

    fireEvent.click(save());
    const dialog = await screen.findByRole('dialog', { name: 'Guardar permissões' });
    expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Comercial · Pessoas e contactos: sem acesso → verPassa a ver nomes, emails e telemóveis.',
      'Comercial · Códigos de desconto: ver e alterar → ver',
      'Mesa do evento · Agenda: sem acesso → alterar',
    ]);
    expect(puts(calls)).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));

    await screen.findByText(/Permissões guardadas/);
    expect(puts(calls)[0].body).toEqual({
      changes: [
        { department: 'comercial', item: 'people', was: 0, level: 1 },
        { department: 'comercial', item: 'codes', was: 2, level: 1 },
        { department: 'mesa', item: 'agenda', was: 0, level: 1 },
      ],
    });
    expect(screen.queryByRole('button', { name: 'Descartar' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Permissões' })));
  });

  it('Descartar volta ao que está gravado, sem pedir nada', async () => {
    const { calls } = await openPermissions();
    fireEvent.click(box('Agenda', 'Alterar'));
    const title = screen.getByRole('heading', { name: 'Permissões' });
    const focus = vi.spyOn(title, 'focus');
    fireEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(box('Agenda', 'Alterar').checked).toBe(false);
    expect(puts(calls)).toHaveLength(0);
    expect(document.activeElement).toBe(title);
    // O foco não arrasta a página: quem descarta fica onde estava.
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('trocar para «Pessoas» e voltar não apaga o que se marcou', async () => {
    const { calls } = await openPermissions();
    fireEvent.click(box('Agenda', 'Alterar'));
    fireEvent.click(screen.getByRole('button', { name: 'Pessoas' }));
    expect(screen.queryByRole('button', { name: 'Guardar' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Permissões' }));
    expect(box('Agenda', 'Alterar').checked).toBe(true);
    expect(countCalls(calls, 'GET /admin/permissions')).toBe(1);
  });

  it('se mudou entretanto: não insiste, explica e mostra o que está agora', async () => {
    let reads = 0;
    const { calls } = await openPermissions({
      'GET /admin/permissions': () => json(200, levels(++reads === 1 ? START : { tesoureiro: { agenda: 1 } })),
      'PUT /admin/permissions': () => error(409, 'permissions_changed'),
    });
    fireEvent.click(box('Agenda', 'Alterar'));
    await confirmSave();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('alert').textContent).toMatch(/mudaram entretanto/);
    await waitFor(() => expect(countCalls(calls, 'GET /admin/permissions')).toBe(2));
    await waitFor(() => expect(box('Agenda', 'Alterar').checked).toBe(true));
    expect(screen.queryByRole('button', { name: 'Guardar' })).toBeNull();
    expect(puts(calls)).toHaveLength(1);
  });

  it('outro erro fica no diálogo, sem texto do servidor, e nada se perde', async () => {
    await openPermissions({ 'PUT /admin/permissions': () => error(500, 'boom') });
    fireEvent.click(box('Agenda', 'Alterar'));
    const dialog = await confirmSave();
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Não foi possível concluir. Tenta novamente.');
    expect(screen.queryByText(/texto do servidor/)).toBeNull();
    expect(box('Agenda', 'Alterar').checked).toBe(true);
  });

  it('pede a palavra-passe e repete o pedido uma vez', async () => {
    let tries = 0;
    const { calls } = await openPermissions({
      'PUT /admin/permissions': () =>
        ++tries === 1 ? error(403, 'reauth_required') : json(200, levels({ tesoureiro: { agenda: 1 } })),
      'POST /admin/reauth': () => json(200, { valid_until: '2026-11-01T11:00:00Z', valid_for_seconds: 300 }),
    });
    fireEvent.click(box('Agenda', 'Alterar'));
    await confirmSave();
    const reauth = await screen.findByRole('dialog', { name: 'Confirma a tua palavra-passe' });
    fireEvent.change(within(reauth).getByLabelText('Palavra-passe'), { target: { value: 'Password123!' } });
    fireEvent.click(within(reauth).getByRole('button', { name: 'Confirmar' }));
    await screen.findByText(/Permissões guardadas/);
    expect(puts(calls)).toHaveLength(2);
  });

  it('não se envia duas vezes enquanto o pedido corre', async () => {
    let release: (r: Response) => void = () => {};
    const { calls } = await openPermissions({
      'PUT /admin/permissions': () => new Promise<Response>((resolve) => (release = resolve)),
    });
    fireEvent.click(box('Agenda', 'Alterar'));
    const dialog = await confirmSave();
    const busy = await within(dialog).findByRole('button', { name: /A guardar/ });
    fireEvent.click(busy);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    release(json(200, levels({ tesoureiro: { agenda: 1 } })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(puts(calls)).toHaveLength(1);
  });

  it('axe: sem violações na vista, com alterações e no diálogo', async () => {
    const { container } = await openPermissions();
    container.querySelectorAll('details').forEach((d) => (d.open = true));
    fireEvent.click(box('Agenda', 'Alterar'));
    expect((await axe(container, AXE)).violations).toEqual([]);
    fireEvent.click(save());
    const dialog = await screen.findByRole('dialog', { name: 'Guardar permissões' });
    expect((await axe(dialog, AXE)).violations).toEqual([]);
  });
});

describe('Permissões: sair com marcas por gravar', () => {
  const where = () => screen.getByTestId('where').textContent;
  const home = () => within(screen.getByRole('navigation', { name: 'Painel' })).getByRole('link', { name: 'Início' });
  const warning = () => screen.queryByRole('dialog', { name: 'Sair sem guardar?' });
  const askToClose = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('um link do painel pergunta; «Cancelar» fica com as marcas e «Sair sem guardar» vai', async () => {
    const { calls } = await openPermissions();
    fireEvent.click(box('Agenda', 'Alterar'));

    fireEvent.click(home());
    let dialog = screen.getByRole('dialog', { name: 'Sair sem guardar?' });
    expect(dialog.textContent).toContain('Tens 1 alteração por guardar nas permissões. Se saíres, não fica guardada.');
    expect(where()).toBe('/admin/acessos');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(warning()).toBeNull();
    expect(box('Agenda', 'Alterar').checked).toBe(true);

    fireEvent.click(box('Camisolas', 'Ver'));
    fireEvent.click(home());
    dialog = screen.getByRole('dialog', { name: 'Sair sem guardar?' });
    expect(dialog.textContent).toContain('Tens 2 alterações por guardar nas permissões. Se saíres, não ficam guardadas.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sair sem guardar' }));
    await waitFor(() => expect(where()).toBe('/admin'));
    expect(warning()).toBeNull();
    expect(puts(calls)).toHaveLength(0);
    expect(askToClose()).toBe(false);
  });

  it('também pergunta com a vista «Pessoas» aberta, e no «Voltar ao site»', async () => {
    await openPermissions();
    fireEvent.click(box('Agenda', 'Alterar'));
    fireEvent.click(screen.getByRole('button', { name: 'Pessoas' }));
    fireEvent.click(screen.getByRole('link', { name: 'Voltar ao site' }));
    expect(warning()).toBeTruthy();
    expect(where()).toBe('/admin/acessos');
  });

  it('o «Sair» pergunta antes de terminar a sessão', async () => {
    const { calls } = await openPermissions();
    fireEvent.click(box('Agenda', 'Alterar'));
    const aside = screen.getByRole('complementary', { name: 'Menu do painel' });
    fireEvent.click(within(aside).getByRole('button', { name: 'Sair' }));
    expect(warning()).toBeTruthy();
    expect(countCalls(calls, 'POST /auth/logout')).toBe(0);
    fireEvent.click(within(warning()!).getByRole('button', { name: 'Sair sem guardar' }));
    await waitFor(() => expect(countCalls(calls, 'POST /auth/logout')).toBe(1));
  });

  it('o «Sair» do menu do telemóvel também', async () => {
    const { calls } = await openPermissions();
    fireEvent.click(box('Agenda', 'Alterar'));
    fireEvent.click(screen.getByRole('button', { name: /^Menu da conta/ }));
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Conta' })).getByRole('button', { name: 'Sair' }));
    expect(warning()).toBeTruthy();
    fireEvent.click(within(warning()!).getByRole('button', { name: 'Sair sem guardar' }));
    await waitFor(() => expect(countCalls(calls, 'POST /auth/logout')).toBe(1));
  });

  it('fechar ou recarregar o separador só avisa com marcas por gravar', async () => {
    await openPermissions();
    expect(askToClose()).toBe(false);
    fireEvent.click(box('Agenda', 'Alterar'));
    expect(askToClose()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(askToClose()).toBe(false);
    fireEvent.click(home());
    expect(warning()).toBeNull();
    await waitFor(() => expect(where()).toBe('/admin'));
  });

  it('sem marcas, ou com a marca desfeita, sai sem perguntar', async () => {
    await openPermissions();
    fireEvent.click(box('Agenda', 'Alterar'));
    fireEvent.click(box('Agenda', 'Alterar'));
    fireEvent.click(home());
    expect(warning()).toBeNull();
    await waitFor(() => expect(where()).toBe('/admin'));
  });

  it('depois de gravar já não pergunta', async () => {
    await openPermissions({ 'PUT /admin/permissions': () => json(200, levels({ tesoureiro: { agenda: 1 } })) });
    fireEvent.click(box('Agenda', 'Alterar'));
    await confirmSave();
    await screen.findByText(/Permissões guardadas/);
    expect(askToClose()).toBe(false);
    fireEvent.click(home());
    expect(warning()).toBeNull();
    await waitFor(() => expect(where()).toBe('/admin'));
  });

  it('abrir noutro separador (Ctrl+clique) não pergunta', async () => {
    await openPermissions();
    fireEvent.click(box('Agenda', 'Alterar'));
    fireEvent.click(home(), { ctrlKey: true });
    expect(warning()).toBeNull();
  });
});
