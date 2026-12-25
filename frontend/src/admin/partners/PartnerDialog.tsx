import { useId, useRef, useState, type SyntheticEvent } from 'react';
import { FILE_INPUT_CLASS } from '../../utils/fileInputClass';
import Dialog from '../ui/Dialog';
import SelectMenu from '../ui/SelectMenu';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, HINT, INPUT, LABEL } from '../ui/styles';
import { NAME_MAX_LENGTH, TIERS, type Partner, type PartnerDraft, type Tier } from './partnersApi';

interface PartnerDialogProps {
  /** `null`: uma empresa nova. */
  partner: Partner | null;
  maxBytes: number;
  maxSide: number;
  busy: boolean;
  /** O que o servidor recusou. */
  error: string | null;
  onSave: (draft: PartnerDraft) => void;
  onEdit: () => void;
  onCancel: () => void;
}

/** O nome, o nível e o logótipo de uma empresa, como aparecem na página inicial. */
export default function PartnerDialog({ partner, maxBytes, maxSide, busy, error, onSave, onEdit, onCancel }: PartnerDialogProps) {
  const [name, setName] = useState(partner?.name ?? '');
  const [tier, setTier] = useState<Tier>(partner?.tier ?? 'partner');
  const [logo, setLogo] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const id = useId();

  const edited = () => {
    setProblem(null);
    onEdit();
  };

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) return setProblem('Escreve o nome.');
    if (!partner && !logo) return setProblem('Escolhe o logótipo.');
    // O servidor confirma o conteúdo; isto só evita enviar o que já se sabe que vai recusar.
    if (logo && logo.type !== 'image/webp') return setProblem('O logótipo tem de ser WebP.');
    if (logo && logo.size > maxBytes) return setProblem(`O logótipo não pode passar ${Math.floor(maxBytes / 1024)} KB.`);
    onSave({ name: name.trim(), tier, logo });
  };

  return (
    <Dialog
      title={partner ? 'Alterar empresa' : 'Adicionar empresa'}
      description={<p className="m-0">Aparece no site assim que guardares.</p>}
      closable={!busy}
      onClose={onCancel}
      initialFocus={nameField}
      footer={
        <>
          <button type="button" onClick={onCancel} disabled={busy} className={BTN_SECONDARY}>
            Cancelar
          </button>
          <button type="submit" form={`${id}-form`} disabled={busy} aria-busy={busy} className={BTN_PRIMARY}>
            {busy ? 'A guardar…' : 'Guardar'}
          </button>
        </>
      }
    >
      <form id={`${id}-form`} onSubmit={submit} noValidate className="grid gap-3">
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-name`} className={LABEL}>
            Nome
          </label>
          <input
            id={`${id}-name`}
            ref={nameField}
            value={name}
            maxLength={NAME_MAX_LENGTH}
            autoComplete="off"
            onChange={(event) => {
              setName(event.target.value);
              edited();
            }}
            className={INPUT}
          />
        </div>
        <SelectMenu
          label="Nível"
          value={tier}
          options={TIERS}
          onChange={(value) => {
            setTier(value);
            edited();
          }}
        />
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-logo`} className={LABEL}>
            {partner ? 'Logótipo novo (opcional)' : 'Logótipo'}
          </label>
          <input
            id={`${id}-logo`}
            type="file"
            accept="image/webp,.webp"
            aria-describedby={`${id}-hint`}
            onChange={(event) => {
              setLogo(event.target.files?.[0] ?? null);
              edited();
            }}
            className={FILE_INPUT_CLASS}
          />
          <span id={`${id}-hint`} className={HINT}>
            Só WebP, até {Math.floor(maxBytes / 1024)} KB e {maxSide} píxeis de lado.
          </span>
        </div>
        <StatusMessage kind="error" message={problem ?? error} />
      </form>
    </Dialog>
  );
}
