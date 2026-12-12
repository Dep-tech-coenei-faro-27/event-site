import { useState } from 'react';
import { AdminError } from '../adminApi';
import { formatEuros } from '../people/peopleText';
import { formatDateTime } from '../format';
import StatusMessage from '../ui/StatusMessage';
import { BTN_DANGER, H2, HINT } from '../ui/styles';
import { InvalidResponseError, partialRefundPayment, type PaymentDetail, type PaymentRefundRow } from './paymentsApi';
import { formatDay, partialRefundReasonLabel, refundKindLabel } from './paymentsText';

/**
 * O que já voltou deste pagamento, uma linha por reembolso. Um parcial «a meio» (o site escreveu o pedido mas
 * não soube se o Stripe devolveu) pode retomar-se com o mesmo pedido: o Stripe nunca devolve duas vezes.
 * Quem retoma tem de poder fazer o reembolso parcial (`canResume`).
 */
export default function RefundHistoryCard({ payment, canResume, onDone }: { payment: PaymentDetail; canResume: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const resume = (row: PaymentRefundRow) => {
    if (!row.resumeKey) return;
    setBusy(true);
    setError(null);
    partialRefundPayment(
      payment.reference,
      { amountCents: row.amountCents, reason: row.reason, requestedOn: row.requestedOn ?? '' },
      row.resumeKey,
    ).then(
      (result) => {
        setBusy(false);
        setDone(`Reembolso retomado: ${formatEuros(result.refundedCents)} de ${formatEuros(result.chargedCents)}.`);
        onDone();
      },
      (failed: unknown) => {
        setBusy(false);
        setError(
          failed instanceof AdminError
            ? failed.message
            : failed instanceof InvalidResponseError
              ? 'A resposta do servidor não é a esperada. Confirma o estado do pagamento antes de repetir.'
              : 'Não foi possível contactar o servidor. Confirma o estado do pagamento antes de repetir.',
        );
      },
    );
  };

  return (
    <section aria-labelledby="payment-refunds-title" className="card">
      <h2 id="payment-refunds-title" className={H2}>
        Reembolsos
      </h2>
      <StatusMessage kind="success" message={done} />
      <StatusMessage kind="error" message={error} />
      <ul style={{ listStyle: 'none', padding: 0, margin: '12px 0 0', display: 'grid', gap: 12 }}>
        {payment.refunds.map((row, index) => (
          <li key={index}>
            <strong>{formatEuros(row.amountCents)}</strong> · {refundKindLabel(row.kind)}
            {row.status === 'started' && ' · a meio'}
            <div className={HINT}>
              {formatDateTime(row.createdAt)}
              {row.byName ? ` · ${row.byName}` : ''}
              {' · '}
              {partialRefundReasonLabel(row.reason)}
              {row.requestedOn ? ` · pedido a ${formatDay(row.requestedOn)}` : ''}
            </div>
            {row.status === 'started' && (
              <>
                <p className={HINT} style={{ margin: '4px 0 8px' }}>
                  O pedido ficou a meio: não se sabe se o Stripe devolveu. Retoma-o para acabar (nunca se devolve duas vezes).
                </p>
                {canResume && row.resumeKey && (
                  <button type="button" className={BTN_DANGER} disabled={busy} aria-busy={busy} onClick={() => resume(row)}>
                    {busy ? 'A retomar…' : 'Retomar reembolso'}
                  </button>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
