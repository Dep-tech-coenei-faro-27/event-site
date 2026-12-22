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

interface Person {
  id: number;
  name: string;
  affiliation: string;
  role: string | null;
  section: string;
  updated_at: string;
}

const person = (id: number, name: string, more: Partial<Person> = {}): Person => ({
  id,
  name,
  affiliation: 'University of Algarve',
  role: null,
  section: 'program',
  updated_at: '2026-12-22T05:00:00Z',
  ...more,
});

const PEOPLE = [person(1, 'Olga Exemplo', { section: 'organizing', role: 'General Chair' }), person(2, 'Ana Exemplo')];

const setting = (key: string, value: string | null) => ({
  key,
  value,
  source: 'default',
  fallback: value,
  minimum: '2026-01-01T00:00:00Z',
  maximum: '2027-12-31T23:59:59Z',
  can_write: true,
  updated_at: null,
});

const SETTINGS = [
  setting('cfp_opens_at', '2027-01-01T00:00:00Z'),
  setting('cfp_closes_at', '2027-01-31T23:59:59Z'),
  setting('cfp_notification_at', null),
  setting('cfp_camera_ready_at', null),
  setting('cfp_registration_at', null),
];

/** Um servidor com memória para a comissão. */
function server(start: Person[]): Record<string, Handler> {
  let people = [...start];
  const routes: Record<string, Handler> = {
    'GET /admin/settings': () => json(200, SETTINGS),
    'GET /admin/cfp/committee': () => json(200, people),
    'POST /admin/cfp/committee': (init) => {
      const added = person(100 + people.length, '', JSON.parse(String(init?.body)) as Partial<Person>);
      people = [...people, added];
      return json(201, added);
    },
  };
  for (const { id } of start) {
    routes[`PUT /admin/cfp/committee/${id}`] = (init) => {
      people = people.map((p) => (p.id === id ? { ...p, ...(JSON.parse(String(init?.body)) as Partial<Person>) } : p));
      return json(200, people.find((p) => p.id === id));
    };
    routes[`DELETE /admin/cfp/committee/${id}`] = () => {
      people = people.filter((p) => p.id !== id);
      return new Response(null, { status: 204 });
    };
  }
  return routes;
}

async function openPage(people: Person[] = PEOPLE, routes: Record<string, Handler | Response> = {}) {
  const view = openAdmin('/admin/call-for-papers', {
    'GET /admin/me': meWith(['content.cfp'], ['mesa']),
    ...server(people),
    ...routes,
  });
  await screen.findByRole('heading', { level: 2, name: 'Comissão' }, SLOW);
  return view;
}

const openDialog = async (button: string) => {
  fireEvent.click(await screen.findByRole('button', { name: button }));
  return screen.findByRole('dialog');
};
const type = (box: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(box).getByLabelText(label), { target: { value } });
const press = (box: HTMLElement, name: string) => fireEvent.click(within(box).getByRole('button', { name }));
const names = () => Array.from(document.querySelectorAll('.adm-cfp-people strong'), (e) => e.textContent);

describe('Comissão: o que se vê', () => {
  it('mostra os grupos com quantas pessoas têm, a função e a instituição', async () => {
    await openPage();
    expect(await screen.findByRole('heading', { name: 'Comissão Organizadora (1)' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Comissão do Programa (1)' })).toBeTruthy();
    expect(screen.getByText('General Chair · University of Algarve')).toBeTruthy();
    expect(names()).toEqual(['Olga Exemplo', 'Ana Exemplo']);
  });

  it('sem ninguém, lembra que o CMT pede a comissão', async () => {
    await openPage([]);
    expect(await screen.findByText(/O Microsoft CMT pede que o site mostre a/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Adicionar pessoa' })).toBeTruthy();
  });

  it('não tem falhas de acessibilidade, com a lista e com o diálogo abertos', async () => {
    const view = await openPage();
    await screen.findByText('Ana Exemplo');
    expect((await axe(view.container, AXE)).violations).toEqual([]);
    await openDialog('Adicionar pessoa');
    expect((await axe(document.body, AXE)).violations).toEqual([]);
  });

  it('se a lista falhar, deixa tentar outra vez', async () => {
    let tries = 0;
    await openPage(PEOPLE, {
      'GET /admin/cfp/committee': () => (++tries === 1 ? json(500, { detail: 'erro' }) : json(200, PEOPLE)),
    });
    fireEvent.click(await screen.findByRole('button', { name: /Tentar/ }));
    expect(await screen.findByText('Ana Exemplo')).toBeTruthy();
  });
});

describe('Comissão: mudar', () => {
  it('adiciona uma pessoa, sem espaços a mais e sem função vazia', async () => {
    const { calls } = await openPage();
    const box = await openDialog('Adicionar pessoa');
    type(box, 'Nome', '  Rui Novo ');
    type(box, 'Instituição', 'University of Faro');
    press(box, 'Guardar');

    expect(await screen.findByText('Guardado. Aparece no site em poucos segundos.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      name: 'Rui Novo',
      affiliation: 'University of Faro',
      role: null,
      section: 'program',
    });
    expect(names()).toContain('Rui Novo');
  });

  it('«Guardar e continuar» fica no diálogo, limpo e no mesmo grupo', async () => {
    const { calls } = await openPage();
    const box = await openDialog('Adicionar pessoa');
    fireEvent.change(within(box).getByLabelText('Grupo'), { target: { value: 'organizing' } });
    type(box, 'Nome', 'Rui Novo');
    type(box, 'Instituição', 'University of Faro');
    press(box, 'Guardar e continuar');

    expect(await within(box).findByText(/Rui Novo foi adicionada/)).toBeTruthy();
    const name = within(box).getByLabelText('Nome') as HTMLInputElement;
    expect(name.value).toBe('');
    expect(document.activeElement).toBe(name);
    expect((within(box).getByLabelText('Grupo') as HTMLSelectElement).value).toBe('organizing');
    expect(countCalls(calls, 'POST /admin/cfp/committee')).toBe(1);
  });

  it('sem nome ou instituição não envia nada', async () => {
    const { calls } = await openPage();
    const box = await openDialog('Adicionar pessoa');
    type(box, 'Nome', 'Rui Novo');
    press(box, 'Guardar');
    expect(await within(box).findByText('Escreve o nome e a instituição.')).toBeTruthy();
    expect(countCalls(calls, 'POST /admin/cfp/committee')).toBe(0);
  });

  it('o que o servidor recusa fica no diálogo, sem apagar o que se escreveu', async () => {
    await openPage(PEOPLE, {
      'POST /admin/cfp/committee': () => json(409, { detail: { code: 'member_exists', message: 'x' } }),
    });
    const box = await openDialog('Adicionar pessoa');
    type(box, 'Nome', 'Ana Exemplo');
    type(box, 'Instituição', 'University of Algarve');
    press(box, 'Guardar e continuar');

    expect(await within(box).findByText('Essa pessoa já está nesse grupo.')).toBeTruthy();
    expect((within(box).getByLabelText('Nome') as HTMLInputElement).value).toBe('Ana Exemplo');
  });

  it('altera uma pessoa que já lá está', async () => {
    const { calls } = await openPage();
    const box = await openDialog('Alterar: Ana Exemplo');
    expect((within(box).getByLabelText('Instituição') as HTMLInputElement).value).toBe('University of Algarve');
    expect(within(box).queryByRole('button', { name: 'Guardar e continuar' })).toBeNull();
    type(box, 'Função (opcional)', 'Program Chair');
    press(box, 'Guardar');

    expect(await screen.findByText('Program Chair · University of Algarve')).toBeTruthy();
    expect(countCalls(calls, 'PUT /admin/cfp/committee/2')).toBe(1);
  });

  it('remove só depois de confirmar, e o foco fica no botão de adicionar', async () => {
    const { calls } = await openPage();
    let box = await openDialog('Remover: Ana Exemplo');
    press(box, 'Cancelar');
    expect(countCalls(calls, 'DELETE /admin/cfp/committee/2')).toBe(0);

    box = await openDialog('Remover: Ana Exemplo');
    press(box, 'Remover');

    expect(await screen.findByText('Pessoa removida da comissão.')).toBeTruthy();
    expect(names()).toEqual(['Olga Exemplo']);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Adicionar pessoa' })));
  });
});
