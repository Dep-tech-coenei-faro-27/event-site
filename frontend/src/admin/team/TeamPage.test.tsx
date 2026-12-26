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
const ORDER = ['direcao', 'marketing', 'atividades', 'tecnologia', 'comercial', 'logistica'];

const row = (id: number, name: string, department = 'tecnologia', image_url: string | null = null, role: string | null = null) => ({
  id,
  name,
  role,
  department,
  image_url,
  updated_at: '2026-12-26T05:00:00Z',
});

const webp = (size = 100) => new File([new Uint8Array(size)], 'a.webp', { type: 'image/webp' });

const page = (items: ReturnType<typeof row>[], routes: Record<string, Handler> = {}) =>
  openAdmin('/admin/equipa', {
    'GET /admin/me': meWith(['content.site']),
    'GET /admin/content/team': () => json(200, { departments: ORDER, items, max_bytes: 512000, max_side: 2000 }),
    ...routes,
  });

const find = (name: string) => screen.findByRole('button', { name }, SLOW);
const countRows = () => [...document.querySelectorAll('.adm-media-row strong')].map((name) => name.textContent);
const noContent = () => new Response(null, { status: 204 });

describe('TeamPage', () => {
  it('mostra os departamentos pela ordem da página, também os vazios, com os botões nos limites', async () => {
    page([row(1, 'Ana', 'direcao', null, 'Presidente'), row(2, 'Rui'), row(3, 'Bia')]);

    await find('Alterar: Ana');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Direção (1)',
      'Marketing (0)',
      'Atividades (0)',
      'Tecnologia (2)',
      'Comercial (0)',
      'Logística (0)',
    ]);
    expect(screen.getByText('Presidente · Sem fotografia')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Subir: departamento Direção' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Descer: departamento Logística' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Subir: Rui' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Descer: Bia' }).hasAttribute('disabled')).toBe(true);
    expect((await axe(document.body, AXE)).violations).toEqual([]);
  });

  it('adiciona uma pessoa com cargo, departamento e fotografia', async () => {
    const view = page([], { 'POST /admin/content/team': () => json(201, row(9, 'Nova')) });

    fireEvent.click(await find('Adicionar pessoa'));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: ' Nova ' } });
    fireEvent.change(within(dialog).getByLabelText('Cargo (opcional)'), { target: { value: 'Diretora' } });
    fireEvent.click(within(dialog).getByRole('combobox', { name: 'Departamento' }));
    fireEvent.click(within(dialog).getByRole('option', { name: 'Comercial' }));
    fireEvent.change(within(dialog).getByLabelText('Fotografia (opcional)'), { target: { files: [webp()] } });
    expect((await axe(document.body, AXE)).violations).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), SLOW);
    const body = view.calls.find((call) => call.method === 'POST')!.body as FormData;
    expect([body.get('name'), body.get('role'), body.get('department'), (body.get('photo') as File).name]).toEqual([
      'Nova',
      'Diretora',
      'comercial',
      'a.webp',
    ]);
    expect(screen.getByText('Guardado. Já aparece no site.')).toBeTruthy();
  });

  it('não envia sem nome nem uma fotografia que não é WebP ou que pesa demais', async () => {
    const view = page([]);

    fireEvent.click(await find('Adicionar pessoa'));
    const dialog = screen.getByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Guardar' });
    const field = within(dialog).getByLabelText('Fotografia (opcional)');
    fireEvent.click(save);
    expect(within(dialog).getByRole('alert').textContent).toBe('Escreve o nome.');

    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: 'Nova' } });
    fireEvent.change(field, { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] } });
    fireEvent.click(save);
    expect(within(dialog).getByRole('alert').textContent).toBe('A fotografia tem de ser WebP.');

    fireEvent.change(field, { target: { files: [webp(512001)] } });
    fireEvent.click(save);
    expect(within(dialog).getByRole('alert').textContent).toBe('A fotografia não pode passar 500 KB.');
    expect(countCalls(view.calls, 'POST /admin/content/team')).toBe(0);
  });

  it('tira a fotografia e o cargo de quem já lá está', async () => {
    const view = page([row(2, 'Ana', 'direcao', '/api/content/media/a.webp', 'Secretária')], {
      'PUT /admin/content/team/2': () => json(200, row(2, 'Ana', 'direcao')),
    });

    fireEvent.click(await find('Alterar: Ana'));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Cargo (opcional)'), { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Tirar a fotografia atual' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), SLOW);
    const body = view.calls.find((call) => call.method === 'PUT')!.body as FormData;
    expect([body.get('name'), body.get('department'), body.has('role'), body.has('photo'), body.get('remove_photo')]).toEqual([
      'Ana',
      'direcao',
      false,
      false,
      'true',
    ]);
  });

  it('manda a ordem nova das pessoas e a dos departamentos', async () => {
    const view = page([row(2, 'Rui'), row(3, 'Bia')], {
      'PUT /admin/content/team/order': noContent,
      'PUT /admin/content/team/departments': noContent,
    });

    fireEvent.click(await find('Subir: Bia'));
    await waitFor(() => expect(screen.getByText('Ordem guardada.')).toBeTruthy(), SLOW);
    fireEvent.click(await find('Descer: departamento Direção'));
    await waitFor(() => expect(countCalls(view.calls, 'PUT /admin/content/team/departments')).toBe(1), SLOW);

    const sent = view.calls.filter((call) => call.method === 'PUT').map((call) => call.body);
    expect(sent).toEqual([
      { department: 'tecnologia', ids: [3, 2] },
      { departments: ['marketing', 'direcao', 'atividades', 'tecnologia', 'comercial', 'logistica'] },
    ]);
  });

  it('pelo teclado, o foco fica no botão; no limite passa para o outro', async () => {
    let items = [row(2, 'Rui'), row(3, 'Bia'), row(4, 'Eva')];
    openAdmin('/admin/equipa', {
      'GET /admin/me': meWith(['content.site']),
      'GET /admin/content/team': () => json(200, { departments: ORDER, items, max_bytes: 512000, max_side: 2000 }),
      'PUT /admin/content/team/order': () => {
        items = items[1].id === 4 ? [items[1], items[0], items[2]] : [items[0], items[2], items[1]];
        return noContent();
      },
    });

    const up = await find('Subir: Eva');
    up.focus();
    fireEvent.click(up);
    await waitFor(() => expect(countRows()).toEqual(['Rui', 'Eva', 'Bia']), SLOW);
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Subir: Eva'), SLOW);

    fireEvent.click(document.activeElement!);
    await waitFor(() => expect(countRows()).toEqual(['Eva', 'Rui', 'Bia']), SLOW);
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Descer: Eva'), SLOW);
  });

  it('pede confirmação para remover', async () => {
    const view = page([row(2, 'Ana')], { 'DELETE /admin/content/team/2': noContent });

    fireEvent.click(await find('Remover: Ana'));
    expect(countCalls(view.calls, 'DELETE /admin/content/team/2')).toBe(0);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remover' }));

    await waitFor(() => expect(screen.getByText('Pessoa removida.')).toBeTruthy(), SLOW);
    expect(countCalls(view.calls, 'DELETE /admin/content/team/2')).toBe(1);
  });

  it('sem a permissão não há página nem pedidos', async () => {
    const view = openAdmin('/admin/equipa', { 'GET /admin/me': meWith(['content.partners']) });

    await waitFor(() => expect(countCalls(view.calls, 'GET /admin/me')).toBeGreaterThan(0), SLOW);
    expect(screen.queryByRole('button', { name: 'Adicionar pessoa' })).toBeNull();
    expect(countCalls(view.calls, 'GET /admin/content/team')).toBe(0);
  });
});
