import { useId, useRef, useState, type SyntheticEvent } from 'react';
import { formatDateTime } from '../format';
import { fromLisbonInput, toLisbonInput } from '../lisbonTime';
import type { DateSetting } from '../settingsApi';
import Dialog from './Dialog';
import StatusMessage from './StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, LABEL } from './styles';

interface DateDialogProps {
  title: string;
  setting: DateSetting;
  /** É um prazo: inclui o minuto escolhido (as outras datas começam nele). */
  inclusive?: boolean;
  /** Aviso enquanto a hora escolhida não for 23:59 (só avisa: pode ser de propósito). */
  earlyWarning?: string;
  /** Outro aviso, sempre à vista. */
  warning?: string;
  busy: boolean;
  /** O que o servidor (ou a ordem das datas) recusou. */
  error: string | null;
  onSave: (value: Date) => void;
  /** A pessoa mexeu no campo: o erro anterior já não se aplica. */
  onEdit: () => void;
  onCancel: () => void;
}

/** Escolher o dia e a hora (de Lisboa) de uma data. */
export default function DateDialog({
  title,
  setting,
  inclusive = false,
  earlyWarning,
  warning,
  busy,
  error,
  onSave,
  onEdit,
  onCancel,
}: DateDialogProps) {
  const [draft, setDraft] = useState(setting.value ? toLisbonInput(setting.value) : '');
  const [invalid, setInvalid] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const problem = invalid ?? error;
  const seconds = inclusive ? 59 : 0;
  const endsEarly = earlyWarning !== undefined && draft !== '' && !draft.includes('T23:59');

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (!draft) {
      // O campo fica vazio enquanto faltar qualquer parte da data ou da hora.
      setInvalid('Escolhe o dia e a hora.');
      return;
    }
    const value = fromLisbonInput(draft, seconds);
    // O campo aceita anos com 5 ou 6 algarismos: é um engano no ano, não uma hora que não existe.
    const year = Number.parseInt(draft, 10);
    const outOfRange =
      year < setting.minimum.getUTCFullYear() ||
      year > setting.maximum.getUTCFullYear() ||
      (value !== null && (value < setting.minimum || value > setting.maximum));
    if (outOfRange) {
      setInvalid(`Escolhe uma data entre ${formatDateTime(setting.minimum)} e ${formatDateTime(setting.maximum)}.`);
    } else if (!value) {
      setInvalid('Essa hora não existe em Lisboa: nessa noite os relógios avançam uma hora.');
    } else {
      onSave(value);
    }
  };

  return (
    <Dialog
      title={title}
      description={<p className="m-0">Hoje está: {setting.value ? formatDateTime(setting.value) : 'Por anunciar'}</p>}
      closable={!busy}
      onClose={onCancel}
      initialFocus={field}
      footer={
        <>
          <button type="button" onClick={onCancel} disabled={busy} className={BTN_SECONDARY}>
            Cancelar
          </button>
          <button type="submit" form={`${fieldId}-form`} disabled={busy} aria-busy={busy} className={BTN_PRIMARY}>
            {busy ? 'A guardar…' : 'Guardar'}
          </button>
        </>
      }
    >
      <form id={`${fieldId}-form`} onSubmit={submit} noValidate className="grid gap-3">
        <div className="grid gap-1.5">
          <label htmlFor={fieldId} className={LABEL}>
            Nova data e hora (Lisboa)
          </label>
          <input
            id={fieldId}
            ref={field}
            type="datetime-local"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              setInvalid(null);
              onEdit();
            }}
            min={toLisbonInput(setting.minimum)}
            max={toLisbonInput(setting.maximum)}
            required
            aria-invalid={problem !== null}
            aria-describedby={endsEarly ? `${fieldId}-early` : undefined}
            className={INPUT}
          />
        </div>
        {endsEarly && (
          <p id={`${fieldId}-early`} className="note">
            {earlyWarning}
          </p>
        )}
        {warning && <p className="note">{warning}</p>}
        <StatusMessage kind="error" message={problem} />
      </form>
    </Dialog>
  );
}
