import { useId, useRef, useState, type SyntheticEvent } from 'react';
import { TEAM_DEPARTMENTS, type TeamDepartmentId } from '../../data/teamDepartments';
import { FILE_INPUT_CLASS } from '../../utils/fileInputClass';
import Dialog from '../ui/Dialog';
import SelectMenu from '../ui/SelectMenu';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, HINT, INPUT, LABEL } from '../ui/styles';
import { NAME_MAX_LENGTH, ROLE_MAX_LENGTH, type Member, type MemberDraft } from './teamApi';

const OPTIONS = TEAM_DEPARTMENTS.map(({ id, label }) => ({ key: id, label }));

interface MemberDialogProps {
  /** `null`: uma pessoa nova. */
  member: Member | null;
  maxBytes: number;
  maxSide: number;
  busy: boolean;
  /** O que o servidor recusou. */
  error: string | null;
  onSave: (draft: MemberDraft) => void;
  onEdit: () => void;
  onCancel: () => void;
}

/** O nome, o cargo, o departamento e a fotografia, como aparecem na página da equipa. */
export default function MemberDialog({ member, maxBytes, maxSide, busy, error, onSave, onEdit, onCancel }: MemberDialogProps) {
  const [name, setName] = useState(member?.name ?? '');
  const [role, setRole] = useState(member?.role ?? '');
  const [department, setDepartment] = useState<TeamDepartmentId>(member?.department ?? OPTIONS[0].key);
  const [photo, setPhoto] = useState<File | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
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
    // O servidor confirma o conteúdo; isto só evita enviar o que já se sabe que vai recusar.
    if (photo && photo.type !== 'image/webp') return setProblem('A fotografia tem de ser WebP.');
    if (photo && photo.size > maxBytes) return setProblem(`A fotografia não pode passar ${Math.floor(maxBytes / 1024)} KB.`);
    onSave({ name: name.trim(), role: role.trim(), department, photo, removePhoto });
  };

  return (
    <Dialog
      title={member ? 'Alterar pessoa' : 'Adicionar pessoa'}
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
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-role`} className={LABEL}>
            Cargo (opcional)
          </label>
          <input
            id={`${id}-role`}
            value={role}
            maxLength={ROLE_MAX_LENGTH}
            autoComplete="off"
            onChange={(event) => {
              setRole(event.target.value);
              edited();
            }}
            className={INPUT}
          />
        </div>
        <SelectMenu
          label="Departamento"
          value={department}
          options={OPTIONS}
          onChange={(value) => {
            setDepartment(value);
            edited();
          }}
        />
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-photo`} className={LABEL}>
            {member?.imageUrl ? 'Fotografia nova (opcional)' : 'Fotografia (opcional)'}
          </label>
          <input
            id={`${id}-photo`}
            type="file"
            accept="image/webp,.webp"
            aria-describedby={`${id}-hint`}
            onChange={(event) => {
              setPhoto(event.target.files?.[0] ?? null);
              edited();
            }}
            className={FILE_INPUT_CLASS}
          />
          <span id={`${id}-hint`} className={HINT}>
            Quadrada, só WebP, até {Math.floor(maxBytes / 1024)} KB e {maxSide} píxeis de lado.
          </span>
        </div>
        {member?.imageUrl && !photo && (
          <label className="adm-check">
            <input
              type="checkbox"
              checked={removePhoto}
              onChange={(event) => {
                setRemovePhoto(event.target.checked);
                edited();
              }}
            />
            Tirar a fotografia atual
          </label>
        )}
        <StatusMessage kind="error" message={problem ?? error} />
      </form>
    </Dialog>
  );
}
