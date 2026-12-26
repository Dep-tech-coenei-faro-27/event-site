import { useRef, useState } from 'react';
import { TEAM_DEPARTMENTS, type TeamDepartmentId } from '../../data/teamDepartments';
import { NAME_MAX_LENGTH, imageProblem, type ImageLimits } from '../content';
import ContentDialog from '../ui/ContentDialog';
import ImageField from '../ui/ImageField';
import SelectMenu from '../ui/SelectMenu';
import TextField from '../ui/TextField';
import { useFormProblem } from '../useFormProblem';
import { ROLE_MAX_LENGTH, type Member, type MemberDraft } from './teamApi';

const OPTIONS = TEAM_DEPARTMENTS.map(({ id, label }) => ({ key: id, label }));

interface MemberDialogProps {
  /** `null`: uma pessoa nova. */
  member: Member | null;
  limits: ImageLimits;
  busy: boolean;
  /** O que o servidor recusou. */
  error: string | null;
  onSave: (draft: MemberDraft) => void;
  onEdit: () => void;
  onCancel: () => void;
}

/** O nome, o cargo, o departamento e a fotografia, como aparecem na página da equipa. */
export default function MemberDialog({ member, limits, busy, error, onSave, onEdit, onCancel }: MemberDialogProps) {
  const [name, setName] = useState(member?.name ?? '');
  const [role, setRole] = useState(member?.role ?? '');
  const [department, setDepartment] = useState<TeamDepartmentId>(member?.department ?? OPTIONS[0].key);
  const [photo, setPhoto] = useState<File | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const { problem, setProblem, edited } = useFormProblem(onEdit);
  const nameField = useRef<HTMLInputElement>(null);

  const submit = () => {
    const refused = !name.trim() ? 'Escreve o nome.' : photo && imageProblem(photo, 'A fotografia', limits);
    if (refused) return setProblem(refused);
    onSave({ name: name.trim(), role: role.trim(), department, photo, removePhoto });
  };

  const change = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    edited();
  };

  return (
    <ContentDialog
      title={member ? 'Alterar pessoa' : 'Adicionar pessoa'}
      busy={busy}
      error={problem ?? error}
      initialFocus={nameField}
      onSubmit={submit}
      onCancel={onCancel}
    >
      <TextField label="Nome" value={name} maxLength={NAME_MAX_LENGTH} inputRef={nameField} onChange={change(setName)} />
      <TextField label="Cargo (opcional)" value={role} maxLength={ROLE_MAX_LENGTH} onChange={change(setRole)} />
      <SelectMenu label="Departamento" value={department} options={OPTIONS} onChange={change(setDepartment)} />
      <ImageField
        label={member?.imageUrl ? 'Fotografia nova (opcional)' : 'Fotografia (opcional)'}
        hint={`Quadrada, só WebP, até ${Math.floor(limits.maxBytes / 1024)} KB e ${limits.maxSide} píxeis de lado.`}
        onChange={change(setPhoto)}
      />
      {member?.imageUrl && !photo && (
        <label className="adm-check">
          <input type="checkbox" checked={removePhoto} onChange={(event) => change(setRemovePhoto)(event.target.checked)} />
          Tirar a fotografia atual
        </label>
      )}
    </ContentDialog>
  );
}
