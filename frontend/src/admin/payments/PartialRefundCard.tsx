import { useId, useRef, useState, type SyntheticEvent } from 'react';
import { AdminError } from '../adminApi';
import { retryAfterMessage } from '../../utils/RetryAfter';
import { formatEuros } from '../people/peopleText';
import Dialog from '../ui/Dialog';
import ReasonText from '../ui/ReasonText';
import { OTHER_REASON, WRITTEN_REASON } from '../ui/writtenReason';
import StatusMessage from '../ui/StatusMessage';
import { BTN_DANGER, BTN_SECONDARY, H2, HINT, INPUT, LABEL } from '../ui/styles';
import { InvalidResponseError, partialRefundPayment, type PaymentDetail } from './paymentsApi';
import { PARTIAL_REFUND_REASONS, formatDay, parseEuros, personLabel } from './paymentsText';

function failure(error: unknown): string {
  if (error instanceof InvalidResponseError) return 'A resposta do servidor não é a esperada. Confirma o estado do pagamento antes de repetir.';
  if (error instanceof AdminError) {
    if (error.status === 429) return retryAfterMessage(error.retryAfter, 'Demasiados reembolsos seguidos.');
    return error.message;
  }
  return 'Não foi possível contactar o servidor. Confirma o estado do pagamento antes de repetir.';
}

export interface PartialRefundNotice {
  kind: 'success' | 'error';
  text: string;
}

/** A data de hoje em Lisboa (AAAA-MM-DD), para o dia do pedido não passar de hoje. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon' }).format(new Date());

const newKey = () => crypto.randomUUID();

/**
 * Reembolso parcial (`payments.refund` e `tickets.cancel`): devolve parte do dinheiro e retira o bilhete.
 * Só por pedido da pessoa, por email, até ao fim do prazo; o valor é o que o tesoureiro decide.
 * Cada abertura do diálogo tem a sua chave: repetir o mesmo pedido (um clique duplo, uma rede lenta)
 * nunca devolve duas vezes; depois de uma falha a chave muda, porque o pedido falhado fica livre.
 */
export default function PartialRefundCard({
  payment,
  onDone,
}: {
  payment: PaymentDetail;
  onDone: (notice: PartialRefundNotice) => void;
}) {
  const [asking, setAsking] = useState(false);
  const key = useRef(newKey());
  const person = personLabel(payment);

  const open = () => {
    key.current = newKey();
    setAsking(true);
  };

  return (
    <section aria-labelledby="payment-partial-title" className="card">
      <h2 id="payment-partial-title" className={H2}>
        Reembolso parcial
      </h2>
      <p className={HINT} style={{ margin: '8px 0 12px' }}>
        Só a pedido da pessoa, por email. Devolve-se o valor que o tesoureiro decidir e o bilhete fica retirado.
      </p>
      <button type="button" className={BTN_DANGER} onClick={open}>
        Reembolsar em parte…
      </button>
      {asking && (
        <PartialRefundDialog
          payment={payment}
          person={person}
          idempotencyKey={key}
          onCancel={() => setAsking(false)}
          onUnknown={(message) => {
            // O reembolso ficou a meio: a página recarrega e mostra-o, com «Retomar reembolso».
            setAsking(false);
            onDone({ kind: 'error', text: message });
          }}
          onDone={(message) => {
            // O pagamento passa a reembolsado e este cartão desaparece: a página guarda a mensagem.
            setAsking(false);
            onDone({ kind: 'success', text: message });
          }}
        />
      )}
    </section>
  );
}

function PartialRefundDialog({
  payment,
  person,
  idempotencyKey,
  onCancel,
  onUnknown,
  onDone,
}: {
  payment: PaymentDetail;
  person: string;
  idempotencyKey: { current: string };
  onCancel: () => void;
  onUnknown: (message: string) => void;
  onDone: (message: string) => void;
}) {
  const formId = useId();
  const amountInput = useRef<HTMLInputElement>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [requestedOn, setRequestedOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cents = parseEuros(amount);
  const max = payment.amountCents;
  const amountProblem =
    amount.trim() === '' ? null : cents === null ? 'Escreve um valor em euros, por exemplo 12,50.' : cents <= 0 || cents >= max ? `O valor tem de ficar entre 0,01 € e ${formatEuros(max - 1)}.` : null;
  const writing = reason === OTHER_REASON;
  const missing = cents === null || amountProblem !== null || reason === '' || (writing && note.trim() === '') || requestedOn === '';

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || missing || cents === null) return;
    setBusy(true);
    setError(null);
    const request = { amountCents: cents, reason, note: writing ? note.trim() : undefined, requestedOn };
    partialRefundPayment(payment.reference, request, idempotencyKey.current).then(
      (result) => {
        setBusy(false);
        onDone(
          `${result.alreadyDone ? 'Este pedido já estava feito: ' : result.resumed ? 'Reembolso retomado: ' : 'Reembolsado: '}${formatEuros(result.refundedCents)} de ${formatEuros(result.chargedCents)}.${result.ticketCancelled ? ' O bilhete ficou retirado e o lugar livre.' : ''}`,
        );
      },
      (failed: unknown) => {
        setBusy(false);
        // O Stripe pode ter devolvido: o pedido fica a meio no servidor e retoma-se na página, nunca aqui.
        if (failed instanceof AdminError && failed.code === 'refund_outcome_unknown') {
          onUnknown(failure(failed));
          return;
        }
        // O pedido falhado ficou livre no servidor: o próximo é um pedido novo.
        if (!(failed instanceof AdminError && failed.status === 429)) idempotencyKey.current = newKey();
        setError(failure(failed));
      },
    );
  };

  return (
    <Dialog
      title="Reembolsar em parte"
      description={
        <>
          Vais devolver parte de <strong>{formatEuros(max)}</strong> de {payment.reference} ({person}) pelo Stripe. O bilhete fica retirado, o
          lugar fica livre e isto não se desfaz.
        </>
      }
      closable={!busy}
      onClose={onCancel}
      initialFocus={amountInput}
      footer={
        <>
          <button type="button" onClick={onCancel} disabled={busy} className={BTN_SECONDARY}>
            Cancelar
          </button>
          <button type="submit" form={formId} disabled={busy || missing} aria-busy={busy} className={BTN_DANGER}>
            {busy ? 'A guardar…' : cents !== null && !amountProblem ? `Reembolsar ${formatEuros(cents)}` : 'Reembolsar'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="grid gap-3">
        <div className="grid gap-1.5">
          <label htmlFor={`${formId}-amount`} className={LABEL}>
            Valor a devolver (€)
          </label>
          <input
            id={`${formId}-amount`}
            ref={amountInput}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            aria-describedby={`${formId}-amount-hint`}
            aria-invalid={amountProblem !== null}
            className={INPUT}
          />
          <span id={`${formId}-amount-hint`} className={HINT}>
            {amountProblem ?? `Máximo ${formatEuros(max - 1)} (menos do que o total pago).`}
          </span>
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={`${formId}-day`} className={LABEL}>
            Dia em que a pessoa pediu
          </label>
          <input
            id={`${formId}-day`}
            type="date"
            max={today()}
            value={requestedOn}
            onChange={(event) => setRequestedOn(event.target.value)}
            aria-describedby={`${formId}-day-hint`}
            className={INPUT}
          />
          <span id={`${formId}-day-hint`} className={HINT}>
            O dia do email do pedido{requestedOn ? ` (${formatDay(requestedOn)})` : ''}. Depois do prazo já não se aceitam pedidos.
          </span>
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={`${formId}-reason`} className={LABEL}>
            Motivo
          </label>
          <select id={`${formId}-reason`} value={reason} onChange={(event) => setReason(event.target.value)} required className={INPUT}>
            <option value="">Escolhe o motivo</option>
            {PARTIAL_REFUND_REASONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        {writing && <ReasonText {...WRITTEN_REASON} value={note} onChange={setNote} />}
        <StatusMessage kind="error" message={error} />
      </form>
    </Dialog>
  );
}
