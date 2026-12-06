import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { lazy, Suspense } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isChunkLoadError } from '../utils/chunkError';
import ErrorBoundary from './ErrorBoundary';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('isChunkLoadError', () => {
  it.each([
    'Failed to fetch dynamically imported module: https://x/assets/AdminRoutes-abc.js',
    'error loading dynamically imported module',
    'Importing a module script failed.',
    'Unable to preload CSS for /assets/x.css',
  ])('reconhece «%s»', (message) => {
    expect(isChunkLoadError(new TypeError(message))).toBe(true);
  });

  it('reconhece o nome ChunkLoadError', () => {
    const error = new Error('x');
    error.name = 'ChunkLoadError';
    expect(isChunkLoadError(error)).toBe(true);
  });

  it.each([new Error('Cannot read properties of undefined'), 'texto', null, undefined])('não confunde %s', (error) => {
    expect(isChunkLoadError(error)).toBe(false);
  });
});

describe('ErrorBoundary com uma parte do site que já não existe', () => {
  function failingLazy() {
    const Broken = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/x.js')));
    return (
      <MemoryRouter>
        <ErrorBoundary standalone>
          <Suspense fallback="…">
            <Broken />
          </Suspense>
        </ErrorBoundary>
      </MemoryRouter>
    );
  }

  it('diz que há uma versão nova e só oferece atualizar a página (o «tentar novamente» não recuperava)', async () => {
    render(failingLazy());
    await screen.findByRole('heading', { level: 1, name: /versão nova/ });
    expect(screen.queryByRole('button', { name: /tentar novamente/i })).toBeNull();
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar a página' }));
    expect(reload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('um erro qualquer continua a mostrar o ecrã de erro do servidor', async () => {
    function Boom(): never {
      throw new Error('falhou a desenhar');
    }
    render(
      <MemoryRouter>
        <ErrorBoundary standalone>
          <Boom />
        </ErrorBoundary>
      </MemoryRouter>,
    );
    await screen.findByRole('button', { name: /tentar novamente/i });
    expect(screen.queryByText(/versão nova/)).toBeNull();
  });
});
