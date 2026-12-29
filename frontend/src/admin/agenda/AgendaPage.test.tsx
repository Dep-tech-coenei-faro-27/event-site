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

const row = (id: number, title: string, over: Record<string, unknown> = {}) => ({
  id,
  day: 'sexta',
  start: '10:00',
  end: '11:00',
  title,
  kind: 'Palestra',
  category: 'palestras',
  location: null,
  speaker: null,
  company: null,
  announce: null,
  paid: false,
  hidden: false,
  image_url: null,
  updated_at: '2026-12-26T05:00:00Z',
  ...over,
});

const webp = (size = 100) => new File([new Uint8Array(size)], 'a.webp', { type: 'image/webp' });

const page = (items: ReturnType<typeof row>[], routes: Record<string, Handler> = {}) =>
  openAdmin('/admin/agenda', {
    'GET /admin/me': meWith(['content.agenda']),
    'GET /admin/content/agenda': () => json(200, { items, max_bytes: 512000, max_side: 2000 }),
    ...routes,
  });

const find = (name: string) => screen.findByRole('button', { name }, SLOW);
const type = (dialog: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
const pick = (dialog: HTMLElement, label: string, option: string) => {
  fireEvent.click(within(dialog).getByRole('combobox', { name: label }));
  fireEvent.click(within(dialog).getByRole('option', { name: option }));
};
const save = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), SLOW);

describe('AgendaPage', () => {
  it('mostra os quatro dias, também os vazios, com a hora e o que se sabe de cada atividade', async () => {
    page([
      row(1, 'Abertura', { location: 'Auditório 1', speaker: 'Ana' }),
      row(2, 'Rally', { day: 'sabado', start: '21:30', end: null, kind: 'Noite', category: 'encontro', paid: true, hidden: true }),
    ]);

    await find('Alterar: Abertura, Sexta-feira 10:00');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Quinta-feira 1 de abril 0 atividades',
      'Sexta-feira 2 de abril 1 atividade',
      'Sábado 3 de abril 1 atividade',
      'Domingo 4 de abril 0 atividades',
    ]);
    expect(screen.getByText('10:00 – 11:00')).toBeTruthy();
    expect(screen.getByText('Palestra · Auditório 1 · Ana')).toBeTruthy();
    expect(screen.getByText('Noite · Paga · Escondida')).toBeTruthy();
    expect(screen.getByText('21:30')).toBeTruthy();
    expect((await axe(document.body, AXE)).violations).toEqual([]);
  });

  it('filtra por dia, e uma atividade nova vem com o dia que se está a ver', async () => {
    let sent: FormData | undefined;
    page([row(1, 'Abertura'), row(2, 'Rally', { day: 'sabado' })], {
      'POST /admin/content/agenda': (init) => {
        sent = init?.body as FormData;
        return json(201, row(3, 'Novo', { day: String(sent.get('day')) }));
      },
    });
    const headings = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.querySelector('strong')?.textContent);

    fireEvent.click(await find('SÁBADO 3 Abr'));
    expect(headings()).toEqual(['Sábado']);
    expect(screen.queryByText('Abertura')).toBeNull();
    expect((await find('SÁBADO 3 Abr')).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(await find('Adicionar atividade'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('combobox', { name: 'Dia' }).textContent).toContain('Sábado');

    // Guardada noutro dia: o filtro passa para ele, para não desaparecer da vista.
    pick(dialog, 'Dia', 'Domingo, 4 de abril');
    type(dialog, 'Título', 'Novo');
    type(dialog, 'Início', '10:00');
    type(dialog, 'Tipo', 'Teste');
    save(dialog);
    await closed();
    expect(sent?.get('day')).toBe('domingo');
    // O router muda o endereço numa transição, que pode chegar depois de o diálogo fechar.
    await waitFor(() => expect(headings()).toEqual(['Domingo']), SLOW);

    fireEvent.click(await find('TODOS 4 dias'));
    expect(headings()).toEqual(['Quinta-feira', 'Sexta-feira', 'Sábado', 'Domingo']);
    expect((await axe(document.body, AXE)).violations).toEqual([]);
  });

  it('adiciona uma atividade com orador e fotografia', async () => {
    const view = page([], { 'POST /admin/content/agenda': () => json(201, row(9, 'React')) });

    fireEvent.click(await find('Adicionar atividade'));
    const dialog = screen.getByRole('dialog');
    type(dialog, 'Título', ' React ');
    pick(dialog, 'Dia', 'Sábado, 3 de abril');
    type(dialog, 'Início', '9:00');
    type(dialog, 'Fim (opcional)', '10:30');
    type(dialog, 'Tipo', 'Workshop');
    pick(dialog, 'Cartão', 'Workshop');
    type(dialog, 'Orador (opcional)', 'Ana Silva');
    type(dialog, 'Organização (opcional)', 'Empresa X');
    fireEvent.change(within(dialog).getByLabelText('Fotografia do orador (opcional)'), { target: { files: [webp()] } });
    expect((await axe(document.body, AXE)).violations).toEqual([]);
    save(dialog);

    await closed();
    const body = view.calls.find((call) => call.method === 'POST')!.body as FormData;
    const sent = Object.fromEntries([...body.entries()].map(([name, value]) => [name, value instanceof File ? value.name : value]));
    expect(sent).toEqual({
      title: 'React',
      day: 'sabado',
      start: '9:00',
      end: '10:30',
      kind: 'Workshop',
      category: 'workshops',
      speaker: 'Ana Silva',
      company: 'Empresa X',
      paid: 'false',
      hidden: 'false',
      image: 'a.webp',
    });
    expect(screen.getByText('Guardado. Já aparece no site.')).toBeTruthy();
  });

  it('um momento não tem orador e a imagem é a da atividade', async () => {
    page([]);

    fireEvent.click(await find('Adicionar atividade'));
    const dialog = screen.getByRole('dialog');

    expect(within(dialog).queryByLabelText('Orador (opcional)')).toBeNull();
    expect(within(dialog).getByLabelText('Imagem da atividade (opcional)')).toBeTruthy();
    pick(dialog, 'Cartão', 'Palestra');
    expect(within(dialog).getByLabelText('Texto enquanto não há orador (opcional)')).toBeTruthy();
    expect(within(dialog).queryByLabelText('Organização (opcional)')).toBeNull();
  });

  it('não envia sem título, hora ou tipo, nem uma imagem que não é WebP', async () => {
    const view = page([]);

    fireEvent.click(await find('Adicionar atividade'));
    const dialog = screen.getByRole('dialog');
    const alert = () => within(dialog).getByRole('alert').textContent;
    save(dialog);
    expect(alert()).toBe('Escreve o título.');
    type(dialog, 'Título', 'React');
    type(dialog, 'Início', '25:00');
    save(dialog);
    expect(alert()).toBe('Escreve a hora de início como 14:30.');
    type(dialog, 'Início', '14:30');
    type(dialog, 'Fim (opcional)', '15h');
    save(dialog);
    expect(alert()).toBe('Escreve a hora de fim como 14:30.');
    type(dialog, 'Fim (opcional)', '');
    save(dialog);
    expect(alert()).toBe('Escreve o tipo.');
    type(dialog, 'Tipo', 'Noite');
    fireEvent.change(within(dialog).getByLabelText('Imagem da atividade (opcional)'), {
      target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] },
    });
    save(dialog);
    expect(alert()).toBe('A imagem tem de ser WebP.');
    expect(countCalls(view.calls, 'POST /admin/content/agenda')).toBe(0);
  });

  it('o ícone só se escolhe quando não há fotografia; a silhueta só nos cartões com orador', async () => {
    const view = page([row(2, 'Abertura', { category: 'encontro', icon: 'meal', image_url: '/api/content/media/a.webp' })], {
      'PUT /admin/content/agenda/2': () => json(200, row(2, 'Abertura')),
    });

    fireEvent.click(await find('Alterar: Abertura, Sexta-feira 10:00'));
    const dialog = screen.getByRole('dialog');
    const picker = () => within(dialog).queryByRole('group', { name: 'Placeholder (Sem foto)' });
    const chosen = () => within(picker()!).getAllByRole<HTMLInputElement>('radio').find((radio) => radio.checked)?.value;

    expect(picker()).toBeNull();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Tirar a imagem atual' }));
    expect(chosen()).toBe('meal');
    expect(within(dialog).queryByRole('radio', { name: 'Silhueta' })).toBeNull();
    pick(dialog, 'Cartão', 'Palestra');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Silhueta' }));
    pick(dialog, 'Cartão', 'Momento (refeição, noite, convívio)');
    expect(chosen()).toBe('activity');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Troféu' }));
    expect((await axe(document.body, AXE)).violations).toEqual([]);
    save(dialog);

    await closed();
    const body = view.calls.find((call) => call.method === 'PUT')!.body as FormData;
    expect(body.get('icon')).toBe('trophy');
  });

  it('escolher uma fotografia esconde o ícone', async () => {
    page([]);

    fireEvent.click(await find('Adicionar atividade'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: 'Ecrã' }).checked).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Imagem da atividade (opcional)'), { target: { files: [webp()] } });
    expect(within(dialog).queryByRole('radio', { name: 'Ecrã' })).toBeNull();
  });

  it('altera: o que se apaga deixa de ir, e a recusa do servidor fica no diálogo', async () => {
    const view = page([row(2, 'Abertura', { location: 'Sala 1', image_url: '/api/content/media/a.webp' })], {
      'PUT /admin/content/agenda/2': () => json(422, { detail: { code: 'agenda_end_invalid', message: 'x' } }),
    });

    fireEvent.click(await find('Alterar: Abertura, Sexta-feira 10:00'));
    const dialog = screen.getByRole('dialog');
    type(dialog, 'Local (opcional)', '');
    type(dialog, 'Fim (opcional)', '09:00');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Tirar a imagem atual' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Esconder do site' }));
    save(dialog);

    await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toMatch(/O fim tem de ser depois/), SLOW);
    const body = view.calls.find((call) => call.method === 'PUT')!.body as FormData;
    expect([body.has('location'), body.has('image'), body.get('remove_image'), body.get('hidden'), body.get('end')]).toEqual([
      false,
      false,
      'true',
      'true',
      '09:00',
    ]);
  });

  it('pede confirmação para remover', async () => {
    const view = page([row(2, 'Abertura')], { 'DELETE /admin/content/agenda/2': () => new Response(null, { status: 204 }) });

    fireEvent.click(await find('Remover: Abertura, Sexta-feira 10:00'));
    expect(countCalls(view.calls, 'DELETE /admin/content/agenda/2')).toBe(0);
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Abertura (Sexta-feira, 2 de abril, 10:00) deixa de aparecer no site.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remover' }));

    await waitFor(() => expect(screen.getByText('Atividade removida.')).toBeTruthy(), SLOW);
  });

  it('sem a permissão não há página nem pedidos', async () => {
    const view = openAdmin('/admin/agenda', { 'GET /admin/me': meWith(['content.site']) });

    await waitFor(() => expect(countCalls(view.calls, 'GET /admin/me')).toBeGreaterThan(0), SLOW);
    expect(screen.queryByRole('button', { name: 'Adicionar atividade' })).toBeNull();
    expect(countCalls(view.calls, 'GET /admin/content/agenda')).toBe(0);
  });
});
