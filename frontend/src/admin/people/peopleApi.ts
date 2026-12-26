import { adminApi } from '../adminApi';
import { InvalidResponseError, date, isObject, optionalText, parseList, text } from '../parse';
import { DIETARY_OPTIONS, type DietaryChoices, type DietaryOption } from '../../utils/dietary';

export { InvalidResponseError };

export interface PersonRow {
  id: number;
  /** `null` quando quem lê não pode ver contactos (`contactHidden`). */
  name: string | null;
  email: string | null;
  contactHidden: boolean;
  ticketTier: string | null;
  /** `paid`, `pending`, `cancelled`, ou `null` se a pessoa nunca teve bilhete. */
  ticketStatus: string | null;
  studentStatus: string;
  /** `false` quando o email da conta ainda não foi confirmado. */
  emailVerified: boolean;
  isActive: boolean;
  createdAt: Date | null;
}

export interface PeoplePage {
  items: PersonRow[];
  /** Pedir com `beforeId` para a página mais antiga; `null` na última. */
  nextBeforeId: number | null;
}

export interface PeopleFilters {
  /** O que se escreveu na pesquisa: vai no corpo de um POST, nunca no URL. */
  query?: string;
  tier?: string;
  /** `paid`, `pending`, `cancelled` ou `none`. */
  status?: string;
  student?: string;
}

const optionalDate = (value: unknown, what: string): Date | null => (value == null ? null : date(value, what));

const optionalId = (value: unknown, what: string): number | null => {
  if (value == null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new InvalidResponseError(what);
  return value;
};

export function parsePersonRow(raw: unknown): PersonRow {
  if (!isObject(raw) || typeof raw.id !== 'number') throw new InvalidResponseError('person');
  return {
    id: raw.id,
    name: optionalText(raw.name, 'name'),
    email: optionalText(raw.email, 'email'),
    contactHidden: raw.contact_hidden === true,
    ticketTier: optionalText(raw.ticket_tier, 'ticket_tier'),
    ticketStatus: optionalText(raw.ticket_status, 'ticket_status'),
    studentStatus: text(raw.student_status, 'student_status'),
    emailVerified: raw.email_verified !== false,
    isActive: raw.is_active !== false,
    createdAt: optionalDate(raw.created_at, 'created_at'),
  };
}

export function parsePeoplePage(raw: unknown): PeoplePage {
  if (!isObject(raw)) throw new InvalidResponseError('people page');
  return {
    items: parseList(raw.items, parsePersonRow, 'people items'),
    nextBeforeId: optionalId(raw.next_before_id, 'next_before_id'),
  };
}

const PAGE_SIZE = 50;

/**
 * Uma página da lista de pessoas, da mais recente para a mais antiga. Sem texto, os filtros vão num GET.
 * Com texto, é um POST: o que se escreveu (um nome, um email) vai no corpo e não num URL que os logs guardam.
 */
export function fetchPeople(options: { filters?: PeopleFilters; beforeId?: number | null; signal?: AbortSignal } = {}) {
  const { query: typed, tier, status, student } = options.filters ?? {};
  if (typed) {
    const body: Record<string, unknown> = { q: typed, limit: PAGE_SIZE };
    if (options.beforeId) body.before_id = options.beforeId;
    if (tier) body.tier = tier;
    if (status) body.status = status;
    if (student) body.student = student;
    return adminApi.post<unknown>('/people/search', body, { signal: options.signal }).then(parsePeoplePage);
  }
  const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (options.beforeId) query.set('before_id', String(options.beforeId));
  if (tier) query.set('tier', tier);
  if (status) query.set('status', status);
  if (student) query.set('student', student);
  return adminApi.get<unknown>(`/people?${query}`, { signal: options.signal }).then(parsePeoplePage);
}

// ── A ficha ───────────────────────────────────────────────────────────────────────────────────

export interface PersonAccount {
  name: string | null;
  email: string | null;
  phone: string | null;
  emailVerified: boolean;
  emailVerifiedAt: Date | null;
  isActive: boolean;
  createdAt: Date | null;
  termsVersion: string | null;
  termsAcceptedAt: Date | null;
}

export interface PersonTicket {
  id: number;
  tier: string | null;
  status: string;
  paidAt: Date | null;
  checkedInAt: Date | null;
  shirtSize: string | null;
  createdAt: Date;
  /** Só no bilhete pago com refeições e para quem tem `meals.read`; `null` no resto. */
  dietary: DietaryChoices | null;
}

export interface PersonStudent {
  status: string;
  verifiedAt: Date | null;
  proof: { status: string; submittedAt: Date; decidedAt: Date | null } | null;
}

export interface PersonPayment {
  reference: string;
  tierName: string | null;
  amountCents: number;
  quantity: number;
  status: string;
  discountCode: string | null;
  createdAt: Date;
  confirmedAt: Date | null;
}

export interface PersonDetail {
  id: number;
  contactHidden: boolean;
  account: PersonAccount;
  tickets: PersonTicket[];
  student: PersonStudent;
  payments: PersonPayment[];
  /** `true` quando o teu departamento não lê pagamentos: a lista vem vazia e não quer dizer «nada pago». */
  paymentsHidden: boolean;
  /** `kind` é um código que o ecrã traduz (`peopleText`); um código novo vê-se como veio. */
  timeline: { at: Date; kind: string }[];
  /** Quando cada email volta a poder ser reenviado (se foi enviado há pouco, por quem for); `null` = já. */
  resendVerificationAfter: Date | null;
  resendTicketAfter: Date | null;
}

const integer = (value: unknown, what: string): number => {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new InvalidResponseError(what);
  return value;
};

function parseAccount(raw: unknown): PersonAccount {
  if (!isObject(raw)) throw new InvalidResponseError('account');
  return {
    name: optionalText(raw.name, 'name'),
    email: optionalText(raw.email, 'email'),
    phone: optionalText(raw.phone, 'phone'),
    emailVerified: raw.email_verified === true,
    emailVerifiedAt: optionalDate(raw.email_verified_at, 'email_verified_at'),
    isActive: raw.is_active !== false,
    createdAt: optionalDate(raw.created_at, 'created_at'),
    termsVersion: optionalText(raw.terms_version, 'terms_version'),
    termsAcceptedAt: optionalDate(raw.terms_accepted_at, 'terms_accepted_at'),
  };
}

function parseTicket(raw: unknown): PersonTicket {
  if (!isObject(raw)) throw new InvalidResponseError('ticket');
  return {
    id: integer(raw.id, 'ticket id'),
    tier: optionalText(raw.tier, 'tier'),
    status: text(raw.status, 'status'),
    paidAt: optionalDate(raw.paid_at, 'paid_at'),
    checkedInAt: optionalDate(raw.checked_in_at, 'checked_in_at'),
    shirtSize: optionalText(raw.shirt_size, 'shirt_size'),
    createdAt: date(raw.created_at, 'created_at'),
    dietary: parseDietary(raw.dietary),
  };
}

function parseDietary(raw: unknown): DietaryChoices | null {
  if (raw === null || raw === undefined) return null;
  if (!isObject(raw)) throw new InvalidResponseError('dietary');
  const chosen = Object.fromEntries(DIETARY_OPTIONS.map(({ key }) => [key, raw[key] === true])) as Record<DietaryOption, boolean>;
  return { ...chosen, other: optionalText(raw.other, 'dietary other') };
}

function parseStudent(raw: unknown): PersonStudent {
  if (!isObject(raw)) throw new InvalidResponseError('student');
  const proof = raw.proof;
  if (proof != null && !isObject(proof)) throw new InvalidResponseError('proof');
  return {
    status: text(raw.status, 'status'),
    verifiedAt: optionalDate(raw.verified_at, 'verified_at'),
    proof: proof
      ? {
          status: text(proof.status, 'status'),
          submittedAt: date(proof.submitted_at, 'submitted_at'),
          decidedAt: optionalDate(proof.decided_at, 'decided_at'),
        }
      : null,
  };
}

function parsePayment(raw: unknown): PersonPayment {
  if (!isObject(raw)) throw new InvalidResponseError('payment');
  return {
    reference: text(raw.reference, 'reference'),
    tierName: optionalText(raw.tier_name, 'tier_name'),
    amountCents: integer(raw.amount_cents, 'amount_cents'),
    quantity: integer(raw.quantity, 'quantity'),
    status: text(raw.status, 'status'),
    discountCode: optionalText(raw.discount_code, 'discount_code'),
    createdAt: date(raw.created_at, 'created_at'),
    confirmedAt: optionalDate(raw.confirmed_at, 'confirmed_at'),
  };
}

export function parsePersonDetail(raw: unknown): PersonDetail {
  if (!isObject(raw)) throw new InvalidResponseError('person detail');
  return {
    id: integer(raw.id, 'id'),
    contactHidden: raw.contact_hidden === true,
    account: parseAccount(raw.account),
    tickets: parseList(raw.tickets, parseTicket, 'tickets'),
    student: parseStudent(raw.student),
    payments: parseList(raw.payments, parsePayment, 'payments'),
    paymentsHidden: raw.payments_hidden === true,
    timeline: parseList(
      raw.timeline,
      (entry) => {
        if (!isObject(entry)) throw new InvalidResponseError('timeline entry');
        return { at: date(entry.at, 'at'), kind: text(entry.kind, 'kind') };
      },
      'timeline',
    ),
    resendVerificationAfter: optionalDate(raw.resend_verification_after, 'resend_verification_after'),
    resendTicketAfter: optionalDate(raw.resend_ticket_after, 'resend_ticket_after'),
  };
}

export const fetchPerson = (id: number, signal?: AbortSignal) =>
  adminApi.get<unknown>(`/people/${id}`, { signal }).then(parsePersonDetail);

// ── Faturação (à parte: cada abertura fica no registo de ações) ──────────────────────────────

export interface BillingItem {
  reference: string;
  nif: string | null;
  street: string | null;
  postalCode: string | null;
  city: string | null;
}

export const fetchBilling = (id: number, signal?: AbortSignal) =>
  adminApi.get<unknown>(`/people/${id}/billing`, { signal }).then((raw) => {
    if (!isObject(raw)) throw new InvalidResponseError('billing');
    return parseList(
      raw.items,
      (item): BillingItem => {
        if (!isObject(item)) throw new InvalidResponseError('billing item');
        return {
          reference: text(item.reference, 'reference'),
          nif: optionalText(item.nif, 'nif'),
          street: optionalText(item.street, 'street'),
          postalCode: optionalText(item.postal_code, 'postal_code'),
          city: optionalText(item.city, 'city'),
        };
      },
      'billing items',
    );
  });

/** Corrige só o nome. Devolve se mudou (o mesmo nome outra vez não muda nada nem fica no registo). */
export const fixName = (id: number, name: string) =>
  adminApi.patch<unknown>(`/people/${id}`, { name }).then((raw) => {
    if (!isObject(raw) || typeof raw.changed !== 'boolean') throw new InvalidResponseError('name fix');
    return raw.changed;
  });

/** Põe na fila outra vez um email da pessoa: sempre para o email da conta, e a resposta nunca traz o link nem o QR. */
export const resendEmail = (id: number, kind: 'verification' | 'ticket') =>
  adminApi
    .post<unknown>(`/people/${id}/${kind === 'verification' ? 'resend-verification' : 'resend-ticket-email'}`)
    .then((raw) => {
      if (!isObject(raw) || raw.queued !== true) throw new InvalidResponseError('email resend');
    });
