import { useId, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import Dialog from './Dialog';
import ReasonText from './ReasonText';
import StatusMessage from './StatusMessage';
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, HINT, INPUT, LABEL } from './styles';
import { OTHER_REASON, WRITTEN_REASON } from './writtenReason';

export interface ChoiceOption {
  value: string;
  label: string;
}

interface ChoiceDialogProps {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  error?: string | null;
  /** A escolha obrigatória: uma lista (o botão só se acende depois de escolher). */
  field: {
    label: string;
    placeholder: string;
    options: readonly ChoiceOption[];
    hint?: string;
    /** O que já vem escolhido (uma sugestão), se existir na lista. */
    initial?: string;
    /** «Outro motivo» abre uma caixa obrigatória para o escrever; o texto chega a `onConfirm`. */
    written?: boolean;
  };
  onConfirm: (value: string, note?: string) => void;
  onCancel: () => void;
}

/** «Tens a certeza?» com uma escolha obrigatória numa lista (um motivo, uma instituição). */
export default function ChoiceDialog({
  title,
  description,
  confirmLabel,
  danger = false,
  busy = false,
  error = null,
  field,
  onConfirm,
  onCancel,
}: ChoiceDialogProps) {
  const initial = field.options.some((option) => option.value === field.initial) ? (field.initial ?? '') : '';
  const [value, setValue] = useState(initial);
  const formId = useId();
  const select = useRef<HTMLSelectElement>(null);
  const [note, setNote] = useState('');
  const writing = field.written === true && value === OTHER_REASON;
  const trimmed = note.trim();
  const missing = value === '' || (writing && trimmed === '');

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || missing) return;
    onConfirm(value, writing ? trimmed : undefined);
  };

  return (
    <Dialog
      title={title}
      description={description}
      closable={!busy}
      onClose={onCancel}
      initialFocus={select}
      footer={
        <>
          <button type="button" onClick={onCancel} disabled={busy} className={BTN_SECONDARY}>
            Cancelar
          </button>
          <button type="submit" form={formId} disabled={busy || missing} aria-busy={busy} className={danger ? BTN_DANGER : BTN_PRIMARY}>
            {busy ? 'A guardar…' : confirmLabel}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="grid gap-3">
        <div className="grid gap-1.5">
          <label htmlFor={`${formId}-choice`} className={LABEL}>
            {field.label}
          </label>
          <select
            id={`${formId}-choice`}
            ref={select}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            required
            aria-describedby={field.hint ? `${formId}-hint` : undefined}
            className={INPUT}
          >
            <option value="">{field.placeholder}</option>
            {field.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {field.hint && (
            <span id={`${formId}-hint`} className={HINT}>
              {field.hint}
            </span>
          )}
        </div>
        {writing && <ReasonText {...WRITTEN_REASON} value={note} onChange={setNote} />}
        <StatusMessage kind="error" message={error} />
      </form>
    </Dialog>
  );
}
