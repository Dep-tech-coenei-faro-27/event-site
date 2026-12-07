import { adminApi } from '../adminApi';
import { InvalidResponseError, date, isObject, optionalText, parseList, text } from '../parse';

export { InvalidResponseError };

/** Um pagamento que não bate (`problem`) ou que merece uma vista de olhos (`info`). Nunca nome, email nem NIF. */
export interface ReconcileFinding {
  level: 'problem' | 'info';
  /** O que se passa, como código estável; a frase escreve-se em `reconcileText.ts`. */
  kind: string;
  /** Muito recente: o site pode ainda estar a apanhar o Stripe. */
  recent: boolean;
  reference: string;
  paymentIntent: string;
  /** Vazio quando o site não conhece este pagamento. */
  siteStatus: string;
  siteAmountCents: number | null;
  stripeStatus: string;
  stripeAmountCents: number | null;
  stripeRefundedCents: number;
  /** Não estava na conferência anterior. */
  isNew: boolean;
}

export interface ReconcileTotals {
  stripePaid: number;
  stripeCents: number;
  stripeRefundedCents: number;
  siteCounted: number;
  siteCents: number;
  /** Pagamentos de outros produtos da mesma conta do Stripe, fora da conta. */
  otherPaid: number;
}

export interface ReconcileRunSummary {
  id: number;
  ranAt: Date;
  ranBy: string | null;
  problems: number;
  infos: number;
}

export interface ReconcileRun extends ReconcileRunSummary {
  totals: ReconcileTotals;
  findings: ReconcileFinding[];
  /** Com que conferência se comparou para dizer o que é novo; `null` se não houve com quê. */
  comparedWith: Date | null;
  /** Achados que não ficaram guardados (eram demasiados); as contagens estão completas. */
  findingsLeftOut: number;
}

export interface ReconcileLatest {
  latest: ReconcileRun | null;
  /** As conferências anteriores, da mais recente para a mais antiga. */
  previous: ReconcileRunSummary[];
}

const integer = (value: unknown, what: string): number => {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new InvalidResponseError(what);
  return value;
};

const optionalInteger = (value: unknown, what: string): number | null => (value == null ? null : integer(value, what));

function parseFinding(raw: unknown): ReconcileFinding {
  if (!isObject(raw)) throw new InvalidResponseError('finding');
  if (raw.level !== 'problem' && raw.level !== 'info') throw new InvalidResponseError('level');
  return {
    level: raw.level,
    kind: text(raw.kind, 'kind'),
    recent: raw.recent === true,
    reference: text(raw.reference, 'reference'),
    paymentIntent: text(raw.payment_intent, 'payment_intent'),
    siteStatus: text(raw.site_status, 'site_status'),
    siteAmountCents: optionalInteger(raw.site_amount_cents, 'site_amount_cents'),
    stripeStatus: text(raw.stripe_status, 'stripe_status'),
    stripeAmountCents: optionalInteger(raw.stripe_amount_cents, 'stripe_amount_cents'),
    stripeRefundedCents: integer(raw.stripe_refunded_cents, 'stripe_refunded_cents'),
    isNew: raw.is_new === true,
  };
}

function parseTotals(raw: unknown): ReconcileTotals {
  if (!isObject(raw)) throw new InvalidResponseError('totals');
  return {
    stripePaid: integer(raw.stripe_paid, 'stripe_paid'),
    stripeCents: integer(raw.stripe_cents, 'stripe_cents'),
    stripeRefundedCents: integer(raw.stripe_refunded_cents, 'stripe_refunded_cents'),
    siteCounted: integer(raw.site_counted, 'site_counted'),
    siteCents: integer(raw.site_cents, 'site_cents'),
    otherPaid: integer(raw.other_paid, 'other_paid'),
  };
}

function parseSummary(raw: unknown): ReconcileRunSummary {
  if (!isObject(raw)) throw new InvalidResponseError('reconcile run');
  return {
    id: integer(raw.id, 'id'),
    ranAt: date(raw.ran_at, 'ran_at'),
    ranBy: optionalText(raw.ran_by, 'ran_by'),
    problems: integer(raw.problems, 'problems'),
    infos: integer(raw.infos, 'infos'),
  };
}

export function parseReconcileRun(raw: unknown): ReconcileRun {
  if (!isObject(raw)) throw new InvalidResponseError('reconcile run');
  return {
    ...parseSummary(raw),
    totals: parseTotals(raw.totals),
    findings: parseList(raw.findings, parseFinding, 'findings'),
    comparedWith: raw.compared_with == null ? null : date(raw.compared_with, 'compared_with'),
    findingsLeftOut: integer(raw.findings_left_out, 'findings_left_out'),
  };
}

export function parseReconcileLatest(raw: unknown): ReconcileLatest {
  if (!isObject(raw)) throw new InvalidResponseError('reconcile latest');
  return {
    latest: raw.latest == null ? null : parseReconcileRun(raw.latest),
    previous: parseList(raw.previous, parseSummary, 'previous'),
  };
}

/** O último resultado guardado (não chama o Stripe). */
export const fetchLatestReconcile = (signal?: AbortSignal) =>
  adminApi.get<unknown>('/payments/reconcile/latest', { signal }).then(parseReconcileLatest);

/** Lê o Stripe, compara com o site e guarda o resultado. Pede a palavra-passe se já passaram 5 minutos. */
export const runReconcile = () => adminApi.post<unknown>('/payments/reconcile').then(parseReconcileRun);
