import { useEffect, useState } from 'react';
import { AdminError } from '../adminApi';
import { retryAfterMessage } from '../../utils/RetryAfter';
import { InvalidResponseError } from '../parse';
import ConfirmDialog from '../ui/ConfirmDialog';
import StatusMessage from '../ui/StatusMessage';
import { BTN_SECONDARY, H2, HINT } from '../ui/styles';
import { resendEmail } from './peopleApi';

type Kind = 'verification' | 'ticket';

const TEXT: Record<Kind, { button: string; title: string; what: string; done: string }> = {
  verification: {
    button: 'Reenviar email de verificação',
    title: 'Reenviar o email de verificação',
    what: 'o email com o link para confirmar a conta',
    done: 'Email de verificação na fila.',
  },
  ticket: {
    button: 'Reenviar email do bilhete',
    title: 'Reenviar o email do bilhete',
    what: 'o email com o bilhete e o código QR',
    done: 'Email do bilhete na fila.',
  },
};

function failure(error: unknown): string {
  if (error instanceof InvalidResponseError) return 'A resposta do servidor não é a esperada.';
  if (error instanceof AdminError) {
    if (error.status === 429) return retryAfterMessage(error.retryAfter, error.code === 'resend_too_soon' ? error.message : 'Demasiados pedidos.');
    return error.message;
  }
  return 'Não foi possível enviar o email. Tenta novamente.';
}

/**
 * Reenviar os emails da conta (verificação e bilhete). Vai sempre para o email da própria conta e o
 * servidor espera 10 minutos entre dois iguais à mesma pessoa, seja quem for que os peça.
 * Só quem tem `people.resend_email`, e só os que fazem sentido para esta pessoa.
 */
export default function EmailsCard({
  personId,
  email,
  canVerify,
  canTicket,
  verificationAfter,
  ticketAfter,
  onChanged,
}: {
  personId: number;
  /** O email da conta, se o teu departamento o vê (senão, o diálogo diz «o email da conta»). */
  email: string | null;
  canVerify: boolean;
  canTicket: boolean;
  /** Quando cada um volta a poder ser reenviado, se foi enviado há pouco (por quem for); `null` = já. */
  verificationAfter: Date | null;
  ticketAfter: Date | null;
  /** Recarregar a ficha: depois de enviar (traz a nova espera) ou quando o servidor diz que já não é a que se vê. */
  onChanged: () => void;
}) {
  const [asking, setAsking] = useState<Kind | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // O botão volta a ficar disponível sozinho quando a espera acaba.
  const waits = [verificationAfter, ticketAfter].filter((d): d is Date => d !== null && d.getTime() > now);
  const nextEnd = waits.length > 0 ? Math.min(...waits.map((d) => d.getTime())) : null;
  useEffect(() => {
    if (nextEnd === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(nextEnd - Date.now(), 0) + 500);
    return () => clearTimeout(timer);
  }, [nextEnd]);

  if (!canVerify && !canTicket) return null;

  const minutesLeft = (after: Date | null): number | null => {
    if (after === null || after.getTime() <= now) return null;
    return Math.ceil((after.getTime() - now) / 60000);
  };
  const waitText = (after: Date | null): string | null => {
    const minutes = minutesLeft(after);
    return minutes === null ? null : `Enviado há pouco. Volta a estar disponível dentro de ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}.`;
  };
  const verificationWait = waitText(verificationAfter);
  const ticketWait = waitText(ticketAfter);

  const open = (kind: Kind) => {
    setError(null);
    setDone(null);
    setAsking(kind);
  };

  const send = async (kind: Kind) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await resendEmail(personId, kind);
      setAsking(null);
      setDone(TEXT[kind].done);
      setNow(Date.now());
      onChanged();
    } catch (e) {
      setError(failure(e));
      // Já verificou, perdeu o bilhete, ou outra pessoa enviou entretanto: a ficha traz o estado certo.
      if (e instanceof AdminError && (e.status === 409 || e.code === 'resend_too_soon')) onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="emails-title" className="card">
      <h2 id="emails-title" className={H2}>
        Emails
      </h2>
      <p className={HINT} style={{ margin: '8px 0 12px' }}>
        Vão sempre para o email da conta. Cada reenvio fica no registo de ações e o mesmo email só se reenvia à mesma pessoa de 10 em 10 minutos.
      </p>
      <div className="contents">
        <StatusMessage kind="success" message={done} />
      </div>
      <div style={{ margin: '12px 0 0', display: 'grid', gap: 12 }}>
        {canVerify && (
          <div>
            <button
              type="button"
              onClick={() => open('verification')}
              disabled={verificationWait !== null}
              aria-describedby={verificationWait ? 'verification-wait' : undefined}
              className={BTN_SECONDARY}
            >
              {TEXT.verification.button}
            </button>
            {verificationWait && (
              <p id="verification-wait" className={HINT} style={{ margin: '6px 0 0' }}>
                {verificationWait}
              </p>
            )}
          </div>
        )}
        {canTicket && (
          <div>
            <button
              type="button"
              onClick={() => open('ticket')}
              disabled={ticketWait !== null}
              aria-describedby={ticketWait ? 'ticket-wait' : undefined}
              className={BTN_SECONDARY}
            >
              {TEXT.ticket.button}
            </button>
            {ticketWait && (
              <p id="ticket-wait" className={HINT} style={{ margin: '6px 0 0' }}>
                {ticketWait}
              </p>
            )}
          </div>
        )}
      </div>
      {asking && (
        <ConfirmDialog
          title={TEXT[asking].title}
          description={
            <>
              Vamos enviar de novo {TEXT[asking].what} para {email ? <strong>{email}</strong> : 'o email da conta'}. Fica no registo de ações.
            </>
          }
          confirmLabel="Enviar"
          busy={busy}
          error={error}
          onConfirm={() => void send(asking)}
          onCancel={() => setAsking(null)}
        />
      )}
    </section>
  );
}
