import { adminApi } from '../adminApi';
import { InvalidResponseError, date, isObject, optionalText, parseList, text } from '../parse';

export { InvalidResponseError };

export interface PaymentRow {
  reference: string;
  personId: number;
  /** `null` quando quem lê não pode ver contactos (`contactHidden`). */
  personName: string | null;
  contactHidden: boolean;
  tierName: string | null;
  quantity: number;
  amountCents: number;
  /** `pending`, `confirmed`, `refund_due`, `refunded`, `failed` ou `expired`; um código novo vê-se como veio. */
  status: string;
  /** À espera e já com o prazo passado: o site resolve-os sozinho, a lista só os põe à vista. */
  overdue: boolean;
  createdAt: Date;
  confirmedAt: Date | null;
}

export interface PaymentsPage {
  items: PaymentRow[];
  /** Pedir com `beforeId` para a página mais antiga; `null` na última. */
  nextBeforeId: number | null;
}

export interface PaymentsFilters {
  /** O que se escreveu na pesquisa: vai no corpo de um POST, nunca no URL. */
  query?: string;
  tier?: string;
  /** `pending`, `confirmed`, `refund_due`, `refunded` ou `closed` (falhados e expirados). */
  status?: string;
}

export interface PaymentDetail extends PaymentRow {
  provider: string;
  /** O identificador do pagamento no fornecedor (Stripe), para o achar no painel dele. */
  providerReference: string | null;
  discountCode: string | null;
  expiresAt: Date;
  /** `paid`, `pending` ou `cancelled`; `null` se este pagamento não emitiu bilhete. */
  ticketStatus: string | null;
  /** A ficha da pessoa só se abre com `people.search`. */
  personLinked: boolean;
}

const integer = (value: unknown, what: string): number => {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new InvalidResponseError(what);
  return value;
};

const optionalDate = (value: unknown, what: string): Date | null => (value == null ? null : date(value, what));

function parseRow(raw: unknown): PaymentRow {
  if (!isObject(raw)) throw new InvalidResponseError('payment');
  return {
    reference: text(raw.reference, 'reference'),
    personId: integer(raw.person_id, 'person_id'),
    personName: optionalText(raw.person_name, 'person_name'),
    contactHidden: raw.contact_hidden === true,
    tierName: optionalText(raw.tier_name, 'tier_name'),
    quantity: integer(raw.quantity, 'quantity'),
    amountCents: integer(raw.amount_cents, 'amount_cents'),
    status: text(raw.status, 'status'),
    overdue: raw.overdue === true,
    createdAt: date(raw.created_at, 'created_at'),
    confirmedAt: optionalDate(raw.confirmed_at, 'confirmed_at'),
  };
}

export const parsePaymentRow = parseRow;

export function parsePaymentsPage(raw: unknown): PaymentsPage {
  if (!isObject(raw)) throw new InvalidResponseError('payments page');
  const next = raw.next_before_id;
  return {
    items: parseList(raw.items, parseRow, 'payments items'),
    nextBeforeId: next == null ? null : integer(next, 'next_before_id'),
  };
}

export function parsePaymentDetail(raw: unknown): PaymentDetail {
  if (!isObject(raw)) throw new InvalidResponseError('payment');
  return {
    ...parseRow(raw),
    provider: text(raw.provider, 'provider'),
    providerReference: optionalText(raw.provider_reference, 'provider_reference'),
    discountCode: optionalText(raw.discount_code, 'discount_code'),
    expiresAt: date(raw.expires_at, 'expires_at'),
    ticketStatus: optionalText(raw.ticket_status, 'ticket_status'),
    personLinked: raw.person_linked === true,
  };
}

const PAGE_SIZE = 50;

/**
 * Uma página da lista de pagamentos, do mais recente para o mais antigo. Sem texto, os filtros vão num GET.
 * Com texto, é um POST: o que se escreveu (um nome, um email) vai no corpo e não num URL que os logs guardam.
 */
export function fetchPayments(options: { filters?: PaymentsFilters; beforeId?: number | null; signal?: AbortSignal } = {}) {
  const { query: typed, tier, status } = options.filters ?? {};
  if (typed) {
    const body: Record<string, unknown> = { q: typed, limit: PAGE_SIZE };
    if (options.beforeId) body.before_id = options.beforeId;
    if (tier) body.tier = tier;
    if (status) body.status = status;
    return adminApi.post<unknown>('/payments/search', body, { signal: options.signal }).then(parsePaymentsPage);
  }
  const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (options.beforeId) query.set('before_id', String(options.beforeId));
  if (tier) query.set('tier', tier);
  if (status) query.set('status', status);
  return adminApi.get<unknown>(`/payments?${query}`, { signal: options.signal }).then(parsePaymentsPage);
}

export function fetchPayment(reference: string, signal?: AbortSignal) {
  return adminApi.get<unknown>(`/payments/${encodeURIComponent(reference)}`, { signal }).then(parsePaymentDetail);
}

export interface PaymentRefunded {
  reference: string;
  amountCents: number;
  /** O bilhete deste pagamento ficou cancelado e o lugar livre. */
  ticketCancelled: boolean;
  /** Já estava reembolsado: nada se fez agora. */
  alreadyRefunded: boolean;
}

/**
 * Devolve o dinheiro de um pagamento pelo Stripe (`payments.refund`). O motivo vem de uma lista fechada.
 * Pede a palavra-passe outra vez se já passaram 5 minutos (o diálogo é o de `adminApi`).
 */
export const refundPayment = (reference: string, reason: string) =>
  adminApi.post<unknown>(`/payments/${encodeURIComponent(reference)}/refund`, { reason }).then((raw): PaymentRefunded => {
    if (!isObject(raw) || raw.status !== 'refunded') throw new InvalidResponseError('refund');
    return {
      reference: text(raw.reference, 'reference'),
      amountCents: integer(raw.amount_cents, 'amount_cents'),
      ticketCancelled: raw.ticket_cancelled === true,
      alreadyRefunded: raw.already_refunded === true,
    };
  });

export interface PaymentSyncOutcome {
  reference: string;
  /** `synced`, `refund_due`, `already_counted`, `not_paid_at_stripe` ou `not_found_at_stripe`. */
  outcome: 'synced' | 'refund_due' | 'already_counted' | 'not_paid_at_stripe' | 'not_found_at_stripe';
  status: string;
  stripeStatus: string | null;
  ticketIssued: boolean;
}

const SYNC_OUTCOMES = ['synced', 'refund_due', 'already_counted', 'not_paid_at_stripe', 'not_found_at_stripe'] as const;

/**
 * Pergunta ao Stripe por um pagamento que o site não conta e, se ele o recebeu, conta-o (`payments.reconcile`).
 * Pede a palavra-passe outra vez se já passaram 5 minutos (o diálogo é o de `adminApi`).
 */
export const syncPayment = (reference: string) =>
  adminApi.post<unknown>(`/payments/${encodeURIComponent(reference)}/sync`).then((raw): PaymentSyncOutcome => {
    if (!isObject(raw)) throw new InvalidResponseError('sync');
    const outcome = SYNC_OUTCOMES.find((known) => known === raw.outcome);
    if (!outcome) throw new InvalidResponseError('sync outcome');
    return {
      reference: text(raw.reference, 'reference'),
      outcome,
      status: text(raw.status, 'status'),
      stripeStatus: optionalText(raw.stripe_status, 'stripe_status'),
      ticketIssued: raw.ticket_issued === true,
    };
  });
