import { adminApi } from './adminApi';
import { isDepartment, type Department } from './departments';
import { InvalidResponseError, date, isObject, optionalText, parseList, text } from './parse';

export { InvalidResponseError };

export interface AccessUser {
  id: number;
  name: string;
  email: string;
}

export interface AccessRow {
  id: number;
  user: AccessUser;
  /** Um código que este frontend ainda não conhece vê-se como veio (`departmentLabel`). */
  department: string;
  grantedAt: Date;
  /** `null` quando foi a migração ou o comando da VPS (sem pessoa). */
  grantedByName: string | null;
  revokedAt: Date | null;
  revokedByName: string | null;
  revokeReason: string | null;
}

export interface Candidate extends AccessUser {
  departments: Department[];
}

function parseUser(raw: unknown): AccessUser {
  if (!isObject(raw) || typeof raw.id !== 'number') throw new InvalidResponseError('user');
  return { id: raw.id, name: text(raw.name, 'name'), email: text(raw.email, 'email') };
}

export function parseAccessRow(raw: unknown): AccessRow {
  if (!isObject(raw) || typeof raw.id !== 'number') throw new InvalidResponseError('access');
  return {
    id: raw.id,
    user: parseUser(raw.user),
    department: text(raw.department, 'department'),
    grantedAt: date(raw.granted_at, 'granted_at'),
    grantedByName: optionalText(raw.granted_by_name, 'granted_by_name'),
    revokedAt: raw.revoked_at == null ? null : date(raw.revoked_at, 'revoked_at'),
    revokedByName: optionalText(raw.revoked_by_name, 'revoked_by_name'),
    revokeReason: optionalText(raw.revoke_reason, 'revoke_reason'),
  };
}

export function parseCandidate(raw: unknown): Candidate {
  if (!isObject(raw) || !Array.isArray(raw.departments)) throw new InvalidResponseError('candidate');
  return { ...parseUser(raw), departments: raw.departments.filter(isDepartment) };
}

export const listAccess = (includeRevoked: boolean, signal?: AbortSignal) =>
  adminApi
    .get<unknown>(`/access?include_revoked=${includeRevoked}`, { signal })
    .then((raw) => parseList(raw, parseAccessRow, 'access list'));

/** `POST` (e não `GET`) para o que se escreve não ficar no endereço, que os registos guardam. */
export const searchCandidates = (query: string, signal?: AbortSignal) =>
  adminApi.post<unknown>('/access/search', { q: query }, { signal }).then((raw) => parseList(raw, parseCandidate, 'candidates'));

export const grantAccess = (userId: number, department: Department) =>
  adminApi.post<unknown>('/access', { user_id: userId, department }).then(parseAccessRow);

export const revokeAccess = (accessId: number, reason: string) =>
  adminApi.post<unknown>(`/access/${accessId}/revoke`, { reason }).then(parseAccessRow);
