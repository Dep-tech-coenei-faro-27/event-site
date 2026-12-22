import { useId, useRef, useState, type SyntheticEvent } from 'react';
import Dialog from '../ui/Dialog';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, LABEL } from '../ui/styles';
import type { CfpSetting } from './cfpApi';
import { CFP_DATES, CMT_WARNING, DEADLINES, END_OF_DAY_WARNING, showDate } from './cfpText';
import { fromLisbonInput, toLisbonInput } from './lisbonTime';

interface DateDialogProps {
  setting: CfpSetting;
  busy: boolean;
  /** O que o servidor (ou a ordem das datas) recusou. */
  error: string | null;
  onSave: (value: Date) => void;
  /** A pessoa mexeu no campo: o erro anterior já não se aplica. */
  onEdit: () => void;
  onCancel: () => void;
}

/** Escolher o dia e a hora (de Lisboa) de uma data. */
export default function DateDialog({ setting, busy, error, onSave, onEdit, onCancel }: DateDialogProps) {
  const [draft, setDraft] = useState(setting.value ? toLisbonInput(setting.value) : '');
  const [invalid, setInvalid] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const problem = invalid ?? error;
  // O prazo inclui o minuto escolhido; as outras datas começam nele.
  const seconds = setting.key === 'cfp_closes_at' ? 59 : 0;
  // Só avisa, não impede: um prazo a meio do dia pode ser de propósito.
  const endsEarly = DEADLINES.has(setting.key) && draft !== '' && !draft.includes('T23:59');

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
      setInvalid(`Escolhe uma data entre ${showDate(setting.minimum)} e ${showDate(setting.maximum)}.`);
    } else if (!value) {
      setInvalid('Essa hora não existe em Lisboa: nessa noite os relógios avançam uma hora.');
    } else {
      onSave(value);
    }
  };

  return (
    <Dialog
      title={CFP_DATES[setting.key].label}
      description={<p className="m-0">Hoje está: {showDate(setting.value)}</p>}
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
            {END_OF_DAY_WARNING}
          </p>
        )}
        {setting.key === 'cfp_closes_at' && <p className="note">{CMT_WARNING}</p>}
        <StatusMessage kind="error" message={problem} />
      </form>
    </Dialog>
  );
}
