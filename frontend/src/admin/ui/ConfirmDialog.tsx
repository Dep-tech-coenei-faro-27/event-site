import { useId, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import Dialog from './Dialog';
import StatusMessage from './StatusMessage';
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, ERROR_TEXT, HINT, LABEL, TEXTAREA } from './styles';

interface ReasonField {
  label: string;
  hint: string;
  maxLength: number;
}

interface ConfirmDialogProps {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  /** Uma ação que tira alguma coisa: o botão fica a vermelho e o foco começa em «Cancelar». */
  danger?: boolean;
  /** Um pedido está a correr: nada se fecha nem se envia duas vezes. */
  busy?: boolean;
  /** O servidor recusou: fica no diálogo, para corrigir ou desistir. */
  error?: string | null;
  /** Pede um motivo (obrigatório, com limite); chega a `onConfirm`. */
  reason?: ReasonField;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

/** «Tens a certeza?» com os dados à vista e, se for preciso, o motivo. */
export default function ConfirmDialog({
  title,
  description,
  confirmLabel,
  danger = false,
  busy = false,
  error = null,
  reason,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [text, setText] = useState('');
  const fieldId = useId();
  const cancelButton = useRef<HTMLButtonElement>(null);
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const trimmed = text.trim();
  const reasonMissing = reason !== undefined && trimmed === '';

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || reasonMissing) return;
    onConfirm(trimmed);
  };

  return (
    <Dialog
      title={title}
      description={description}
      closable={!busy}
      onClose={onCancel}
      // Com motivo, começa-se a escrevê-lo; sem motivo, o foco fica no botão seguro.
      initialFocus={reason ? reasonField : cancelButton}
      footer={
        <>
          <button type="button" ref={cancelButton} onClick={onCancel} disabled={busy} className={BTN_SECONDARY}>
            Cancelar
          </button>
          <button
            type="submit"
            form="confirm-dialog-form"
            disabled={busy || reasonMissing}
            aria-busy={busy}
            className={danger ? BTN_DANGER : BTN_PRIMARY}
          >
            {busy ? 'A guardar…' : confirmLabel}
          </button>
        </>
      }
    >
      <form id="confirm-dialog-form" onSubmit={submit} noValidate className="grid gap-3">
        {reason && (
          <div className="grid gap-1.5">
            <label htmlFor={`${fieldId}-reason`} className={LABEL}>
              {reason.label}
            </label>
            <textarea
              id={`${fieldId}-reason`}
              ref={reasonField}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={reason.maxLength}
              required
              aria-describedby={`${fieldId}-hint`}
              className={TEXTAREA}
            />
            <span id={`${fieldId}-hint`} className={HINT}>
              {reason.hint}{' '}
              <span className={text.length >= reason.maxLength ? ERROR_TEXT : undefined}>
                {text.length}/{reason.maxLength}
              </span>
            </span>
          </div>
        )}
        <StatusMessage kind="error" message={error} />
      </form>
    </Dialog>
  );
}
