// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { countCalls, json, type Handler } from '../../test/adminApiStub';
import { SLOW, meWith, openAdmin } from '../../test/adminRender';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };

const entry = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  at: '2026-12-05T10:00:00Z',
  actor_user_id: 7,
  actor_name: 'Rita Chefe',
  actor_label: 'user:7',
  action: 'access.grant',
  target_type: 'user',
  target_id: '20',
  target_name: 'Maria Silva',
  detail: { department: 'mesa', access_id: id },
  ...over,
});

const page = (items: unknown[], next: number | null = null) => json(200, { items, next_before_id: next });
const FIRST = '/admin/audit?limit=50';

const PAGE_1 = [
  entry(5, { action: 'access.revoke', detail: { department: 'mesa', reason: 'Saiu da equipa' }, at: '2026-12-05T12:00:00Z' }),
  entry(4, { actor_user_id: 8, actor_name: 'Tomás Tech', actor_label: 'user:8' }),
  entry(3, {
    actor_user_id: null, actor_name: null, actor_label: 'cli:ubuntu', target_id: '7', target_name: 'Rita Chefe',
    detail: { department: 'tech', operator: 'diogo' },
  }),
];

const FILTERS = '/admin/audit/filters';
const OPTIONS = {
  actions: ['access.grant', 'access.revoke', 'session.login', 'tickets.refund'],
  actors: [
    { id: 8, name: 'Tomás Tech' },
    { id: 7, name: 'Rita Chefe' },
    { id: 3, name: 'Ana Antiga' },
  ],
};

async function openPage(routes: Record<string, Handler | Response> = {}) {
  const view = openAdmin('/admin/registo', { [`GET ${FIRST}`]: () => page(PAGE_1), [`GET ${FILTERS}`]: () => json(200, OPTIONS), ...routes });
  await screen.findByRole('heading', { level: 1, name: 'Registo de ações' }, SLOW);
  await screen.findByRole('table');
  return view;
}

const rowsOf = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);

describe('Registo de ações: a lista', () => {
  it('mostra quando, quem e o quê numa frase, da mais recente para a mais antiga, sem JSON', async () => {
    await openPage();
    const table = screen.getByRole('table', { name: 'Registo de ações' });
    const rows = rowsOf();
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText('05/12/2026, 12:00')).toBeTruthy();
    expect(within(rows[0]).getByText('Tirou o departamento Mesa do evento a Maria Silva')).toBeTruthy();
    expect(within(rows[0]).getByText('Motivo: Saiu da equipa')).toBeTruthy();
    expect(within(rows[1]).getByText('Tomás Tech')).toBeTruthy();
    expect(within(rows[1]).getByText('Deu o departamento Mesa do evento a Maria Silva')).toBeTruthy();
    expect(table.textContent).not.toMatch(/[{}]|access_id|"department"/);
    expect(screen.getByText('3 ações carregadas.')).toBeTruthy();
  });

  it('um comando da VPS aparece sem nome de pessoa, com o operador, e sem o utilizador do servidor', async () => {
    await openPage();
    const cli = rowsOf()[2];
    expect(within(cli).getByText('Comando da VPS')).toBeTruthy();
    expect(within(cli).getByText('Por diogo')).toBeTruthy();
    expect(within(cli).getByText('Deu o departamento Tech a Rita Chefe')).toBeTruthy();
    expect(cli.textContent).not.toContain('ubuntu');
  });

  it('uma ação desconhecida aparece pelo nome técnico e não rebenta', async () => {
    await openPage({ [`GET ${FIRST}`]: () => page([entry(9, { action: 'tickets.refund', detail: { order: 3 } })]) });
    expect(screen.getByText('Ação «tickets.refund»')).toBeTruthy();
    // e fica disponível no filtro, pelo nome técnico
    expect(await within(screen.getByLabelText('Ação')).findByRole('option', { name: 'tickets.refund' })).toBeTruthy();
  });

  it('sem entradas diz que ainda não há ações', async () => {
    openAdmin('/admin/registo', { [`GET ${FIRST}`]: () => page([]) });
    expect(await screen.findByText('Ainda não há ações registadas.', {}, SLOW)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Carregar mais' })).toBeNull();
  });

  it('o HTML num nome aparece como texto, nunca como elemento', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    const { container } = await openPage({ [`GET ${FIRST}`]: () => page([entry(1, { actor_name: evil, target_name: evil })]) });
    expect(container.querySelector('img[onerror]')).toBeNull();
    expect(container.querySelector('img[src="x"]')).toBeNull();
    expect(screen.getAllByText(new RegExp(evil.replace(/[()]/g, '\\$&'))).length).toBeGreaterThan(0);
  });
});

describe('Registo de ações: carregar mais', () => {
  it('pede a página mais antiga com o `before_id`, junta-a e esconde o botão na última', async () => {
    const { calls } = await openPage({
      [`GET ${FIRST}`]: () => page(PAGE_1, 3),
      [`GET ${FIRST}&before_id=3`]: () => page([entry(2), entry(1)], null),
    });
    expect(screen.getByText('3 ações carregadas, há mais antigas.')).toBeTruthy();
    const more = screen.getByRole('button', { name: 'Carregar mais' });
    more.focus();
    fireEvent.click(more);
    await waitFor(() => expect(rowsOf()).toHaveLength(5));
    expect(calls.some((c) => c.path === `${FIRST}&before_id=3`)).toBe(true);
    expect(screen.queryByRole('button', { name: 'Carregar mais' })).toBeNull();
    expect(screen.getByText('5 ações carregadas.')).toBeTruthy();
    // o foco não cai no vazio quando o botão desaparece
    await waitFor(() => expect(document.activeElement?.id).toBe('audit-title'));
  });

  it('não repete entradas que já estavam (duas páginas que se sobrepõem)', async () => {
    await openPage({
      [`GET ${FIRST}`]: () => page(PAGE_1, 3),
      [`GET ${FIRST}&before_id=3`]: () => page([entry(3), entry(2)], null),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    await waitFor(() => expect(rowsOf()).toHaveLength(4));
  });

  it('se falha, mantém o que está à vista, diz-o e deixa tentar outra vez', async () => {
    let attempts = 0;
    await openPage({
      [`GET ${FIRST}`]: () => page(PAGE_1, 3),
      [`GET ${FIRST}&before_id=3`]: () => (++attempts === 1 ? json(500, { detail: 'boom' }) : page([entry(2)], null)),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Não foi possível carregar mais ações/);
    expect(screen.queryByText(/boom/)).toBeNull();
    expect(rowsOf()).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    await waitFor(() => expect(rowsOf()).toHaveLength(4));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('não pede duas vezes enquanto uma página está a chegar', async () => {
    let release: (r: Response) => void = () => {};
    const { calls } = await openPage({
      [`GET ${FIRST}`]: () => page(PAGE_1, 3),
      [`GET ${FIRST}&before_id=3`]: () => new Promise<Response>((resolve) => (release = resolve)),
    });
    const more = screen.getByRole('button', { name: 'Carregar mais' });
    fireEvent.click(more);
    const busy = await screen.findByRole('button', { name: 'A carregar…' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(busy);
    expect(countCalls(calls, `GET ${FIRST}&before_id=3`)).toBe(1);
    release(page([entry(2)], null));
    await waitFor(() => expect(rowsOf()).toHaveLength(4));
  });
});

describe('Registo de ações: filtros', () => {
  it('filtrar por ação pede só essa e mostra só o que veio; a lista antiga nunca se vê no meio', async () => {
    let release: (r: Response) => void = () => {};
    const { calls } = await openPage({
      [`GET ${FIRST}&action=access.revoke`]: () => new Promise<Response>((resolve) => (release = resolve)),
    });
    fireEvent.change(screen.getByLabelText('Ação'), { target: { value: 'access.revoke' } });
    expect(await screen.findByText('A carregar…')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull(); // nada de entradas de outro filtro enquanto espera
    release(page([PAGE_1[0]]));
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    expect(calls.some((c) => c.path === `${FIRST}&action=access.revoke`)).toBe(true);
  });

  it('os menus vêm do servidor: pessoas e ações do registo inteiro, mesmo as que não estão na primeira página', async () => {
    await openPage();
    const actors = screen.getByLabelText('Feito por');
    // «Ana Antiga» não aparece em nenhuma entrada da página, mas tem entradas no registo
    await waitFor(() =>
      expect(within(actors).getAllByRole('option').map((o) => o.textContent)).toEqual(['Todas as pessoas', 'Ana Antiga', 'Rita Chefe', 'Tomás Tech']),
    );
    expect(within(screen.getByLabelText('Ação')).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Todas as ações',
      'Acesso dado',
      'Acesso retirado',
      'Entrada no painel',
      'tickets.refund',
    ]);
  });

  it('filtrar por pessoa usa o id e os menus continuam completos', async () => {
    const { calls } = await openPage({ [`GET ${FIRST}&actor_user_id=8`]: () => page([PAGE_1[1]]) });
    const actors = screen.getByLabelText('Feito por');
    await waitFor(() => expect(within(actors).getAllByRole('option')).toHaveLength(4));
    fireEvent.change(actors, { target: { value: '8' } });
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    expect(calls.some((c) => c.path === `${FIRST}&actor_user_id=8`)).toBe(true);
    expect(within(screen.getByLabelText('Feito por')).getAllByRole('option')).toHaveLength(4); // continuam todas
  });

  it('os dois filtros juntos, e sem resultados diz que nenhuma ação serve', async () => {
    const { calls } = await openPage({
      [`GET ${FIRST}&action=access.grant`]: () => page([PAGE_1[1], PAGE_1[2]]),
      [`GET ${FIRST}&action=access.grant&actor_user_id=8`]: () => page([]),
    });
    fireEvent.change(screen.getByLabelText('Ação'), { target: { value: 'access.grant' } });
    await waitFor(() => expect(rowsOf()).toHaveLength(2));
    fireEvent.change(screen.getByLabelText('Feito por'), { target: { value: '8' } });
    expect(await screen.findByText('Nenhuma ação com estes filtros.')).toBeTruthy();
    expect(calls.some((c) => c.path === `${FIRST}&action=access.grant&actor_user_id=8`)).toBe(true);
  });

  it('a resposta atrasada de um filtro antigo não se sobrepõe ao filtro atual', async () => {
    let releaseOld: (r: Response) => void = () => {};
    await openPage({
      [`GET ${FIRST}&action=access.grant`]: () => new Promise<Response>((resolve) => (releaseOld = resolve)),
      [`GET ${FIRST}&action=access.revoke`]: () => page([PAGE_1[0]]),
    });
    fireEvent.change(screen.getByLabelText('Ação'), { target: { value: 'access.grant' } });
    fireEvent.change(screen.getByLabelText('Ação'), { target: { value: 'access.revoke' } });
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    releaseOld(page([PAGE_1[1], PAGE_1[2]]));
    await new Promise((r) => setTimeout(r, 30));
    expect(rowsOf()).toHaveLength(1);
    expect(within(rowsOf()[0]).getByText(/Tirou o departamento/)).toBeTruthy();
  });
});

describe('Registo de ações: se os menus não carregam', () => {
  it('oferece só as ações conhecidas, avisa e não deixa o registo inutilizável; «Atualizar» tenta outra vez', async () => {
    let attempts = 0;
    await openPage({ [`GET ${FILTERS}`]: () => (++attempts === 1 ? json(500, { detail: 'boom' }) : json(200, OPTIONS)) });
    expect(await screen.findByText(/Não foi possível carregar a lista de pessoas e de ações/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull(); // não é um erro da página
    expect(within(screen.getByLabelText('Feito por')).getAllByRole('option')).toHaveLength(1);
    expect(within(screen.getByLabelText('Ação')).getByRole('option', { name: 'Acesso dado' })).toBeTruthy();
    expect(rowsOf()).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));
    await waitFor(() => expect(within(screen.getByLabelText('Feito por')).getAllByRole('option')).toHaveLength(4));
    expect(screen.queryByText(/Não foi possível carregar a lista de pessoas/)).toBeNull();
  });

  it('uma resposta fora da forma combinada conta como falha dos menus', async () => {
    await openPage({ [`GET ${FILTERS}`]: () => json(200, { actions: ['a'], actors: [{ id: 'x', name: 1 }] }) });
    expect(await screen.findByText(/Não foi possível carregar a lista de pessoas e de ações/)).toBeTruthy();
  });

  it('a ação escolhida nunca desaparece do menu', async () => {
    await openPage({ [`GET ${FIRST}&action=coisa.nova`]: () => page([]) });
    await waitFor(() => expect(within(screen.getByLabelText('Feito por')).getAllByRole('option')).toHaveLength(4));
    const select = screen.getByLabelText('Ação') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'access.revoke' } });
    await waitFor(() => expect(select.value).toBe('access.revoke'));
  });
});

describe('Registo de ações: atualizar e erros', () => {
  it('«Atualizar» volta a pedir a primeira página e mostra as entradas novas', async () => {
    let calls = 0;
    await openPage({ [`GET ${FIRST}`]: () => page(++calls === 1 ? PAGE_1 : [entry(6), ...PAGE_1]) });
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));
    await waitFor(() => expect(rowsOf()).toHaveLength(4));
  });

  it('se atualizar falha, o que estava à vista fica e há um aviso', async () => {
    let calls = 0;
    await openPage({ [`GET ${FIRST}`]: () => (++calls === 1 ? page(PAGE_1) : json(500, { detail: 'x' })) });
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Não foi possível atualizar o registo/);
    expect(rowsOf()).toHaveLength(3);
  });

  it('se o primeiro pedido falha, mostra o erro com «Tentar novamente» e recupera', async () => {
    let calls = 0;
    openAdmin('/admin/registo', { [`GET ${FIRST}`]: () => (++calls === 1 ? json(500, { detail: 'boom' }) : page(PAGE_1)) });
    const alert = await screen.findByRole('alert', {}, SLOW);
    expect(alert.textContent).toMatch(/Não foi possível carregar o registo/);
    expect(alert.textContent).not.toMatch(/boom|500/);
    fireEvent.click(within(alert).getByRole('button', { name: 'Tentar novamente' }));
    await screen.findByRole('table');
    expect(rowsOf()).toHaveLength(3);
  });

  it('uma resposta fora da forma combinada é um erro, nunca uma lista a meio', async () => {
    openAdmin('/admin/registo', { [`GET ${FIRST}`]: () => page([PAGE_1[0], { id: 'x' }]) });
    expect((await screen.findByRole('alert', {}, SLOW)).textContent).toMatch(/Não foi possível carregar o registo/);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('o limite de pedidos diz quando tentar outra vez', async () => {
    openAdmin('/admin/registo', {
      [`GET ${FIRST}`]: () => new Response(JSON.stringify({ detail: 'x' }), { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '120' } }),
    });
    expect((await screen.findByRole('alert', {}, SLOW)).textContent).toMatch(/2 minutos/);
  });
});

const SEARCH = 'POST /admin/audit/search';
const search = (text: string) => fireEvent.change(screen.getByLabelText('Pesquisar'), { target: { value: text } });
const searchCalls = (calls: { method: string; path: string; body: unknown }[]) =>
  calls.filter((c) => c.method === 'POST' && c.path === '/admin/audit/search');

describe('Registo de ações: pesquisa', () => {
  it('tem uma caixa com etiqueta, sem notas por baixo, sem botão de pesquisar e sem mínimo de letras', async () => {
    const { calls } = await openPage();
    const box = screen.getByLabelText('Pesquisar') as HTMLInputElement;
    expect(box.getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByText(/Por campo|à medida que escreves/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pesquisar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Limpar pesquisa' })).toBeNull();
    search('a');
    expect(screen.getByRole('button', { name: 'Limpar pesquisa' })).toBeTruthy();
    await waitFor(() => expect(searchCalls(calls)).toHaveLength(1));
    expect(searchCalls(calls)[0].body).toEqual({ q: 'a', limit: 50 });
  });

  it('várias letras seguidas fazem um só pedido, com o texto final', async () => {
    const { calls } = await openPage({ [SEARCH]: () => page([PAGE_1[1]]) });
    for (const text of ['t', 'to', 'tom', 'toma']) search(text);
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 400));
    expect(searchCalls(calls).map((c) => c.body)).toEqual([{ q: 'toma', limit: 50 }]);
  });

  it('enquanto chega a pesquisa nova, a lista anterior fica esbatida e marcada como a atualizar', async () => {
    let release: (r: Response) => void = () => {};
    const { calls } = await openPage({
      [SEARCH]: (init) => {
        const { q } = JSON.parse(String(init?.body));
        return q === 'lenta' ? new Promise<Response>((resolve) => (release = resolve)) : page([PAGE_1[1]]);
      },
    });
    search('rapida');
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    search('lenta');
    expect(await screen.findByText('A atualizar a lista…')).toBeTruthy();
    expect(rowsOf()).toHaveLength(1); // a anterior continua à vista
    expect(screen.queryByRole('button', { name: 'Carregar mais' })).toBeNull();
    // O aviso aparece logo, mas o pedido só sai depois da pausa da pesquisa: sem esperar por ele,
    // `release` ainda era o vazio e a resposta nunca chegava (o teste falhava quando a máquina estava lenta).
    await waitFor(() => expect(searchCalls(calls).some((c) => (c.body as { q: string }).q === 'lenta')).toBe(true));
    release(page([PAGE_1[0], PAGE_1[2]]));
    await waitFor(() => expect(rowsOf()).toHaveLength(2));
    expect(screen.queryByText('A atualizar a lista…')).toBeNull();
  });

  it('pesquisa por POST com o texto no corpo (nunca no URL) e mostra só o que acertou', async () => {
    const { calls } = await openPage({ [SEARCH]: () => page([PAGE_1[2]]) });
    search('  vps  ');
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    expect(within(rowsOf()[0]).getByText('Comando da VPS')).toBeTruthy();
    expect(searchCalls(calls)[0].body).toEqual({ q: 'vps', limit: 50 });
    expect(calls.every((c) => !c.path.includes('vps'))).toBe(true);
    expect(screen.getByText(/Resultados para «vps»: 1 ação carregada\./)).toBeTruthy();
  });

  it('uma data também é um texto escrito: vai no corpo', async () => {
    const { calls } = await openPage({ [SEARCH]: () => page([PAGE_1[0]]) });
    search('05/12/2026');
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    expect(searchCalls(calls)[0].body).toMatchObject({ q: '05/12/2026' });
    expect(calls.every((c) => !c.path.includes('2026'))).toBe(true);
  });

  it('Enter na caixa não recarrega a página', async () => {
    await openPage({ [SEARCH]: () => page([PAGE_1[1]]) });
    const form = screen.getByLabelText('Pesquisar').closest('form')!;
    expect(fireEvent.submit(form)).toBe(false); // o evento foi cancelado
  });

  it('voltar a um texto já pesquisado responde da memória, e «Atualizar» pede tudo outra vez', async () => {
    const { calls } = await openPage({ [SEARCH]: (init) => page([JSON.parse(String(init?.body)).q === 'vps' ? PAGE_1[2] : PAGE_1[1]]) });
    search('vps');
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    search('tomas');
    await waitFor(() => expect(searchCalls(calls)).toHaveLength(2));
    search('vps');
    await waitFor(() => expect(within(rowsOf()[0]).getByText('Comando da VPS')).toBeTruthy());
    await new Promise((r) => setTimeout(r, 400));
    expect(searchCalls(calls)).toHaveLength(2); // o segundo «vps» veio da memória
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));
    await waitFor(() => expect(searchCalls(calls)).toHaveLength(3));
  });

  it('junta a pesquisa aos filtros', async () => {
    const { calls } = await openPage({
      [SEARCH]: () => page([PAGE_1[1]]),
    });
    fireEvent.change(screen.getByLabelText('Ação'), { target: { value: 'access.grant' } });
    fireEvent.change(screen.getByLabelText('Feito por'), { target: { value: '8' } });
    await waitFor(() => expect(calls.some((c) => c.path === `${FIRST}&action=access.grant&actor_user_id=8`)).toBe(true));
    search('maria');
    await waitFor(() => expect(searchCalls(calls)).toHaveLength(1));
    expect(searchCalls(calls)[0].body).toEqual({ q: 'maria', limit: 50, action: 'access.grant', actor_user_id: 8 });
  });

  it('«carregar mais» continua a pesquisa com o `before_id`', async () => {
    const { calls } = await openPage({
      [SEARCH]: (init) => {
        const body = JSON.parse(String(init?.body));
        return body.before_id ? page([entry(1)], null) : page([PAGE_1[0], PAGE_1[1]], 4);
      },
    });
    search('maria');
    await waitFor(() => expect(rowsOf()).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    await waitFor(() => expect(rowsOf()).toHaveLength(3));
    expect(searchCalls(calls).map((c) => c.body)).toEqual([
      { q: 'maria', limit: 50 },
      { q: 'maria', limit: 50, before_id: 4 },
    ]);
    expect(screen.queryByRole('button', { name: 'Carregar mais' })).toBeNull();
  });

  it('sem resultados diz o que se procurou', async () => {
    await openPage({ [SEARCH]: () => page([]) });
    search('zzz');
    expect(await screen.findByText('Nenhuma ação encontrada para «zzz».')).toBeTruthy();
  });

  it('«Limpar pesquisa» volta à lista inteira e leva o foco para a caixa', async () => {
    await openPage({ [SEARCH]: () => page([PAGE_1[2]]) });
    search('vps');
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Limpar pesquisa' }));
    await waitFor(() => expect(rowsOf()).toHaveLength(3));
    expect((screen.getByLabelText('Pesquisar') as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(screen.getByLabelText('Pesquisar'));
    expect(screen.queryByRole('button', { name: 'Limpar pesquisa' })).toBeNull();
    expect(screen.queryByText(/Resultados para/)).toBeNull();
  });

  it('um texto sem nada pesquisável diz o que escrever', async () => {
    await openPage({ [SEARCH]: () => json(422, { detail: { code: 'query_invalid', message: 'x' } }) });
    search('!!');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/pelo menos uma letra ou um número, e no máximo 8 termos/);
    expect(alert.textContent).toMatch(/Não foi possível pesquisar o registo/);
  });

  it('um campo que não existe diz que campos há', async () => {
    await openPage({ [SEARCH]: () => json(422, { detail: { code: 'query_field_unknown', message: 'x' } }) });
    search('foo=bar');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Usa data=, hora=, quem=, para=, acao= ou detalhe=/);
  });

  it('uma pesquisa que demora demasiado diz para pedir menos', async () => {
    await openPage({ [SEARCH]: () => json(503, { detail: { code: 'search_too_slow', message: 'x' } }) });
    search('muitas palavras');
    expect((await screen.findByRole('alert')).textContent).toMatch(/demorou demasiado.*menos palavras/);
  });

  it('o limite de pesquisas diz quando tentar outra vez', async () => {
    await openPage({
      [SEARCH]: () => new Response(JSON.stringify({ detail: 'x' }), { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '120' } }),
    });
    search('maria');
    expect((await screen.findByRole('alert')).textContent).toMatch(/2 minutos/);
  });

  it('a resposta atrasada de uma pesquisa antiga não se sobrepõe à atual', async () => {
    let releaseOld: (r: Response) => void = () => {};
    await openPage({
      [SEARCH]: (init) => {
        const body = JSON.parse(String(init?.body));
        return body.q === 'velha' ? new Promise<Response>((resolve) => (releaseOld = resolve)) : page([PAGE_1[0]]);
      },
    });
    search('velha');
    search('nova');
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    releaseOld(page([PAGE_1[1], PAGE_1[2]]));
    await new Promise((r) => setTimeout(r, 30));
    expect(rowsOf()).toHaveLength(1);
    expect(screen.getByText(/Resultados para «nova»/)).toBeTruthy();
  });

  it('o HTML escrito na pesquisa aparece como texto', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    const { container } = await openPage({ [SEARCH]: () => page([]) });
    search(evil);
    expect(await screen.findByText(/Nenhuma ação encontrada para/)).toBeTruthy();
    expect(container.querySelector('img[onerror]')).toBeNull();
  });

  it('a pesquisa não tem violações do axe (com resultados e sem resultados)', async () => {
    const { container } = await openPage({ [SEARCH]: () => page([]) });
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
    search('zzz');
    await screen.findByText('Nenhuma ação encontrada para «zzz».');
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});

describe('Registo de ações: permissão e acessibilidade', () => {
  it('quem não tem `audit.read` vê «Sem permissão» e nunca pede o registo', async () => {
    const { calls } = openAdmin('/admin/registo', { 'GET /admin/me': meWith(['access.manage'], ['mesa']) });
    await screen.findByRole('heading', { level: 1, name: 'Sem permissão para esta página' }, SLOW);
    expect(calls.some((c) => c.path.startsWith('/admin/audit'))).toBe(false);
  });

  it('só quem tem `audit.read` vê o item no menu', async () => {
    openAdmin('/admin/registo', { [`GET ${FIRST}`]: () => page(PAGE_1) });
    await screen.findByRole('table', {}, SLOW);
    expect(within(screen.getByRole('navigation', { name: 'Painel' })).getByRole('link', { name: 'Registo de ações' })).toBeTruthy();
  });

  it('um só h1 e zero violações do axe (lista, vazio e erro)', async () => {
    const { container } = await openPage({ [`GET ${FIRST}`]: () => page(PAGE_1, 3) });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
  });

  it('a tabela mantém a semântica (cabeçalhos de coluna e a data como cabeçalho da linha)', async () => {
    await openPage();
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Quando', 'Quem', 'O que foi feito']);
    expect(within(table).getAllByRole('rowheader')).toHaveLength(3);
  });
});
