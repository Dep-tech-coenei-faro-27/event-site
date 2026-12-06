import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { retryAfterMessage } from '../../utils/RetryAfter';
import { AdminError, adminApi, setReauthPrompt } from '../adminApi';
import { CODE } from '../errors';
import Dialog from './Dialog';
import { BTN_PRIMARY, BTN_SECONDARY, ERROR_TEXT, INPUT, LABEL } from './styles';

interface Pending {
  resolve: (confirmed: boolean) => void;
}

/** O que dizer a uma falha ao confirmar a palavra-passe. Nunca o número de tentativas que restam (a API não o dá). */
function failureText(error: unknown): string {
  if (error instanceof AdminError) {
    if (error.code === CODE.PASSWORD_INCORRECT) return error.message;
    if (error.status === 429) return retryAfterMessage(error.retryAfter, 'Demasiadas tentativas.');
    return error.message;
  }
  return 'Não foi possível contactar o servidor. Verifica a ligação e tenta novamente.';
}

/**
 * O diálogo «Confirma a tua palavra-passe». Regista-se em `adminApi` e abre quando o servidor
 * responde `reauth_required` (nunca por um palpite com o relógio do computador). Vários pedidos ao
 * mesmo tempo partilham este único diálogo. A palavra-passe só existe no campo e apaga-se ao fechar.
 * Monta-se uma só vez, na casca do painel.
 */
export default function ReauthHost() {
  const [pending, setPending] = useState<Pending | null>(null);

  useEffect(() => {
    setReauthPrompt(
      () =>
        new Promise<boolean>((resolve) => {
          setPending({ resolve });
        }),
    );
    // Ao sair, os pedidos à espera deixam de esperar (ver `setReauthPrompt`).
    return () => setReauthPrompt(null);
  }, []);

  if (!pending) return null;
  return (
    <ReauthDialog
      onDone={(confirmed) => {
        pending.resolve(confirmed);
        setPending(null);
      }}
    />
  );
}

function ReauthDialog({ onDone }: { onDone: (confirmed: boolean) => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const field = useRef<HTMLInputElement>(null);

  const close = (confirmed: boolean) => {
    setPassword(''); // a palavra-passe não fica em lado nenhum
    onDone(confirmed);
  };

  const submit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlight.current || password === '') return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await adminApi.post('/reauth', { password });
      close(true);
    } catch (failure) {
      setError(failureText(failure));
      setBusy(false);
      field.current?.focus();
    } finally {
      inFlight.current = false;
    }
  };

  return (
    <Dialog
      title="Confirma a tua palavra-passe"
      description="Esta ação é sensível. Escreve a palavra-passe da tua conta para continuar."
      closable={!busy}
      onClose={() => close(false)}
      initialFocus={field}
      footer={
        <>
          <button type="button" onClick={() => close(false)} disabled={busy} className={BTN_SECONDARY}>
            Cancelar
          </button>
          <button type="submit" form="reauth-form" disabled={busy || password === ''} aria-busy={busy} className={BTN_PRIMARY}>
            {busy ? 'A confirmar…' : 'Confirmar'}
          </button>
        </>
      }
    >
      <form id="reauth-form" onSubmit={(event) => void submit(event)} noValidate className="grid gap-1.5">
        <label className="field">
          <span className={LABEL}>Palavra-passe</span>
          <input
            ref={field}
            type="password"
            name="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            maxLength={128}
            required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'reauth-error' : undefined}
            className={INPUT}
          />
        </label>
        {error && (
          <p id="reauth-error" role="alert" className={`m-0 ${ERROR_TEXT}`}>
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
