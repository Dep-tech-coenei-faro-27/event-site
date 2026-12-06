import { describe, expect, it } from 'vitest';
import { InvalidProfileError, parseProfile } from './adminProfile';
import { ME } from '../test/adminApiStub';

describe('parseProfile', () => {
  it('aceita a resposta do backend', () => {
    const profile = parseProfile({ ...ME, password_confirmed_until: '2026-12-05T20:00:00Z' });
    expect(profile).toMatchObject({ id: 7, name: 'Rita Chefe', departments: ['tech'] });
    expect(profile.permissions).toEqual(['access.manage', 'audit.read']);
    expect(profile.passwordConfirmedUntil).toEqual(new Date('2026-12-05T20:00:00Z'));
  });

  it('password_confirmed_until a null ou em falta quer dizer «não confirmada»', () => {
    expect(parseProfile(ME).passwordConfirmedUntil).toBeNull();
    const { password_confirmed_until: _unused, ...without } = ME;
    void _unused;
    expect(parseProfile(without).passwordConfirmedUntil).toBeNull();
  });

  it.each([
    ['uma resposta vazia', {}],
    ['null', null],
    ['texto', 'ok'],
    ['uma lista', []],
    ['sem permissões', { ...ME, permissions: undefined }],
    ['permissões que não são texto', { ...ME, permissions: [1, 2] }],
    ['departamentos que não são lista', { ...ME, departments: 'tech' }],
    ['id em texto', { ...ME, id: '7' }],
    ['sem nome', { ...ME, name: undefined }],
    ['data inválida', { ...ME, password_confirmed_until: 'ontem' }],
    ['data que não é texto', { ...ME, password_confirmed_until: 5 }],
  ])('recusa %s (erro, nunca «sem permissões» em silêncio)', (_name, raw) => {
    expect(() => parseProfile(raw)).toThrow(InvalidProfileError);
  });

  it('deixa de fora o que este frontend ainda não conhece (backend mais novo)', () => {
    const profile = parseProfile({ ...ME, departments: ['tech', 'novo'], permissions: ['audit.read', 'coisa.nova'] });
    expect(profile.departments).toEqual(['tech']);
    expect(profile.permissions).toEqual(['audit.read']);
  });
});
