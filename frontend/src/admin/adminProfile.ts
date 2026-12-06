import { isDepartment, type Department } from './departments';
import { isPermission, type Permission } from './permissions';

/** Quem é a pessoa e o que o painel lhe mostra (de `GET /admin/me`). O servidor decide a cada pedido. */
export interface AdminProfile {
  id: number;
  name: string;
  email: string;
  departments: Department[];
  permissions: Permission[];
  /** Até quando a palavra-passe conta como acabada de escrever nesta sessão; `null` se não conta. */
  passwordConfirmedUntil: Date | null;
}

export class InvalidProfileError extends Error {
  constructor() {
    super('invalid admin profile');
    this.name = 'InvalidProfileError';
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Valida a forma da resposta de `/admin/me`: o que não encaixa é erro, nunca «sem permissões»
 * silencioso (e uma resposta vazia nunca dá acesso a nada). Permissões ou departamentos que este
 * frontend ainda não conhece (backend mais novo) ficam de fora em vez de partirem o painel.
 */
export function parseProfile(raw: unknown): AdminProfile {
  if (!isObject(raw)) throw new InvalidProfileError();
  const { id, name, email, departments, permissions, password_confirmed_until: until } = raw;

  if (typeof id !== 'number' || typeof name !== 'string' || typeof email !== 'string') {
    throw new InvalidProfileError();
  }
  if (!Array.isArray(departments) || !Array.isArray(permissions)) throw new InvalidProfileError();
  if (!departments.every((d) => typeof d === 'string') || !permissions.every((p) => typeof p === 'string')) {
    throw new InvalidProfileError();
  }

  let confirmedUntil: Date | null = null;
  if (until !== null && until !== undefined) {
    if (typeof until !== 'string') throw new InvalidProfileError();
    confirmedUntil = new Date(until);
    if (Number.isNaN(confirmedUntil.getTime())) throw new InvalidProfileError();
  }

  return {
    id,
    name,
    email,
    departments: departments.filter(isDepartment),
    permissions: permissions.filter(isPermission),
    passwordConfirmedUntil: confirmedUntil,
  };
}
