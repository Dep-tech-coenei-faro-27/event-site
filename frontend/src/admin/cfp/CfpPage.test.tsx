// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { countCalls, json, type Handler } from '../../test/adminApiStub';
import { SLOW, meWith, openAdmin } from '../../test/adminRender';

beforeEach(() => {
  // Só o relógio: os temporizadores continuam os verdadeiros.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };

const setting = (key: string, fallback: string | null): Record<string, unknown> & { key: string } => ({
  key,
  label: `Call for Papers: ${key}`,
  kind: 'datetime',
  value: fallback,
  source: 'default',
  fallback,
  minimum: '2026-01-01T00:00:00Z',
  maximum: '2027-12-31T23:59:59Z',
  nullable: fallback === null,
  can_write: true,
  updated_at: null,
  updated_by_user_id: null,
});

const changed = (value: string) => ({ value, source: 'database', updated_at: '2026-12-20T15:03:00Z', updated_by_user_id: 4 });

const DEFAULTS = [
  setting('cfp_opens_at', '2027-01-01T00:00:00Z'),
  setting('cfp_closes_at', '2027-01-31T23:59:59Z'),
  setting('cfp_notification_at', null),
  setting('cfp_camera_ready_at', null),
  setting('cfp_registration_at', null),
];
/** Uma definição de outra área, que o ecrã ignora. */
const OTHER = { key: 'sales_open', kind: 'bool', value: true };

const withChanges = (changes: Record<string, Record<string, unknown>>) =>
  DEFAULTS.map((item) => ({ ...item, ...changes[item.key] }));

const failure = (status: number, code: string) => json(status, { detail: { code, message: 'texto do servidor que nunca se mostra' } });

/** Um servidor com memória: guarda o que se escreve e repõe o que se apaga. */
function server(changes: Record<string, Record<string, unknown>> = {}): Record<string, Handler> {
  const current = withChanges(changes);
  const routes: Record<string, Handler> = {
    'GET /admin/settings': () => json(200, [OTHER, ...current]),
    'GET /admin/cfp/committee': () => json(200, []),
  };
  DEFAULTS.forEach((base, index) => {
    routes[`GET /admin/settings/${base.key}`] = () => json(200, current[index]);
    routes[`PUT /admin/settings/${base.key}`] = (init) => {
      const { value } = JSON.parse(String(init?.body)) as { value: string };
      current[index] = { ...base, ...changed(value) };
      return json(200, current[index]);
    };
    routes[`DELETE /admin/settings/${base.key}`] = () => {
      current[index] = { ...base };
      return json(200, current[index]);
    };
  });
  return routes;
}

async function openPage(routes: Record<string, Handler | Response> = {}, changes: Record<string, Record<string, unknown>> = {}) {
  const view = openAdmin('/admin/call-for-papers', {
    'GET /admin/me': meWith(['content.cfp'], ['mesa']),
    ...server(changes),
    ...routes,
  });
  await screen.findByRole('heading', { level: 1, name: 'Call for Papers' }, SLOW);
  await screen.findByRole('heading', { name: 'Datas' });
  return view;
}

const row = (label: string) => screen.getByText(label, { selector: 'strong' }).closest('li')!;
const openDialog = async (button: string) => {
  fireEvent.click(screen.getByRole('button', { name: button }));
  return screen.findByRole('dialog');
};
const choose = (box: HTMLElement, value: string) =>
  fireEvent.change(within(box).getByLabelText('Nova data e hora (Lisboa)'), { target: { value } });
const save = (box: HTMLElement) => fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
const writes = (calls: { method: string; path: string }[]) =>
  calls.filter((c) => c.path.startsWith('/admin/settings') && c.method !== 'GET');

describe('Call for Papers: o que se vê', () => {
  it('mostra o estado de hoje, as cinco datas em hora de Lisboa e o que não se muda aqui', async () => {
    await openPage();
    expect(screen.getByText('Por abrir')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'As submissões abrem a 01/01/2027, 00:00' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver a página' }).getAttribute('href')).toBe('/call-for-papers');
    expect(within(row('Prazo das submissões')).getByText('31/01/2027, 23:59')).toBeTruthy();
    expect(within(row('Resposta aos autores')).getByText('Por anunciar')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Alterar: Abertura das submissões' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Definir: Resposta aos autores' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Repor/ })).toBeNull();
    expect(screen.getByRole('heading', { name: 'O que ainda não se muda aqui' })).toBeTruthy();
  });

  it.each([
    ['2027-01-15T12:00:00Z', 'Abertas', 'As submissões fecham a 31/01/2027, 23:59'],
    ['2027-01-31T23:59:59Z', 'Abertas', 'As submissões fecham a 31/01/2027, 23:59'],
    ['2027-02-01T00:00:00Z', 'Fechadas', 'O prazo terminou a 31/01/2027, 23:59'],
  ])('a %s está «%s»', async (now, badge, title) => {
    vi.setSystemTime(new Date(now));
    await openPage();
    expect(screen.getByText(badge)).toBeTruthy();
    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
  });

  it('uma data alterada no painel diz quando, sem dizer quem, e pode repor-se', async () => {
    await openPage({}, { cfp_notification_at: changed('2027-04-10T11:00:00Z') });
    const line = row('Resposta aos autores');
    expect(within(line).getByText('10/04/2027, 12:00')).toBeTruthy(); // verão: UTC+1
    expect(within(line).getByText('Alterada no painel a 20/12/2026, 15:03')).toBeTruthy();
    expect(within(line).getByRole('button', { name: 'Repor: Resposta aos autores' })).toBeTruthy();
  });

  it('sem permissão de escrita não há botões', async () => {
    const readOnly = DEFAULTS.map((item) => ({ ...item, can_write: false }));
    await openPage({ 'GET /admin/settings': () => json(200, readOnly) });
    expect(screen.queryByRole('button', { name: /Alterar|Definir|Repor/ })).toBeNull();
  });

  it('avisa se o que está guardado tem o prazo antes da abertura', async () => {
    await openPage({}, { cfp_opens_at: changed('2027-03-01T00:00:00Z') });
    expect(screen.getByRole('alert').textContent).toContain('O prazo está antes da abertura');
  });

  it.each([
    ['o que não é uma lista', { key: 'cfp_opens_at' }],
    ['uma data que falta', DEFAULTS.slice(0, 4)],
    ['uma data estragada', withChanges({ cfp_closes_at: { value: 'amanhã' } })],
    ['um prazo vazio', withChanges({ cfp_closes_at: { value: null } })],
  ])('recusa %s e oferece tentar outra vez', async (_name, body) => {
    openAdmin('/admin/call-for-papers', {
      'GET /admin/me': meWith(['content.cfp'], ['mesa']),
      'GET /admin/settings': () => json(200, body),
    });
    expect(await screen.findByRole('heading', { name: 'Não foi possível carregar as datas.' }, SLOW)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Datas' })).toBeNull();
  });

  it('erro do servidor ao carregar: tentar outra vez volta a pedir', async () => {
    let fail = true;
    openAdmin('/admin/call-for-papers', {
      'GET /admin/me': meWith(['content.cfp'], ['mesa']),
      'GET /admin/settings': () => (fail ? json(500, {}) : json(200, DEFAULTS)),
    });
    await screen.findByRole('heading', { name: 'Não foi possível carregar as datas.' }, SLOW);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByRole('heading', { name: 'Datas' })).toBeTruthy();
  });

  it('está no menu; sem a permissão não aparece nem pede as datas', async () => {
    await openPage();
    expect(within(screen.getByRole('navigation', { name: 'Painel' })).getByRole('link', { name: 'Call for Papers' })).toBeTruthy();
    cleanup();
    const other = openAdmin('/admin/call-for-papers', { 'GET /admin/me': meWith(['seats.read'], ['mesa']), ...server() });
    await screen.findByRole('heading', { level: 1, name: 'Sem permissão para esta página' }, SLOW);
    expect(screen.queryByRole('link', { name: 'Call for Papers' })).toBeNull();
    expect(other.calls.some((c) => c.path.startsWith('/admin/settings'))).toBe(false);
  });
});

describe('Call for Papers: guardar', () => {
  it('o prazo guarda-se com 59 segundos, em UTC, e avisa do CMT', async () => {
    const { calls } = await openPage();
    const box = await openDialog('Alterar: Prazo das submissões');
    expect(within(box).getByText(/Microsoft CMT/)).toBeTruthy();
    expect((within(box).getByLabelText('Nova data e hora (Lisboa)') as HTMLInputElement).value).toBe('2027-01-31T23:59');
    choose(box, '2027-02-14T23:59');
    save(box);
    expect(await screen.findByText('Data guardada. Aparece no site em poucos segundos.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.path).toBe('/admin/settings/cfp_closes_at');
    expect(put?.body).toEqual({ value: '2027-02-14T23:59:59Z' });
    expect(put?.headers['X-Admin-Request']).toBe('1');
    expect(within(row('Prazo das submissões')).getByText('14/02/2027, 23:59')).toBeTruthy();
  });

  it('as outras datas guardam-se com 00 segundos, com a hora de verão descontada', async () => {
    const { calls } = await openPage();
    const box = await openDialog('Definir: Versão final (camera-ready)');
    expect(within(box).queryByText(/Microsoft CMT/)).toBeNull();
    choose(box, '2027-04-01T18:00');
    save(box);
    await screen.findByText(/Data guardada/);
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ value: '2027-04-01T17:00:00Z' });
    expect(screen.getByRole('button', { name: 'Alterar: Versão final (camera-ready)' })).toBeTruthy();
  });

  it.each([
    ['', 'Escolhe o dia e a hora.'],
    ['2027-03-28T01:30', /Essa hora não existe/],
    ['2028-01-01T10:00', /Escolhe uma data entre/],
    ['20277-01-01T10:00', /Escolhe uma data entre/],
  ])('não envia «%s»', async (value, message) => {
    const { calls } = await openPage();
    const box = await openDialog('Definir: Resposta aos autores');
    choose(box, value);
    save(box);
    expect(within(box).getByRole('alert').textContent).toMatch(message);
    expect(writes(calls)).toHaveLength(0);
  });

  it.each([
    ['Alterar: Prazo das submissões', '2026-12-31T10:00', /O prazo tem de ser depois da abertura/],
    ['Alterar: Abertura das submissões', '2027-02-01T00:00', /A abertura tem de ser antes do prazo/],
  ])('%s: o prazo fica sempre depois da abertura', async (button, value, message) => {
    const { calls } = await openPage();
    const box = await openDialog(button);
    choose(box, value);
    save(box);
    expect((await within(box).findByRole('alert')).textContent).toMatch(message);
    expect(writes(calls)).toHaveLength(0);
  });

  it('compara com o que está guardado agora, não com o que estava ao abrir a página', async () => {
    const moved = withChanges({ cfp_opens_at: changed('2027-01-20T00:00:00Z') });
    const { calls } = await openPage({ 'GET /admin/settings/cfp_opens_at': () => json(200, moved[0]) });
    const box = await openDialog('Alterar: Prazo das submissões');
    choose(box, '2027-01-10T23:59');
    save(box);
    expect((await within(box).findByRole('alert')).textContent).toMatch(/depois da abertura \(20\/01\/2027, 00:00\)/);
    expect(writes(calls)).toHaveLength(0);
  });

  it.each([
    [() => failure(422, 'invalid_value'), 'Esse valor não é válido.'],
    [() => failure(403, 'forbidden'), 'Não tens permissão para fazer isto.'],
    [() => json(500, {}), 'Não foi possível concluir. Tenta novamente.'],
    [() => Promise.reject(new TypeError('sem rede')), 'Não foi possível guardar. Verifica a ligação e tenta novamente.'],
  ])('o erro do servidor fica no diálogo (%#)', async (handler, message) => {
    await openPage({ 'PUT /admin/settings/cfp_notification_at': handler as Handler });
    const box = await openDialog('Definir: Resposta aos autores');
    choose(box, '2027-03-01T12:00');
    save(box);
    expect((await within(box).findByRole('alert')).textContent).toBe(message);
    expect(screen.queryByText(/Data guardada/)).toBeNull();
    expect(screen.queryByText(/texto do servidor/)).toBeNull();
    expect(within(row('Resposta aos autores')).getByText('Por anunciar')).toBeTruthy();
  });

  it('quem perde a permissão com o diálogo do prazo aberto vê «Sem permissão», não um erro de ligação', async () => {
    let allowed = true;
    const { calls } = await openPage({
      'GET /admin/me': () => meWith(allowed ? ['content.cfp'] : ['seats.read'], ['mesa']),
      'GET /admin/settings/cfp_opens_at': () => json(403, { detail: 'You do not have permission for this setting.' }),
    });
    const box = await openDialog('Alterar: Prazo das submissões');
    choose(box, '2027-02-14T23:59');
    allowed = false;
    save(box);
    expect(await screen.findByRole('heading', { level: 1, name: 'Sem permissão para esta página' })).toBeTruthy();
    expect(writes(calls)).toHaveLength(0);
  });

  it('a ordem recusada pelo servidor diz qual é a ordem', async () => {
    await openPage({ 'PUT /admin/settings/cfp_notification_at': () => failure(422, 'dates_out_of_order') });
    const box = await openDialog('Definir: Resposta aos autores');
    choose(box, '2027-01-10T12:00');
    save(box);
    expect((await within(box).findByRole('alert')).textContent).toBe(
      'As datas têm de seguir a ordem: abertura, prazo, resposta aos autores, versão final.',
    );
  });

  it.each(['Alterar: Prazo das submissões', 'Definir: Versão final (camera-ready)', 'Definir: Inscrição dos autores'])(
    '%s: avisa se o dia não conta inteiro, sem impedir',
    async (button) => {
      const { calls } = await openPage();
      const box = await openDialog(button);
      choose(box, '2027-02-15T00:00');
      expect(within(box).getByText(/Para o dia contar inteiro, usa 23:59/)).toBeTruthy();
      choose(box, '2027-02-15T23:59');
      expect(within(box).queryByText(/Para o dia contar inteiro/)).toBeNull();
      choose(box, '2027-02-15T12:00');
      save(box);
      await screen.findByText(/Data guardada/);
      expect(writes(calls)).toHaveLength(1);
    },
  );

  it.each(['Alterar: Abertura das submissões', 'Definir: Resposta aos autores'])('%s: não é um prazo, não avisa', async (button) => {
    await openPage();
    const box = await openDialog(button);
    choose(box, '2027-01-10T12:00');
    expect(within(box).queryByText(/Para o dia contar inteiro/)).toBeNull();
  });

  it.each(['Alterar: Prazo das submissões', 'Repor: Prazo das submissões'])(
    '«%s»: Escape fecha e devolve o foco ao botão',
    async (name) => {
      const { calls } = await openPage({}, { cfp_closes_at: changed('2027-02-14T23:59:59Z') });
      const button = screen.getByRole('button', { name });
      button.focus();
      const box = await openDialog(name);
      fireEvent.keyDown(document.activeElement ?? box, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(button);
      expect(writes(calls)).toHaveLength(0);
    },
  );

  it('cancelar não envia nada', async () => {
    const { calls } = await openPage();
    const box = await openDialog('Definir: Inscrição dos autores');
    fireEvent.click(within(box).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(calls)).toHaveLength(0);
  });
});

describe('Call for Papers: repor', () => {
  it('mostra o que volta a ficar, apaga e passa o foco para a linha', async () => {
    const { calls } = await openPage({}, { cfp_closes_at: changed('2027-02-14T23:59:59Z') });
    const box = await openDialog('Repor: Prazo das submissões');
    expect(within(box).getByText('Hoje está: 14/02/2027, 23:59')).toBeTruthy();
    expect(within(box).getByText('Volta a ficar: 31/01/2027, 23:59')).toBeTruthy();
    expect(within(box).getByText(/Microsoft CMT/)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Repor' }));
    expect(await screen.findByText('Data reposta.')).toBeTruthy();
    expect(countCalls(calls, 'DELETE /admin/settings/cfp_closes_at')).toBe(1);
    expect(within(row('Prazo das submissões')).getByText('31/01/2027, 23:59')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Repor/ })).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Alterar: Prazo das submissões' })),
    );
  });

  it('uma data opcional volta a «Por anunciar»', async () => {
    await openPage({}, { cfp_registration_at: changed('2027-03-01T12:00:00Z') });
    const box = await openDialog('Repor: Inscrição dos autores');
    expect(within(box).getByText('Volta a ficar: Por anunciar')).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Repor' }));
    await screen.findByText('Data reposta.');
    expect(screen.getByRole('button', { name: 'Definir: Inscrição dos autores' })).toBeTruthy();
  });

  it('não repõe se isso pusesse o prazo antes da abertura', async () => {
    const { calls } = await openPage(
      {},
      { cfp_opens_at: changed('2027-02-10T00:00:00Z'), cfp_closes_at: changed('2027-03-01T23:59:59Z') },
    );
    const box = await openDialog('Repor: Prazo das submissões');
    fireEvent.click(within(box).getByRole('button', { name: 'Repor' }));
    expect((await within(box).findByRole('alert')).textContent).toMatch(/O prazo tem de ser depois da abertura/);
    expect(writes(calls)).toHaveLength(0);
  });
});

describe('Call for Papers: acessibilidade', () => {
  it('a página e os dois diálogos sem violações do axe, com um só <h1>', async () => {
    const { container } = await openPage({}, { cfp_closes_at: changed('2027-02-14T23:59:59Z') });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);

    let box = await openDialog('Alterar: Prazo das submissões');
    expect((await axe(document.body, AXE)).violations.map((v) => v.id)).toEqual([]);
    fireEvent.click(within(box).getByRole('button', { name: 'Cancelar' }));

    box = await openDialog('Repor: Prazo das submissões');
    expect((await axe(document.body, AXE)).violations.map((v) => v.id)).toEqual([]);
    fireEvent.click(within(box).getByRole('button', { name: 'Cancelar' }));
  });
});
