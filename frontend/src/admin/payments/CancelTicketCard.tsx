import { useState } from 'react';
import { AdminError } from '../adminApi';
import { retryAfterMessage } from '../../utils/RetryAfter';
import { formatEuros } from '../people/peopleText';
import ChoiceDialog from '../ui/ChoiceDialog';
import StatusMessage from '../ui/StatusMessage';
import { BTN_DANGER, H2, HINT } from '../ui/styles';
import { CANCEL_REASONS, cancelTicket, InvalidResponseError } from './cancelTicketApi';
import type { PaymentDetail } from './paymentsApi';
import { personLabel } from './paymentsText';

function failure(error: unknown): string {
  if (error instanceof InvalidResponseError) return 'A resposta do servidor não é a esperada. Atualiza a página para ver o estado do bilhete.';
  if (error instanceof AdminError) {
    if (error.status === 429) return retryAfterMessage(error.retryAfter, 'Demasiados bilhetes retirados seguidos.');
    return error.message;
  }
  return 'Não foi possível contactar o servidor. Atualiza a página para ver o estado do bilhete.';
}

/**
 * Retirar o bilhete deste pagamento (`tickets.cancel`), **sem devolver dinheiro**: para quando o dinheiro já foi tratado fora do
 * site (um reembolso parcial feito no Stripe, uma disputa perdida) ou nunca chegou. O lugar fica livre e a pessoa pode comprar
 * outra vez. O motivo é de uma lista (ou escrito, com «Outro motivo»); a palavra-passe pede-se se já passaram 5 minutos. Nunca fala com o Stripe.
 */
export default function CancelTicketCard({ payment, onDone }: { payment: PaymentDetail; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const person = personLabel(payment);

  const confirm = (reason: string, note?: string) => {
    setBusy(true);
    setError(null);
    cancelTicket(payment.reference, reason, note).then(
      (result) => {
        setBusy(false);
        setAsking(false);
        setDone(result.alreadyCancelled ? 'Este bilhete já estava retirado.' : 'Bilhete retirado. O lugar ficou livre.');
        onDone();
      },
      (failed: unknown) => {
        setBusy(false);
        setError(failure(failed));
      },
    );
  };

  return (
    <section aria-labelledby="payment-cancel-ticket-title" className="card">
      <h2 id="payment-cancel-ticket-title" className={H2}>
        Retirar o bilhete
      </h2>
      <p className={HINT} style={{ margin: '8px 0 12px' }}>
        Para quando o dinheiro já foi tratado fora do site (um reembolso parcial no Stripe, uma disputa perdida) ou nunca chegou.{' '}
        <strong>Não devolve dinheiro.</strong> Fica registado quem o fez e porquê.
      </p>
      <StatusMessage kind="success" message={done} />
      <button
        type="button"
        className={BTN_DANGER}
        onClick={() => {
          setError(null);
          setAsking(true);
        }}
      >
        Retirar o bilhete…
      </button>
      {asking && (
        <ChoiceDialog
          title="Retirar o bilhete"
          description={
            <>
              Vais retirar o bilhete de {payment.reference} ({person}, {formatEuros(payment.amountCents)}). O lugar fica livre e a pessoa
              poderá comprar outra vez. <strong>O dinheiro não volta</strong> à pessoa por aqui. Isto não se desfaz.
            </>
          }
          confirmLabel="Retirar o bilhete"
          danger
          busy={busy}
          error={error}
          field={{ label: 'Motivo', placeholder: 'Escolhe o motivo', options: CANCEL_REASONS, written: true }}
          onConfirm={confirm}
          onCancel={() => setAsking(false)}
        />
      )}
    </section>
  );
}
