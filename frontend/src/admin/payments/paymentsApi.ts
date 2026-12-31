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
  /** Cada vez que o dinheiro voltou (por inteiro ou em parte), do mais antigo para o mais recente. */
  refunds: PaymentRefundRow[];
}

export interface PaymentRefundRow {
  /** `full`, `partial` ou `registered` (feito à mão no Stripe e registado aqui). */
  kind: string;
  amountCents: number;
  reason: string;
  /** O dia do pedido por email, como o servidor o dá (AAAA-MM-DD). */
  requestedOn: string | null;
  /** `started` (a meio: o Stripe pode não ter chegado a fazer) ou `done`. */
  status: string;
  createdAt: Date;
  doneAt: Date | null;
  /** Só com acesso a contactos. */
  byName: string | null;
  /** Só num reembolso parcial a meio: a chave com que se retoma. */
  resumeKey: string | null;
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

function parseRefund(raw: unknown): PaymentRefundRow {
  if (!isObject(raw)) throw new InvalidResponseError('refund row');
  return {
    kind: text(raw.kind, 'kind'),
    amountCents: integer(raw.amount_cents, 'amount_cents'),
    reason: text(raw.reason, 'reason'),
    requestedOn: optionalText(raw.requested_on, 'requested_on'),
    status: text(raw.status, 'status'),
    createdAt: date(raw.created_at, 'created_at'),
    doneAt: optionalDate(raw.done_at, 'done_at'),
    byName: optionalText(raw.by_name, 'by_name'),
    resumeKey: optionalText(raw.resume_key, 'resume_key'),
  };
}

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
    // Um servidor mais antigo não manda a lista: é como se nada tivesse voltado.
    refunds: raw.refunds == null ? [] : parseList(raw.refunds, parseRefund, 'refunds'),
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
 * Devolve o dinheiro de um pagamento pelo Stripe (`payments.refund`). O motivo vem de uma lista; `note` diz qual, com `other`.
 * Pede a palavra-passe outra vez se já passaram 5 minutos (o diálogo é o de `adminApi`).
 */
export const refundPayment = (reference: string, reason: string, note?: string) =>
  adminApi.post<unknown>(`/payments/${encodeURIComponent(reference)}/refund`, { reason, note }).then((raw): PaymentRefunded => {
    if (!isObject(raw) || raw.status !== 'refunded') throw new InvalidResponseError('refund');
    return {
      reference: text(raw.reference, 'reference'),
      amountCents: integer(raw.amount_cents, 'amount_cents'),
      ticketCancelled: raw.ticket_cancelled === true,
      alreadyRefunded: raw.already_refunded === true,
    };
  });

export interface PaymentPartRefunded {
  reference: string;
  chargedCents: number;
  refundedCents: number;
  /** O bilhete ficou retirado e o lugar livre. */
  ticketCancelled: boolean;
  /** O mesmo pedido já tinha sido feito: nada se fez agora. */
  alreadyDone: boolean;
  /** Um reembolso que tinha ficado a meio acabou agora. */
  resumed: boolean;
}

export interface PartialRefundRequest {
  amountCents: number;
  /** `cannot_attend`, `personal_or_health` ou `other`. */
  reason: string;
  /** Qual é o motivo, só com `other` (e não vai quando se retoma um pedido a meio). */
  note?: string;
  /** O dia em que a pessoa pediu por email (AAAA-MM-DD). */
  requestedOn: string;
}

/**
 * Devolve parte do dinheiro pelo Stripe e retira o bilhete (`payments.refund` e `tickets.cancel`).
 * `key` identifica este pedido: repetir com a mesma chave nunca devolve duas vezes.
 */
export const partialRefundPayment = (reference: string, request: PartialRefundRequest, key: string) =>
  adminApi
    .post<unknown>(
      `/payments/${encodeURIComponent(reference)}/partial-refund`,
      { amount_cents: request.amountCents, reason: request.reason, note: request.note, requested_on: request.requestedOn },
      { idempotencyKey: key },
    )
    .then((raw): PaymentPartRefunded => {
      if (!isObject(raw) || typeof raw.refunded_cents !== 'number') throw new InvalidResponseError('partial refund');
      return {
        reference: text(raw.reference, 'reference'),
        chargedCents: integer(raw.charged_cents, 'charged_cents'),
        refundedCents: integer(raw.refunded_cents, 'refunded_cents'),
        ticketCancelled: raw.ticket_cancelled === true,
        alreadyDone: raw.already_done === true,
        resumed: raw.resumed === true,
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
