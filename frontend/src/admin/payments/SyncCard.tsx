import { useState } from 'react';
import { AdminError } from '../adminApi';
import { retryAfterMessage } from '../../utils/RetryAfter';
import ConfirmDialog from '../ui/ConfirmDialog';
import { BTN_PRIMARY, H2, HINT } from '../ui/styles';
import { InvalidResponseError, syncPayment, type PaymentDetail, type PaymentSyncOutcome } from './paymentsApi';
import { personLabel } from './paymentsText';

function failure(error: unknown): string {
  if (error instanceof InvalidResponseError) return 'A resposta do servidor não é a esperada. Confirma o estado do pagamento antes de repetir.';
  if (error instanceof AdminError) {
    if (error.status === 429) return retryAfterMessage(error.retryAfter, 'Demasiadas sincronizações seguidas.');
    return error.message;
  }
  return 'Não foi possível contactar o servidor. Confirma o estado do pagamento antes de repetir.';
}

export interface SyncNotice {
  kind: 'success' | 'error';
  text: string;
}

const OUTCOMES: Record<PaymentSyncOutcome['outcome'], (result: PaymentSyncOutcome) => SyncNotice> = {
  synced: (r) => ({
    kind: 'success',
    text: r.ticketIssued ? 'O Stripe recebeu o dinheiro: o pagamento fica contado e o bilhete foi emitido.' : 'O pagamento fica contado.',
  }),
  refund_due: () => ({
    kind: 'success',
    text: 'O Stripe recebeu o dinheiro, mas não há bilhete para dar (a pessoa já tem outro ou a modalidade esgotou). Ficou «A reembolsar»: usa «Reembolsar».',
  }),
  already_counted: () => ({ kind: 'success', text: 'O site já conta este pagamento: não havia nada a sincronizar.' }),
  not_paid_at_stripe: () => ({
    kind: 'error',
    text: 'O Stripe não recebeu este dinheiro. Nada mudou.',
  }),
  not_found_at_stripe: () => ({
    kind: 'error',
    text: 'O Stripe não conhece este pagamento (ainda). Nada mudou: tenta daqui a pouco.',
  }),
};

/**
 * Sincronizar com o Stripe (`payments.reconcile`): para um pagamento que o site não conta (por pagar, falhado ou
 * expirado). O servidor pergunta ao Stripe e, só se este recebeu o valor cobrado e não devolveu nada, faz o que o
 * Stripe faria sozinho: conta o pagamento e emite o bilhete. Nunca mexe em dinheiro e repetir é seguro.
 */
export default function SyncCard({ payment, onDone }: { payment: PaymentDetail; onDone: (notice: SyncNotice) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const person = personLabel(payment);

  const confirm = () => {
    setBusy(true);
    setError(null);
    syncPayment(payment.reference).then(
      (outcome) => {
        setBusy(false);
        setAsking(false);
        // O estado do pagamento muda e este cartão desaparece: a página é que guarda a mensagem.
        onDone(OUTCOMES[outcome.outcome](outcome));
      },
      (failed: unknown) => {
        setBusy(false);
        setError(failure(failed));
      },
    );
  };

  return (
    <section aria-labelledby="payment-sync-title" className="card">
      <h2 id="payment-sync-title" className={H2}>
        Sincronizar com o Stripe
      </h2>
      <p className={HINT} style={{ margin: '8px 0 12px' }}>
        Para quando a pessoa pagou e o site não contou: pergunta ao Stripe e, se ele recebeu o valor, o pagamento fica contado e o bilhete é emitido.
      </p>
      <button type="button" className={BTN_PRIMARY} onClick={() => { setError(null); setAsking(true); }}>
        Sincronizar…
      </button>
      {asking && (
        <ConfirmDialog
          title="Sincronizar com o Stripe"
          description={
            <>
              Vais perguntar ao Stripe por {payment.reference} ({person}). Se ele recebeu o valor cobrado, o site passa a contar o pagamento e
              emite o bilhete (a pessoa recebe o email). Se não, nada muda.
            </>
          }
          confirmLabel="Sincronizar"
          busy={busy}
          error={error}
          onConfirm={confirm}
          onCancel={() => setAsking(false)}
        />
      )}
    </section>
  );
}
