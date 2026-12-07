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

export const paymentPath = (reference: string) => `/admin/pagamentos/${encodeURIComponent(reference)}`;

/** Quem o pagamento é: o nome, ou o número da conta quando o teu departamento não vê contactos. */
export const personLabel = (payment: Pick<PaymentRow, 'personName' | 'personId' | 'contactHidden'>) =>
  payment.contactHidden || !payment.personName ? `Conta n.º ${payment.personId}` : payment.personName;

