import { describe, expect, it } from 'vitest';
import { formatDateTime, formatTime } from './format';

describe('formatação na hora de Lisboa', () => {
  it('no verão (UTC+1)', () => {
    expect(formatTime('2027-07-01T20:30:00Z')).toBe('21:30');
    expect(formatDateTime('2027-07-01T20:30:00Z')).toMatch(/01\/07\/2027.*21:30/);
  });

  it('no inverno (UTC+0)', () => {
    expect(formatTime('2026-12-05T21:51:53Z')).toBe('21:51');
  });

  it('às 23:30 UTC de verão já é o dia seguinte em Lisboa', () => {
    expect(formatDateTime('2027-07-01T23:30:00Z')).toMatch(/02\/07\/2027.*00:30/);
  });

  it('aceita um Date e devolve «—» se o valor não é uma data', () => {
    expect(formatTime(new Date('2026-12-05T21:51:00Z'))).toBe('21:51');
    expect(formatDateTime('lixo')).toBe('—');
    expect(formatTime('')).toBe('—');
  });
});
