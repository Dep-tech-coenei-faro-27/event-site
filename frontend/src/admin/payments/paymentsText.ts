import { BADGE, BADGE_INFO, BADGE_WARN } from '../ui/styles';
import type { PaymentRow } from './paymentsApi';

export { paymentStatusLabel } from '../people/peopleText';

/** As opções do menu de estado da lista: o valor é o que o servidor filtra (sem opção = todos). */
export const STATUS_FILTERS = [
  { value: 'confirmed', label: 'Confirmados' },
  { value: 'pending', label: 'Por pagar' },
  { value: 'refund_due', label: 'A reembolsar' },
  { value: 'refunded', label: 'Reembolsados' },
  { value: 'closed', label: 'Falhados e expirados' },
] as const;

const BADGES: Record<string, string> = {
  confirmed: 'badge b-ok',
  pending: BADGE_WARN,
  refund_due: 'badge b-bad',
  refunded: BADGE_INFO,
};
/** A cor da etiqueta de um estado (a cor nunca é a única pista: a etiqueta tem sempre o texto). */
export const statusBadge = (status: string): string => BADGES[status] ?? BADGE;

const TICKET: Record<string, string> = { paid: 'Pago', pending: 'Por pagar', cancelled: 'Cancelado' };
export const paymentTicketLabel = (status: string | null): string => (status === null ? 'Este pagamento não emitiu bilhete' : (TICKET[status] ?? status));

const PROVIDERS: Record<string, string> = { stripe: 'Stripe' };
export const providerLabel = (provider: string): string => PROVIDERS[provider] ?? provider;

/** Os motivos de um reembolso: o valor é o que o servidor aceita; só com «Outro motivo» se escreve qual. */
export const REFUND_REASONS = [
  { value: 'no_seat', label: 'Sem lugar (já tinha bilhete ou esgotou)' },
  { value: 'duplicate', label: 'Pagamento duplicado' },
  { value: 'site_error', label: 'Erro do site' },
  { value: 'other', label: 'Outro motivo' },
] as const;

export const refundReasonLabel = (reason: string): string => REFUND_REASONS.find((r) => r.value === reason)?.label ?? reason;

/** Só se devolve o que chegou: à espera de devolução, ou pago (e então o bilhete deste pagamento cancela-se). */
export const isRefundable = (status: string): boolean => status === 'refund_due' || status === 'confirmed';

/** Um pagamento do Stripe que o site não conta (por pagar, falhado ou expirado): pode ter dinheiro que o site não viu. */
export const isSyncable = (payment: Pick<PaymentRow, 'status'> & { provider: string }): boolean =>
  payment.provider === 'stripe' && ['pending', 'failed', 'expired'].includes(payment.status);

export const paymentPath = (reference: string) => `/admin/pagamentos/${encodeURIComponent(reference)}`;

/** Quem o pagamento é: o nome, ou o número da conta quando o teu departamento não vê contactos. */
export const personLabel = (payment: Pick<PaymentRow, 'personName' | 'personId' | 'contactHidden'>) =>
  payment.contactHidden || !payment.personName ? `Conta n.º ${payment.personId}` : payment.personName;


/** Os motivos de um reembolso parcial; só com «Outro motivo» se escreve qual. */
export const PARTIAL_REFUND_REASONS = [
  { value: 'cannot_attend', label: 'Não pode vir' },
  { value: 'personal_or_health', label: 'Motivo pessoal ou de saúde' },
  { value: 'other', label: 'Outro motivo' },
] as const;

export const partialRefundReasonLabel = (reason: string): string =>
  PARTIAL_REFUND_REASONS.find((r) => r.value === reason)?.label ?? refundReasonLabel(reason);

const REFUND_KINDS: Record<string, string> = { full: 'Total', partial: 'Parcial', registered: 'Feito no Stripe' };
export const refundKindLabel = (kind: string): string => REFUND_KINDS[kind] ?? kind;

/** «2027-01-05» → «05/01/2027» (é um dia, não um instante: não passa por fusos). */
export const formatDay = (day: string): string => {
  const [year, month, date] = day.split('-');
  return year && month && date ? `${date}/${month}/${year}` : day;
};

/** «12,50» ou «12.5» → 1250 cêntimos; `null` se não for um valor com no máximo duas casas. */
export function parseEuros(text: string): number | null {
  const match = /^(\d{1,5})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}
