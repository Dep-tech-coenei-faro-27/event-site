import { describe, expect, it } from 'vitest';
import { fromLisbonInput, toLisbonInput } from './lisbonTime';

const iso = (value: string, seconds = 0) => fromLisbonInput(value, seconds)?.toISOString() ?? null;

describe('horas de Lisboa', () => {
  it('no inverno é UTC', () => {
    expect(iso('2027-01-31T23:59', 59)).toBe('2027-01-31T23:59:59.000Z');
    expect(iso('2027-01-01T00:00')).toBe('2027-01-01T00:00:00.000Z');
    expect(toLisbonInput(new Date('2027-01-31T23:59:59Z'))).toBe('2027-01-31T23:59');
  });

  it('no verão é UTC+1', () => {
    expect(iso('2027-04-01T23:59', 59)).toBe('2027-04-01T22:59:59.000Z');
    expect(iso('2027-04-01T00:30')).toBe('2027-03-31T23:30:00.000Z');
    expect(toLisbonInput(new Date('2027-03-31T23:30:00Z'))).toBe('2027-04-01T00:30');
  });

  it('acerta nos dois lados da mudança de 28/3/2027', () => {
    expect(iso('2027-03-28T00:59')).toBe('2027-03-28T00:59:00.000Z');
    expect(iso('2027-03-28T02:00')).toBe('2027-03-28T01:00:00.000Z');
  });

  it('a hora que os relógios saltam não existe', () => {
    expect(iso('2027-03-28T01:30')).toBeNull();
  });

  it('a hora repetida de outubro é a primeira das duas', () => {
    expect(iso('2027-10-31T01:30')).toBe('2027-10-31T00:30:00.000Z');
  });

  it.each(['', '2027-01-31', 'amanhã', '2027-02-31T10:00', '2027-01-31T24:00'])('recusa «%s»', (value) => {
    expect(iso(value)).toBeNull();
  });
});
