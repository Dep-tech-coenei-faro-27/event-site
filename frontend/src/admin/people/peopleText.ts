import { TICKET_NAMES, isTicketSlug } from '../../data/Tickets';
import { formatDateTime } from '../format';

/** O nome da modalidade; um código que este frontend não conhece vê-se como veio. */
export const tierLabel = (tier: string | null): string => (tier === null ? '—' : isTicketSlug(tier) ? TICKET_NAMES[tier] : tier);

export const TIER_OPTIONS = Object.entries(TICKET_NAMES).map(([value, label]) => ({ value, label }));

export const TICKET_STATUS_OPTIONS = [
  { value: 'paid', label: 'Pago' },
  { value: 'pending', label: 'Por pagar' },
  { value: 'cancelled', label: 'Cancelado' },
  { value: 'none', label: 'Sem bilhete' },
] as const;

const TICKET_STATUS: Record<string, string> = { paid: 'Pago', pending: 'Por pagar', cancelled: 'Cancelado' };
export const ticketStatusLabel = (status: string | null): string => (status === null ? 'Sem bilhete' : (TICKET_STATUS[status] ?? status));

export const STUDENT_OPTIONS = [
  { value: 'none', label: 'Sem comprovativo' },
  { value: 'submitted', label: 'Em análise' },
  { value: 'verified', label: 'Verificado' },
  { value: 'rejected', label: 'Recusado' },
] as const;

const STUDENT: Record<string, string> = {
  none: 'Sem comprovativo',
  pending: 'Sem comprovativo',
  submitted: 'Em análise',
  verified: 'Verificado',
  rejected: 'Recusado',
};
export const studentLabel = (status: string): string => STUDENT[status] ?? status;

const PROOF: Record<string, string> = {
  submitted: 'à espera de decisão',
  auto_verified: 'aprovado pela leitura automática',
  verified: 'aprovado',
  approved: 'aprovado',
  rejected: 'recusado',
};
export const proofLabel = (status: string): string => PROOF[status] ?? status;

const PAYMENT: Record<string, string> = {
  pending: 'Por pagar',
  confirmed: 'Confirmado',
  failed: 'Falhou',
  expired: 'Expirou',
  refund_due: 'A reembolsar',
  refunded: 'Reembolsado',
};
export const paymentStatusLabel = (status: string): string => PAYMENT[status] ?? status;
/** Falhou, expirou ou foi devolvido: já não vale. Por pagar, confirmado e a reembolsar ainda pedem atenção. */
export const isOldPayment = (status: string): boolean => status === 'failed' || status === 'expired' || status === 'refunded';

const TIMELINE: Record<string, string> = {
  account_created: 'Criou a conta',
  email_verified: 'Confirmou o email',
  payment_started: 'Começou um pagamento',
  payment_confirmed: 'Pagamento confirmado',
  ticket_paid: 'Bilhete pago',
  ticket_cancelled: 'Bilhete cancelado',
  checked_in: 'Entrou no evento (check-in)',
  proof_submitted: 'Enviou o comprovativo de estudante',
  proof_auto_verified: 'Comprovativo aprovado pela leitura automática',
  proof_approved: 'Comprovativo aprovado pela equipa',
  proof_rejected: 'Comprovativo recusado pela equipa',
};
export const timelineLabel = (kind: string): string => TIMELINE[kind] ?? kind;

const EURO = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' });
export const formatEuros = (cents: number): string => EURO.format(cents / 100);

export const orDash = (value: Date | null): string => (value ? formatDateTime(value) : '—');

export const MAX_NAME = 255;

/** O que o servidor também recusa: vazio, sem nenhuma letra, ou com < ou >. */
export function nameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'Escreve o nome.';
  if (trimmed.length > MAX_NAME) return `O nome não pode ter mais de ${MAX_NAME} letras.`;
  if (/[<>]/.test(trimmed)) return 'O nome não pode ter os sinais < nem >.';
  if (!/\p{L}/u.test(trimmed)) return 'O nome tem de ter pelo menos uma letra.';
  return null;
}

