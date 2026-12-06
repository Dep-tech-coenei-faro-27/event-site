import { describe, expect, it } from 'vitest';
import { AREAS, availableAreas, menuAreas } from './areas';
import { PERMISSIONS, type Permission } from './permissions';

const can = (...held: Permission[]) => (p: Permission) => held.includes(p);

describe('áreas do painel', () => {
  it('os identificadores são únicos', () => {
    expect(new Set(AREAS.map((a) => a.id)).size).toBe(AREAS.length);
  });

  it('cada área depende de permissões que existem', () => {
    for (const area of AREAS) {
      expect(area.anyOf.length).toBeGreaterThan(0);
      for (const permission of area.anyOf) expect(PERMISSIONS).toContain(permission);
    }
  });

  it('sem permissões não há áreas; com tudo há todas', () => {
    expect(availableAreas(can())).toEqual([]);
    expect(availableAreas(() => true)).toHaveLength(AREAS.length);
  });

  it('basta uma das permissões da área', () => {
    expect(availableAreas(can('shirts.read')).map((a) => a.id)).toEqual(['logistics']);
    expect(availableAreas(can('campaigns.approve')).map((a) => a.id)).toEqual(['communication']);
  });

  it('o menu só tem as áreas que já têm página', () => {
    expect(menuAreas(() => true).every((a) => a.path !== null)).toBe(true);
  });

  it('as áreas com página têm caminhos dentro do painel', () => {
    for (const area of AREAS) if (area.path) expect(area.path.startsWith('/admin/')).toBe(true);
  });
});
