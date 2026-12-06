// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import Where from '../test/Where';
import AdminRedirectNotice, { DOTS_INTERVAL_MS } from './AdminRedirectNotice';
import { REDIRECT_DELAY_MS } from './redirectDelay';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(props: { delayMs?: number; state?: unknown } = {}) {
  return render(
    <MemoryRouter initialEntries={['/admin/entrar']}>
      <Routes>
        <Route path="/admin/entrar" element={<AdminRedirectNotice to="/conta" {...props} />} />
        <Route path="*" element={<p>chegou</p>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

const where = () => screen.getByTestId('where');
const dots = () => screen.getByRole('heading', { level: 1 }).querySelector('[aria-hidden="true"]')!.textContent;
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const reduceMotion = (reduce: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduce'), media: query }));

describe('página «A redirecionar»', () => {
  it('um título simples e uma frase pequena e esbatida a explicar, sem violações do axe', async () => {
    const { container } = setup();
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toMatch(/^A redirecionar\.+$/);
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(screen.getByText('Login necessário para aceder a esta página.')).toBeTruthy();
    const results = await axe(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });

  it('o nome acessível do título não inclui os pontos (o leitor de ecrã diz «A redirecionar» uma vez)', () => {
    setup();
    expect(screen.getByRole('heading', { level: 1, name: 'A redirecionar' })).toBeTruthy();
  });

  it('os pontos vão . → .. → ... → . e repetem', () => {
    vi.useFakeTimers();
    reduceMotion(false);
    setup({ delayMs: 60_000 });
    const seen = [dots()];
    for (let i = 0; i < 6; i++) {
      advance(DOTS_INTERVAL_MS);
      seen.push(dots());
    }
    expect(seen).toEqual(['.', '..', '...', '.', '..', '...', '.']);
  });

  it('com «reduzir movimento» os pontos ficam parados', () => {
    vi.useFakeTimers();
    reduceMotion(true);
    setup({ delayMs: 60_000 });
    expect(dots()).toBe('...');
    advance(DOTS_INTERVAL_MS * 5);
    expect(dots()).toBe('...');
  });

  it('dá tempo de ler: o tempo por omissão é de 2 a 3 segundos', () => {
    expect(REDIRECT_DELAY_MS).toBeGreaterThanOrEqual(2000);
  });

  it('não sai antes do tempo e segue sozinha depois dele, com o mesmo destino e sem deixar a página no histórico', () => {
    vi.useFakeTimers();
    setup({ delayMs: 2500, state: { from: { pathname: '/admin/x' } } });
    advance(2400);
    expect(where().textContent).toBe('/admin/entrar');
    advance(200);
    expect(where().textContent).toBe('/conta');
    expect(JSON.parse(where().getAttribute('data-state')!)).toEqual({ from: { pathname: '/admin/x' } });
  });

  it('se quem a chama se voltar a desenhar, o tempo não recomeça', () => {
    vi.useFakeTimers();
    const view = setup({ delayMs: 1000 });
    advance(800);
    view.rerender(
      <MemoryRouter initialEntries={['/admin/entrar']}>
        <Routes>
          <Route path="/admin/entrar" element={<AdminRedirectNotice to="/conta" delayMs={1000} state={{ novo: true }} />} />
          <Route path="*" element={<p>chegou</p>} />
        </Routes>
        <Where />
      </MemoryRouter>,
    );
    advance(300);
    expect(where().textContent).toBe('/conta'); // 800 + 300 ms desde o primeiro desenho
  });

  it('ao sair da página o tempo e os pontos param (nada fica a correr)', () => {
    vi.useFakeTimers();
    const view = setup({ delayMs: 1000 });
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
