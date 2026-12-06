import { describe, expect, it } from 'vitest';
import { ADMIN_ENTRY, ADMIN_HOME, ADMIN_NO_ACCESS, entryPath, safeAdminTarget } from './routes';

const from = (pathname: unknown, search: unknown = '', hash: unknown = '') => ({ from: { pathname, search, hash } });

describe('safeAdminTarget', () => {
  it('devolve a página do painel que se pedia, com a pesquisa e a âncora', () => {
    expect(safeAdminTarget(from('/admin/acessos', '?p=2', '#fim'))).toBe('/admin/acessos?p=2#fim');
    expect(safeAdminTarget(from('/admin'))).toBe('/admin');
  });

  it.each([
    ['sem estado', undefined],
    ['estado vazio', {}],
    ['from nulo', { from: null }],
    ['caminho que não é texto', from(42)],
    ['fora do painel', from('/conta')],
    ['outro site', from('//outro-site.example/admin')],
    ['esquema', from('https://outro-site.example/admin')],
    ['parece do painel mas não é', from('/administracao')],
    ['barra dupla dentro', from('/admin//outro-site.example')],
    ['barra invertida', from('/admin\\..\\x')],
    ['a própria entrada', from(ADMIN_ENTRY)],
    ['«Sem permissão»', from(ADMIN_NO_ACCESS)],
  ])('%s → início do painel', (_name, state) => {
    expect(safeAdminTarget(state)).toBe(ADMIN_HOME);
  });

  it('ignora pesquisa e âncora que não sejam texto', () => {
    expect(safeAdminTarget(from('/admin/x', 5, {}))).toBe('/admin/x');
  });
});

describe('entryPath', () => {
  it('com a sessão gasta leva o motivo', () => {
    expect(entryPath(true)).toBe('/admin/entrar?motivo=sessao');
    expect(entryPath(false)).toBe('/admin/entrar');
  });
});
