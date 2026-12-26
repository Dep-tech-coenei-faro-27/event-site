import { useRef, useState } from 'react';
import { NAME_MAX_LENGTH, imageProblem, type ImageLimits } from '../content';
import ContentDialog from '../ui/ContentDialog';
import ImageField from '../ui/ImageField';
import SelectMenu from '../ui/SelectMenu';
import TextField from '../ui/TextField';
import { useFormProblem } from '../useFormProblem';
import { TIERS, type Partner, type PartnerDraft, type Tier } from './partnersApi';

interface PartnerDialogProps {
  /** `null`: uma empresa nova. */
  partner: Partner | null;
  limits: ImageLimits;
  busy: boolean;
  /** O que o servidor recusou. */
  error: string | null;
  onSave: (draft: PartnerDraft) => void;
  onEdit: () => void;
  onCancel: () => void;
}

/** O nome, o nível e o logótipo de uma empresa, como aparecem na página inicial. */
export default function PartnerDialog({ partner, limits, busy, error, onSave, onEdit, onCancel }: PartnerDialogProps) {
  const [name, setName] = useState(partner?.name ?? '');
  const [tier, setTier] = useState<Tier>(partner?.tier ?? 'partner');
  const [logo, setLogo] = useState<File | null>(null);
  const { problem, setProblem, edited } = useFormProblem(onEdit);
  const nameField = useRef<HTMLInputElement>(null);

  const submit = () => {
    const refused = !name.trim()
      ? 'Escreve o nome.'
      : !partner && !logo
        ? 'Escolhe o logótipo.'
        : logo && imageProblem(logo, 'O logótipo', limits);
    if (refused) return setProblem(refused);
    onSave({ name: name.trim(), tier, logo });
  };

  const change = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    edited();
  };

  return (
    <ContentDialog
      title={partner ? 'Alterar empresa' : 'Adicionar empresa'}
      busy={busy}
      error={problem ?? error}
      initialFocus={nameField}
      onSubmit={submit}
      onCancel={onCancel}
    >
      <TextField label="Nome" value={name} maxLength={NAME_MAX_LENGTH} inputRef={nameField} onChange={change(setName)} />
      <SelectMenu label="Nível" value={tier} options={TIERS} onChange={change(setTier)} />
      <ImageField
        label={partner ? 'Logótipo novo (opcional)' : 'Logótipo'}
        hint={`Só WebP, até ${Math.floor(limits.maxBytes / 1024)} KB e ${limits.maxSide} píxeis de lado.`}
        onChange={change(setLogo)}
      />
    </ContentDialog>
  );
}
