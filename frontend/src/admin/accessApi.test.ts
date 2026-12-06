import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, stubFetch } from '../test/adminApiStub';
import { InvalidResponseError, grantAccess, listAccess, parseAccessRow, parseCandidate, revokeAccess, searchCandidates } from './accessApi';
import { groupAccess } from './access/groupAccess';

afterEach(() => vi.unstubAllGlobals());

const RAW = {
  id: 1,
  user: { id: 7, name: 'Rita', email: 'rita@example.com' },
  department: 'tech',
  granted_at: '2026-10-01T10:00:00Z',
  granted_by_name: null,
  revoked_at: null,
  revoked_by_name: null,
  revoke_reason: null,
};

describe('accessApi: formas', () => {
  it('lê uma linha e converte as datas', () => {
    const row = parseAccessRow(RAW);
    expect(row.grantedAt).toBeInstanceOf(Date);
    expect(row).toMatchObject({ id: 1, department: 'tech', grantedByName: null, revokedAt: null });
  });

  it('um departamento que este frontend não conhece não rebenta', () => {
    expect(parseAccessRow({ ...RAW, department: 'novo' }).department).toBe('novo');
  });

  it.each([
    ['sem id', { ...RAW, id: undefined }],
    ['sem utilizador', { ...RAW, user: null }],
    ['nome que não é texto', { ...RAW, user: { ...RAW.user, name: 3 } }],
    ['data inválida', { ...RAW, granted_at: 'ontem' }],
    ['departamento em falta', { ...RAW, department: undefined }],
    ['não é um objeto', 'x'],
  ])('rejeita uma linha %s', (_n, raw) => {
    expect(() => parseAccessRow(raw)).toThrow(InvalidResponseError);
  });

  it('o candidato só leva os departamentos conhecidos', () => {
    expect(parseCandidate({ id: 1, name: 'M', email: 'm@x.pt', departments: ['mesa', 'xyz'] }).departments).toEqual(['mesa']);
    expect(() => parseCandidate({ id: 1, name: 'M', email: 'm@x.pt' })).toThrow(InvalidResponseError);
  });
});

describe('accessApi: pedidos', () => {
  it('a lista pede com e sem histórico; uma resposta que não é lista é recusada', async () => {
    const { calls } = stubFetch({
      'GET /admin/access?include_revoked=true': json(200, [RAW]),
      'GET /admin/access?include_revoked=false': json(200, { nao: 'lista' }),
    });
    expect(await listAccess(true)).toHaveLength(1);
    await expect(listAccess(false)).rejects.toThrow(InvalidResponseError);
    expect(calls.map((c) => c.path)).toEqual(['/admin/access?include_revoked=true', '/admin/access?include_revoked=false']);
  });

  it('procurar, dar e tirar usam POST com o corpo certo e o cabeçalho do painel', async () => {
    const { calls } = stubFetch({
      'POST /admin/access/search': json(200, []),
      'POST /admin/access': json(201, RAW),
      'POST /admin/access/1/revoke': json(200, RAW),
    });
    await searchCandidates('mar');
    await grantAccess(20, 'mesa');
    await revokeAccess(1, 'motivo');
    expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([
      ['POST', '/admin/access/search', { q: 'mar' }],
      ['POST', '/admin/access', { user_id: 20, department: 'mesa' }],
      ['POST', '/admin/access/1/revoke', { reason: 'motivo' }],
    ]);
    expect(calls.every((c) => c.headers['X-Admin-Request'] === '1')).toBe(true);
  });
});

describe('groupAccess', () => {
  const mk = (id: number, userId: number, name: string, department: string, extra: Record<string, unknown> = {}) =>
    parseAccessRow({ ...RAW, id, user: { id: userId, name, email: `${userId}@x.pt` }, department, ...extra });

  it('uma linha por pessoa, A–Z (com acentos), e os departamentos pela ordem do painel', () => {
    const people = groupAccess([mk(1, 3, 'Zé', 'tech'), mk(2, 1, 'Álvaro', 'mesa'), mk(3, 1, 'Álvaro', 'marketing'), mk(4, 2, 'Bia', 'comercial')]);
    expect(people.map((p) => p.user.name)).toEqual(['Álvaro', 'Bia', 'Zé']);
    expect(people[0].shown.map((r) => r.department)).toEqual(['marketing', 'mesa']);
  });

  it('com acesso total só mostra esse, mas guarda todos os ativos', () => {
    const [person] = groupAccess([mk(1, 1, 'Ana', 'marketing'), mk(2, 1, 'Ana', 'presidente'), mk(3, 1, 'Ana', 'mesa')]);
    expect(person.shown.map((r) => r.department)).toEqual(['presidente']);
    expect(person.all.map((r) => r.department)).toEqual(['presidente', 'marketing', 'mesa']);
  });

  it('presidente e tech juntos mostram-se os dois', () => {
    const [person] = groupAccess([mk(1, 1, 'Ana', 'tech'), mk(2, 1, 'Ana', 'presidente'), mk(3, 1, 'Ana', 'mesa')]);
    expect(person.shown.map((r) => r.department)).toEqual(['presidente', 'tech']);
  });

  it('ignora os acessos tirados (vivem no registo de ações)', () => {
    const people = groupAccess([mk(1, 1, 'Ana', 'mesa', { revoked_at: '2026-10-20T09:00:00Z' }), mk(2, 2, 'Bia', 'tech')]);
    expect(people.map((p) => p.user.name)).toEqual(['Bia']);
  });
});
