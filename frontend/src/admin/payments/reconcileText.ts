import { formatEuros } from '../people/peopleText';
import type { ReconcileFinding } from './reconcileApi';
import { paymentStatusLabel } from './paymentsText';

const eur = (cents: number | null) => (cents === null ? 'um valor desconhecido' : formatEuros(cents));

/** O que se passa com um pagamento, numa frase (cada `kind` vem do servidor como código estável). */
export function describeFinding(f: ReconcileFinding): string {
  const site = paymentStatusLabel(f.siteStatus);
  const body = (() => {
    switch (f.kind) {
      case 'not_counted':
        return `O Stripe recebeu ${eur(f.stripeAmountCents)} e o site não o contou: está como «${site}», sem bilhete. Abre o pagamento e usa «Sincronizar com o Stripe».`;
      case 'amount_differs':
        return `O Stripe recebeu ${eur(f.stripeAmountCents)} e o site cobrou ${eur(f.siteAmountCents)}.`;
      case 'not_at_stripe':
        return `O site conta este pagamento como «${site}» e o Stripe não recebeu o dinheiro (ou nem o conhece).`;
      case 'unknown_to_site':
        return `O Stripe recebeu ${eur(f.stripeAmountCents)} de um pagamento que o site não conhece.`;
      case 'refunded_ticket_valid':
        return 'Reembolsado por inteiro no Stripe, mas o bilhete continua válido no site.';
      case 'partial_refund_ticket_valid':
        return `Reembolso parcial de ${eur(f.stripeRefundedCents)} no Stripe: o bilhete continua válido até o retirares à mão.`;
      case 'ticket_cancelled_partial':
        return `Bilhete cancelado no site; o Stripe devolveu ${eur(f.stripeRefundedCents)} de ${eur(f.stripeAmountCents)} (reembolso parcial, ou nenhum).`;
      case 'refund_done_still_due':
        return 'Já reembolsado no Stripe, mas o site ainda diz «A reembolsar».';
      case 'refund_not_registered':
        return `O Stripe devolveu ${eur(f.stripeRefundedCents)}, mas o site tem registado outro valor: confirma no painel do Stripe e regista a diferença.`;
      case 'disputed':
        return 'Disputa aberta pelo banco da pessoa (chargeback): responde no painel do Stripe antes do prazo. O site não sabe desta disputa.';
      case 'waiting_refund':
        return 'Chegou dinheiro mas não há bilhete para dar: está à espera de ser reembolsado.';
      default:
        return 'Há qualquer coisa que não bate neste pagamento. Vê-o no painel do Stripe.';
    }
  })();
  return f.recent ? `Muito recente, o site pode ainda estar a apanhar o Stripe. ${body}` : body;
}
