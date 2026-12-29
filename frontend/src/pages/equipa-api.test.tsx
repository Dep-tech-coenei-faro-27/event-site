// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { departments, parseTeam } from '../data/Team';
import { TEAM_DEPARTMENTS, completeOrder } from '../data/teamDepartments';
import { PATIENCE_MS } from '../utils/useSiteContent';
import Equipa from './Equipa';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const person = (name: string, department: string, role: string | null = null, image_url: string | null = null) => ({
  name,
  role,
  department,
  image_url,
});

const answer = (body: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } }))),
  );

const open = () =>
  render(
    <MemoryRouter>
      <main>
        <Equipa />
      </main>
    </MemoryRouter>,
  );

const sections = () => [...document.querySelectorAll('.team-department')].map((section) => section.id);
const names = () => screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);

describe('a equipa que vem da API', () => {
  it('mostra os departamentos pela ordem do painel, com cargo e fotografia, e esconde os vazios', async () => {
    answer({
      departments: ['logistica', 'direcao', 'marketing', 'atividades', 'tecnologia', 'comercial'],
      members: [
        person('Bia', 'logistica', 'Diretora', '/api/content/media/abc.webp'),
        person('Ana', 'direcao', 'Presidente'),
      ],
    });
    open();

    await screen.findByRole('group', { name: 'Filtrar departamentos' });
    expect(sections()).toEqual(['logistica', 'direcao']);
    expect(screen.getByRole('img', { name: 'Bia' }).getAttribute('src')).toBe('/api/content/media/abc.webp');
    expect(screen.getByRole('img', { name: /Mascote.*Ana/ })).toBeTruthy();
    expect(screen.getByText('Diretora · Logística')).toBeTruthy();
    // Na Direção a legenda é só o cargo.
    expect(screen.getByText('Presidente')).toBeTruthy();
  });

  it('duas pessoas com o mesmo nome no mesmo departamento aparecem as duas', async () => {
    const errors = vi.spyOn(console, 'error');
    answer({ departments: [], members: [person('João', 'tecnologia'), person('João', 'tecnologia')] });
    open();

    await screen.findByRole('group', { name: 'Filtrar departamentos' });
    expect(names()).toEqual(['João', 'João']);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('enquanto não há resposta não mostra ninguém', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    open();

    expect(sections()).toEqual([]);
    expect(screen.queryByRole('group', { name: 'Filtrar departamentos' })).toBeNull();
  });

  it('se a resposta demora fica a equipa do site, e a que chegar depois substitui-a', async () => {
    vi.useFakeTimers();
    let arrive: (response: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => (arrive = resolve))));
    open();

    act(() => void vi.advanceTimersByTime(PATIENCE_MS));
    expect(sections()).toEqual(departments.map((department) => department.id));

    vi.useRealTimers();
    await act(async () => arrive(new Response(JSON.stringify({ departments: [], members: [person('Ana', 'direcao')] }))));
    expect(sections()).toEqual(['direcao']);
  });

  it('se a resposta tardia já não tem o departamento escolhido, mostra tudo', async () => {
    vi.useFakeTimers();
    let arrive: (response: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => (arrive = resolve))));
    open();
    act(() => void vi.advanceTimersByTime(PATIENCE_MS));
    const bar = screen.getByRole('group', { name: 'Filtrar departamentos' });
    fireEvent.click(within(bar).getByRole('button', { name: /^Tecnologia/ }));
    expect(sections()).toEqual(['tecnologia']);

    vi.useRealTimers();
    await act(async () => arrive(new Response(JSON.stringify({ departments: [], members: [person('Ana', 'direcao')] }))));
    expect(sections()).toEqual(['direcao']);
    expect(screen.getByRole('button', { name: /^Tudo/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('com uma resposta estranha fica a equipa do site', async () => {
    answer({ departments: [], members: [{ name: 1 }] });
    open();

    await screen.findByRole('group', { name: 'Filtrar departamentos' });
    expect(sections()).toEqual(departments.map((department) => department.id));
  });

  it('o filtro continua a funcionar', async () => {
    answer({ departments: [], members: [person('Ana', 'direcao'), person('Rui', 'marketing')] });
    open();

    const bar = await screen.findByRole('group', { name: 'Filtrar departamentos' });
    fireEvent.click(within(bar).getAllByRole('button', { name: /^Marketing/ })[0]);
    expect(sections()).toEqual(['marketing']);
  });
});

describe('parseTeam e a ordem', () => {
  it('completa a ordem sem repetir nem aceitar departamentos desconhecidos', () => {
    expect(completeOrder(['comercial', 'comercial', 'x', 'direcao'])).toEqual([
      'comercial',
      'direcao',
      'marketing',
      'atividades',
      'tecnologia',
      'logistica',
    ]);
  });

  it.each([null, {}, { departments: [], members: 'x' }, { departments: [], members: [person('A', 'outro')] }])(
    'recusa %j',
    (raw) => {
      expect(parseTeam(raw)).toBeNull();
    },
  );

  it('a cópia do site tem os seis departamentos e todas as fotografias existem', () => {
    expect(departments.map((d) => d.id)).toEqual(TEAM_DEPARTMENTS.map((d) => d.id));
    const members = departments.flatMap((d) => d.members);
    expect(members).toHaveLength(44);
    expect(members.filter((m) => 'photo' in m && m.photo === undefined)).toEqual([]);
  });
});
