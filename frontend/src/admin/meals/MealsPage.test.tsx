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

const nothing = { vegetarian: false, vegan: false, gluten_free: false, lactose_free: false, other: null };
const person = (user_id: number, name: string, said: Record<string, unknown>) => ({ user_id, name, dietary: { ...nothing, ...said } });
const MEALS = {
  with_meals: 6,
  people: [
    person(3, 'Ana Luz', { vegan: true, gluten_free: true }),
    person(4, 'Inês Sá', { vegetarian: true }),
    person(5, 'Rui Paz', { lactose_free: true, other: '=Não come porco' }),
  ],
};
const meals = () => json(200, MEALS);

const open = (routes: Record<string, Handler> = {}, permissions = ['meals.read']) =>
  openAdmin('/admin/refeicoes', {
    'GET /admin/me': meWith(permissions),
    'GET /admin/meals': meals,
    [`GET ${URL}`]: () => json(200, setting()),
    ...routes,
  });

const find = (name: string) => screen.findByRole('button', { name }, SLOW);
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), SLOW);

const list = () => screen.findByRole('list', { name: 'Pessoas com restrições' }, SLOW);
const names = async () => within(await list()).queryAllByRole('listitem').map((row) => row.querySelector('strong')?.textContent);

describe('MealsPage: as restrições', () => {
  it('mostra quem indicou alguma coisa, com os totais, e filtra por restrição e por nome sem acentos', async () => {
    open();

    expect(await names()).toEqual(['Ana Luz', 'Inês Sá', 'Rui Paz']);
    const rows = within(await list());
    expect(rows.getByText('Vegano · Sem glúten')).toBeTruthy();
    expect(rows.getByText('Sem lactose · =Não come porco')).toBeTruthy();
    expect(screen.getByText('pessoas com refeições', { exact: false }).textContent).toBe(
      '6 pessoas com refeições · 3 indicaram restrições · 3 sem nada a assinalar',
    );
    expect((await axe(document.body, AXE)).violations).toEqual([]);

    const vegan = screen.getByRole('button', { name: '1 Vegano' });
    fireEvent.click(vegan);
    expect(vegan.getAttribute('aria-pressed')).toBe('true');
    expect(await names()).toEqual(['Ana Luz']);
    fireEvent.click(vegan);
    fireEvent.click(screen.getByRole('button', { name: '1 Alergias e outras' }));
    expect(await names()).toEqual(['Rui Paz']);

    fireEvent.click(screen.getByRole('button', { name: '3 Com restrições' }));
    fireEvent.change(screen.getByLabelText('Procurar por nome'), { target: { value: ' ines ' } });
    expect(await names()).toEqual(['Inês Sá']);
    fireEvent.change(screen.getByLabelText('Procurar por nome'), { target: { value: 'zé' } });
    expect(screen.getByText('Ninguém com esse nome ou restrição.')).toBeTruthy();
  });

  it('só liga à ficha quem a pode abrir', async () => {
    open();
    await list();
    expect(screen.queryByRole('link', { name: /^Ver ficha/ })).toBeNull();
    cleanup();

    open({}, ['meals.read', 'people.search']);
    const link = await screen.findByRole('link', { name: 'Ver ficha: Ana Luz' }, SLOW);
    expect(link.getAttribute('href')).toBe('/admin/pessoas/3');
  });

  it('o resumo para a cozinha não tem nomes e copia-se como texto', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open();

    fireEvent.click(await find('Para a cozinha'));

    const regimes = within(screen.getByRole('list', { name: 'Regimes' })).getAllByRole('listitem');
    expect(regimes.map((row) => row.textContent)).toEqual(['Vegetariano 1', 'Vegano + sem glúten 1']);
    expect(screen.getByRole('list', { name: 'Com alergias ou outras notas, uma a uma' }).textContent).toBe('Sem lactose · =Não come porco');
    expect(screen.queryByText(/Ana Luz|Inês|Rui/)).toBeNull();
    expect((await axe(document.body, AXE)).violations).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Copiar resumo' }));
    expect(await screen.findByText('Resumo copiado.', {}, SLOW)).toBeTruthy();
    // O que a pessoa escreveu nunca começa uma linha (numa folha de cálculo viraria fórmula).
    expect(writeText).toHaveBeenCalledWith(
      [
        'Refeições ENEI 2027',
        '',
        'Regimes',
        '• Vegetariano: 1',
        '• Vegano + sem glúten: 1',
        '',
        'Com alergias ou outras notas, uma a uma',
        '• Sem lactose · =Não come porco',
        '',
        'Sem restrições: 3',
        'Total: 6',
      ].join('\n'),
    );

    writeText.mockImplementationOnce(() => Promise.reject(new Error('negado')));
    fireEvent.click(screen.getByRole('button', { name: 'Copiar resumo' }));
    expect(await screen.findByText('Não foi possível copiar o resumo.', {}, SLOW)).toBeTruthy();
    expect(screen.queryByText('Resumo copiado.')).toBeNull();
  });

  it('sem restrições indicadas di-lo, e uma falha deixa tentar outra vez sem esconder a data', async () => {
    let answers = 0;
    open({
      'GET /admin/meals': () => (answers++ === 0 ? json(500, {}) : json(200, { with_meals: 1, people: [] })),
    });

    expect(await screen.findByText('Não foi possível carregar as restrições.', {}, SLOW)).toBeTruthy();
    expect(await screen.findByText('Inclui o minuto indicado', {}, SLOW)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));

    expect(await screen.findByText('Ninguém indicou restrições.', {}, SLOW)).toBeTruthy();
    expect(screen.getByText('pessoa com refeições', { exact: false }).textContent).toBe(
      '1 pessoa com refeições · 0 indicaram restrições · 1 sem nada a assinalar',
    );
  });
});

describe('MealsPage: as datas', () => {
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
