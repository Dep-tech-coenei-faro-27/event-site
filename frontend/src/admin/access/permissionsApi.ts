import { adminApi } from '../adminApi';
import { DEPARTMENTS, FULL_ACCESS_DEPARTMENTS, type Department } from '../departments';
import { InvalidResponseError, isObject, number } from '../parse';
import { PERMISSION_LINES } from './permissionCatalog';

/** Os departamentos que se podem mudar: o Presidente e o Tech têm sempre tudo. */
export const EDITABLE_DEPARTMENTS = DEPARTMENTS.filter((d) => !FULL_ACCESS_DEPARTMENTS.includes(d));

/** Departamento → linha → número de caixas marcadas. */
export type PermissionLevels = Partial<Record<Department, Record<string, number>>>;

export interface PermissionChange {
  department: Department;
  item: string;
  /** O que se via quando se marcou: se entretanto mudou, o servidor não grava nada. */
  was: number;
  level: number;
}

export function parsePermissionLevels(raw: unknown): PermissionLevels {
  if (!isObject(raw) || !isObject(raw.levels)) throw new InvalidResponseError('permissions');
  const levels: PermissionLevels = {};
  for (const department of EDITABLE_DEPARTMENTS) {
    const given = raw.levels[department];
    if (!isObject(given)) throw new InvalidResponseError('permissions');
    // Uma linha que falte é um erro: nunca se mostra como «sem acesso» o que não se sabe.
    levels[department] = Object.fromEntries(PERMISSION_LINES.map(({ id }) => [id, number(given[id], id)]));
  }
  return levels;
}

export const getPermissions = (signal?: AbortSignal) =>
  adminApi.get<unknown>('/permissions', { signal }).then(parsePermissionLevels);

export const savePermissions = (changes: PermissionChange[]) =>
  adminApi.put<unknown>('/permissions', { changes }).then(parsePermissionLevels);
