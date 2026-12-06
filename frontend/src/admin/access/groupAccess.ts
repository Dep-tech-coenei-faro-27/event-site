import type { AccessRow, AccessUser } from '../accessApi';
import { DEPARTMENTS, FULL_ACCESS_DEPARTMENTS, isDepartment, type Department } from '../departments';

const order = (code: string) => (isDepartment(code) ? DEPARTMENTS.indexOf(code) : DEPARTMENTS.length);
const isFullAccess = (code: string) => FULL_ACCESS_DEPARTMENTS.includes(code as Department);

export interface PersonAccess {
  user: AccessUser;
  /** O que se mostra: o acesso total se houver (esconde o resto, que não acrescenta nada), senão todos. */
  shown: AccessRow[];
  /** Todos os acessos ativos da pessoa, incluindo os que não se mostram. */
  all: AccessRow[];
}

/**
 * Uma linha por pessoa, só com acessos ativos (os tirados vivem no registo de ações). Quem tem
 * vários departamentos aparece uma só vez; se algum for de acesso total, só esse se mostra. Por
 * pessoa A–Z e, dentro de cada uma, pela ordem dos departamentos.
 */
export function groupAccess(rows: AccessRow[]): PersonAccess[] {
  const byUser = new Map<number, AccessRow[]>();
  for (const row of rows) {
    if (row.revokedAt) continue;
    byUser.set(row.user.id, [...(byUser.get(row.user.id) ?? []), row]);
  }
  return [...byUser.values()]
    .map((list) => {
      const all = [...list].sort((a, b) => order(a.department) - order(b.department) || a.id - b.id);
      const full = all.filter((row) => isFullAccess(row.department));
      return { user: all[0].user, shown: full.length > 0 ? full : all, all };
    })
    .sort((a, b) => a.user.name.localeCompare(b.user.name, 'pt') || a.user.id - b.user.id);
}
