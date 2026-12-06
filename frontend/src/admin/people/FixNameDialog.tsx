import { useId, useRef, useState, type SyntheticEvent } from 'react';
import Dialog from '../ui/Dialog';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, HINT, INPUT, LABEL } from '../ui/styles';
import { MAX_NAME, nameProblem } from './peopleText';

/** Corrigir o nome de uma conta (e só o nome): o diálogo mostra o nome atual para corrigir. */
export default function FixNameDialog({
  currentName,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  currentName: string;
  busy: boolean;
  error: string | null;
  onConfirm: (name: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(currentName);
  const [touched, setTouched] = useState(false);
  const formId = useId();
  const input = useRef<HTMLInputElement>(null);
  const problem = nameProblem(name);
  const unchanged = name.trim() === currentName;

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setTouched(true);
    if (problem || unchanged) return;
    onConfirm(name.trim());
  };

  return (
    <Dialog
      title="Corrigir o nome"
      closable={!busy}
      onClose={onCancel}
      initialFocus={input}
      description={
        <>
          <p className="m-0 mb-2">
            Muda só o nome desta conta (por exemplo, um erro de escrita). O email nunca se muda daqui.
          </p>
          <p className="m-0">Fica no registo de ações que o nome foi corrigido (sem o nome antigo nem o novo). A pessoa não recebe email.</p>
        </>
      }
      footer={
        <>
          <button type="button" onClick={onCancel} disabled={busy} className={BTN_SECONDARY}>
            Cancelar
          </button>
          <button type="submit" form={formId} disabled={busy || unchanged} aria-busy={busy} className={BTN_PRIMARY}>
            {busy ? 'A guardar…' : 'Guardar nome'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="grid gap-3">
        <div className="grid gap-1.5">
          <label htmlFor={`${formId}-name`} className={LABEL}>
            Nome
          </label>
          <input
            id={`${formId}-name`}
            ref={input}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={MAX_NAME}
            autoComplete="off"
            aria-invalid={touched && problem ? true : undefined}
            aria-describedby={touched && problem ? `${formId}-problem` : undefined}
            className={INPUT}
          />
          {touched && problem && (
            <span id={`${formId}-problem`} role="alert" className="error-text">
              {problem}
            </span>
          )}
          <span className={HINT}>{unchanged ? 'É o nome que já está.' : 'O nome novo.'}</span>
        </div>
        <StatusMessage kind="error" message={error} />
      </form>
    </Dialog>
  );
}
