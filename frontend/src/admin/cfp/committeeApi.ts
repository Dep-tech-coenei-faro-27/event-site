import { adminApi } from '../adminApi';
import { InvalidResponseError, date, isObject, optionalText, parseList, text } from '../parse';

/** Os grupos, pela ordem da página pública. */
export const COMMITTEE_GROUPS = [
  { key: 'organizing', label: 'Comissão Organizadora' },
  { key: 'program', label: 'Comissão do Programa' },
] as const;

export type CommitteeGroup = (typeof COMMITTEE_GROUPS)[number]['key'];

export const groupLabel = (key: string): string | null => COMMITTEE_GROUPS.find((group) => group.key === key)?.label ?? null;

/** Os limites do servidor (`CommitteeMemberWrite`). */
export const MAX_NAME = 120;
export const MAX_AFFILIATION = 160;
export const MAX_ROLE = 80;

export interface MemberDraft {
  name: string;
  affiliation: string;
  role: string | null;
  section: CommitteeGroup;
}

export interface Member extends MemberDraft {
  id: number;
  updatedAt: Date;
}

function parseMember(raw: unknown): Member {
  if (!isObject(raw) || typeof raw.id !== 'number') throw new InvalidResponseError('member');
  const section = text(raw.section, 'section');
  if (groupLabel(section) === null) throw new InvalidResponseError('section');
  return {
    id: raw.id,
    name: text(raw.name, 'name'),
    affiliation: text(raw.affiliation, 'affiliation'),
    role: optionalText(raw.role, 'role'),
    section: section as CommitteeGroup,
    updatedAt: date(raw.updated_at, 'updated_at'),
  };
}

const PATH = '/cfp/committee';

/** Já vem pela ordem da página. */
export const listMembers = (signal?: AbortSignal) =>
  adminApi.get<unknown>(PATH, { signal }).then((raw) => parseList(raw, parseMember, 'committee'));

export const addMember = (draft: MemberDraft) => adminApi.post<unknown>(PATH, draft).then(parseMember);
export const updateMember = (id: number, draft: MemberDraft) => adminApi.put<unknown>(`${PATH}/${id}`, draft).then(parseMember);
export const removeMember = (id: number) => adminApi.delete(`${PATH}/${id}`);
