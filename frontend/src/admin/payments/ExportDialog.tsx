import { useId, useRef, useState, type SyntheticEvent } from 'react';
import { AdminError } from '../adminApi';
import { retryAfterMessage } from '../../utils/RetryAfter';
import Dialog from '../ui/Dialog';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, HINT, INPUT, LABEL } from '../ui/styles';
import { exportBilling, parsePortugueseDate, toPortugueseDate, todayInLisbon } from './billingExportApi';

function failure(error: unknown): string {
  if (error instanceof AdminError) {
    if (error.status === 429) return retryAfterMessage(error.retryAfter, 'Já fizeste várias exportações seguidas.');
    return error.message;
  }
  return 'Não foi possível descarregar o ficheiro. Tenta outra vez.';
}

/**
 * Exportar os pagamentos (`billing.export`): escolhe-se o primeiro e o último dia (a data do pagamento, a das faturas) e
 * descarrega-se um CSV com nome, email, telefone, morada e NIF. O ficheiro leva dados pessoais: o aviso diz-o e a
 * exportação fica no registo.
 */
export default function ExportDialog({ onClose }: { onClose: () => void }) {
  const ids = useId();
  const firstField = useRef<HTMLInputElement>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(toPortugueseDate(todayInLisbon()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const missing = from.trim() === '' || to.trim() === '';

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || missing) return;
    const first = parsePortugueseDate(from);
    const last = parsePortugueseDate(to);
    if (first === null || last === null) {
      setError('Escreve as datas assim: 31/12/2026.');
      return;
    }
    if (first > last) {
      setError('O primeiro dia tem de ser anterior ou igual ao último.');
      return;
    }
    setBusy(true);
    setError(null);
    setDone(null);
    exportBilling(first, last).then(
      (result) => {
        setBusy(false);
        setDone(
          result.rows === null
            ? `Descarregado: ${result.filename}.`
            : `Descarregado: ${result.rows} ${result.rows === 1 ? 'pagamento' : 'pagamentos'} (${result.filename}).`,
        );
      },
      (failed: unknown) => {
        setBusy(false);
        setError(failure(failed));
      },
    );
  };

  return (
    <Dialog
      title="Exportar pagamentos"
      description="Um ficheiro CSV com os pagamentos pagos entre dois dias, com o nome, email, telefone, morada e NIF de cada pessoa. Entram também os que estão a reembolsar ou já reembolsados."
      closable={!busy}
      onClose={onClose}
      initialFocus={firstField}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy} className={BTN_SECONDARY}>
            {done ? 'Fechar' : 'Cancelar'}
          </button>
          <button type="submit" form={`${ids}-form`} disabled={busy || missing} aria-busy={busy} className={BTN_PRIMARY}>
            {busy ? 'A preparar…' : 'Descarregar CSV'}
          </button>
        </>
      }
    >
      <form id={`${ids}-form`} onSubmit={submit} noValidate className="grid gap-3">
        <div className="grid gap-1.5">
          <label htmlFor={`${ids}-from`} className={LABEL}>
            Primeiro dia
          </label>
          <input
            id={`${ids}-from`}
            ref={firstField}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="DD/MM/AAAA"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            required
            className={INPUT}
          />
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={`${ids}-to`} className={LABEL}>
            Último dia
          </label>
          <input
            id={`${ids}-to`}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="DD/MM/AAAA"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            required
            className={INPUT}
          />
          <span className={HINT}>A data do pagamento é a que fica nas faturas. No máximo, um ano de cada vez.</span>
        </div>
        <p className={HINT}>
          <strong>O ficheiro tem dados pessoais.</strong> Guarda-o só onde for preciso e apaga-o depois. Fica registado quem o descarregou.
        </p>
        <StatusMessage kind="error" message={error} />
        <StatusMessage kind="success" message={done} />
      </form>
    </Dialog>
  );
}
