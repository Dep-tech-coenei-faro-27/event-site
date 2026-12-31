import { useState } from 'react';
import { AdminError } from '../adminApi';
import { retryAfterMessage } from '../../utils/RetryAfter';
import { formatEuros } from '../people/peopleText';
import ChoiceDialog from '../ui/ChoiceDialog';
import StatusMessage from '../ui/StatusMessage';
import { BTN_DANGER, H2, HINT } from '../ui/styles';
import { InvalidResponseError, refundPayment, type PaymentDetail } from './paymentsApi';
import { REFUND_REASONS, personLabel } from './paymentsText';

function failure(error: unknown): string {
  if (error instanceof InvalidResponseError) return 'A resposta do servidor não é a esperada. Confirma o estado do pagamento antes de repetir.';
  if (error instanceof AdminError) {
    if (error.status === 429) return retryAfterMessage(error.retryAfter, 'Demasiados reembolsos seguidos.');
    return error.message;
  }
  return 'Não foi possível contactar o servidor. Confirma o estado do pagamento antes de repetir.';
}

/**
 * Reembolsar o pagamento (`payments.refund`): só quando chegou dinheiro (a reembolsar ou confirmado).
 * Com bilhete, o bilhete deste pagamento fica cancelado e o lugar livre. O motivo é de uma lista; a
 * palavra-passe pede-se se já passaram 5 minutos; o servidor regista quem pediu e porquê antes de falar
 * com o Stripe. Repetir é seguro (um pagamento já reembolsado só diz que já estava).
 */
export default function RefundCard({ payment, onDone }: { payment: PaymentDetail; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const hasTicket = payment.ticketStatus === 'paid' || payment.ticketStatus === 'pending';
  const person = personLabel(payment);
  const amount = formatEuros(payment.amountCents);

  const confirm = (reason: string, note?: string) => {
    setBusy(true);
    setError(null);
    refundPayment(payment.reference, reason, note).then(
      (result) => {
        setBusy(false);
        setAsking(false);
        setDone(
          result.alreadyRefunded
            ? 'Este pagamento já estava reembolsado.'
            : `Reembolsado: ${formatEuros(result.amountCents)}.${result.ticketCancelled ? ' O bilhete ficou cancelado e o lugar livre.' : ''}`,
        );
        onDone();
      },
      (failed: unknown) => {
        setBusy(false);
        setError(failure(failed));
      },
    );
  };

  return (
    <section aria-labelledby="payment-refund-title" className="card">
      <h2 id="payment-refund-title" className={H2}>
        Reembolso
      </h2>
      <p className={HINT} style={{ margin: '8px 0 12px' }}>
        {payment.status === 'refund_due'
          ? 'Este pagamento chegou mas não há bilhete para dar: o dinheiro tem de voltar à pessoa.'
          : 'Só por erro nosso: quem já tem bilhete não tem reembolso. Fica registado quem o fez e porquê.'}
      </p>
      <StatusMessage kind="success" message={done} />
      <button type="button" className={BTN_DANGER} onClick={() => { setError(null); setAsking(true); }}>
        Reembolsar…
      </button>
      {asking && (
        <ChoiceDialog
          title="Reembolsar este pagamento"
          description={
            <>
              Vais devolver <strong>{amount}</strong> de {payment.reference} ({person}) pelo Stripe.
              {hasTicket && ' O bilhete deste pagamento fica cancelado e o lugar fica livre: a pessoa poderá comprar outra vez.'} Isto não
              se desfaz.
            </>
          }
          confirmLabel={`Reembolsar ${amount}`}
          danger
          busy={busy}
          error={error}
          field={{ label: 'Motivo', placeholder: 'Escolhe o motivo', options: REFUND_REASONS, written: true }}
          onConfirm={confirm}
          onCancel={() => setAsking(false)}
        />
      )}
    </section>
  );
}
