import { adminApi } from '../adminApi';
import { completeOrder, isTeamDepartment, type TeamDepartmentId } from '../../data/teamDepartments';
import { InvalidResponseError, date, isObject, number, optionalText, parseList, text } from '../parse';

export const NAME_MAX_LENGTH = 120;
export const ROLE_MAX_LENGTH = 60;

export interface Member {
  id: number;
  name: string;
  role: string | null;
  department: TeamDepartmentId;
  imageUrl: string | null;
  updatedAt: Date;
}

export interface TeamList {
  /** Pela ordem da página. */
  departments: TeamDepartmentId[];
  members: Member[];
  maxBytes: number;
  maxSide: number;
}

const parseMember = (raw: unknown): Member => {
  if (!isObject(raw)) throw new InvalidResponseError('member');
  if (!isTeamDepartment(raw.department)) throw new InvalidResponseError('department');
  return {
    id: number(raw.id, 'id'),
    name: text(raw.name, 'name'),
    role: optionalText(raw.role, 'role'),
    department: raw.department,
    imageUrl: optionalText(raw.image_url, 'image_url'),
    updatedAt: date(raw.updated_at, 'updated_at'),
  };
};

export async function listTeam(): Promise<TeamList> {
  const raw = await adminApi.get<unknown>('/content/team');
  if (!isObject(raw) || !Array.isArray(raw.departments)) throw new InvalidResponseError('team');
  return {
    departments: completeOrder(raw.departments as unknown[]),
    members: parseList(raw.items, parseMember, 'team'),
    maxBytes: number(raw.max_bytes, 'max_bytes'),
    maxSide: number(raw.max_side, 'max_side'),
  };
}

export interface MemberDraft {
  name: string;
  /** Vazio: sem cargo. */
  role: string;
  department: TeamDepartmentId;
  /** Só quando se envia uma fotografia nova. */
  photo: File | null;
  /** Tirar a fotografia que lá está. */
  removePhoto: boolean;
}

const form = ({ name, role, department, photo, removePhoto }: MemberDraft): FormData => {
  const body = new FormData();
  body.append('name', name);
  body.append('department', department);
  if (role) body.append('role', role);
  if (photo) body.append('photo', photo);
  else if (removePhoto) body.append('remove_photo', 'true');
  return body;
};

export async function addMember(draft: MemberDraft): Promise<void> {
  await adminApi.post('/content/team', form(draft));
}

export async function updateMember(id: number, draft: MemberDraft): Promise<void> {
  await adminApi.put(`/content/team/${id}`, form(draft));
}

export async function removeMember(id: number): Promise<void> {
  await adminApi.delete(`/content/team/${id}`);
}

/** A ordem nova de um departamento: tem de trazer exatamente as pessoas que lá estão. */
export async function reorderMembers(department: TeamDepartmentId, ids: number[]): Promise<void> {
  await adminApi.put('/content/team/order', { department, ids });
}

export async function orderDepartments(departments: TeamDepartmentId[]): Promise<void> {
  await adminApi.put('/content/team/departments', { departments });
}
