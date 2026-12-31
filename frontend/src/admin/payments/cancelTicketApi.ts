import { adminApi } from '../adminApi';
import { InvalidResponseError, isObject, text } from '../parse';

export { InvalidResponseError };

/** Os motivos para retirar um bilhete: uma lista; só com «Outro motivo» se escreve qual. */
export const CANCEL_REASONS = [
  { value: 'partial_refund_by_hand', label: 'Reembolso parcial feito no Stripe' },
  { value: 'dispute_lost', label: 'Disputa perdida' },
  { value: 'not_at_stripe', label: 'O Stripe não tem o pagamento' },
  { value: 'other', label: 'Outro motivo' },
] as const;

export interface TicketCancelled {
  reference: string;
  alreadyCancelled: boolean;
}

/**
 * Retira o bilhete de um pagamento sem devolver dinheiro (`tickets.cancel`). Nunca fala com o Stripe.
 * Pede a palavra-passe outra vez se já passaram 5 minutos (o diálogo é o de `adminApi`).
 */
export const cancelTicket = (reference: string, reason: string, note?: string) =>
  adminApi.post<unknown>(`/payments/${encodeURIComponent(reference)}/cancel-ticket`, { reason, note }).then((raw): TicketCancelled => {
    if (!isObject(raw) || raw.status !== 'refunded') throw new InvalidResponseError('cancel ticket');
    return { reference: text(raw.reference, 'reference'), alreadyCancelled: raw.already_cancelled === true };
  });
