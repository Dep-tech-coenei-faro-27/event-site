import { useId, useRef, useState, type SyntheticEvent } from 'react';
import Dialog from '../ui/Dialog';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, HINT, INPUT, LABEL } from '../ui/styles';
import { COMMITTEE_GROUPS, MAX_AFFILIATION, MAX_NAME, MAX_ROLE, type CommitteeGroup, type Member, type MemberDraft } from './committeeApi';

interface MemberDialogProps {
  /** `null`: uma pessoa nova. */
  member: Member | null;
  busy: boolean;
  /** O que o servidor recusou. */
  error: string | null;
  /** Guarda; `true` se correu bem. Com `again`, o diálogo fica aberto para a pessoa seguinte. */
  onSave: (draft: MemberDraft, again: boolean) => Promise<boolean>;
  onEdit: () => void;
  onCancel: () => void;
}

/** Os dados de uma pessoa da comissão, como aparecem na página pública. */
export default function MemberDialog({ member, busy, error, onSave, onEdit, onCancel }: MemberDialogProps) {
  const [name, setName] = useState(member?.name ?? '');
  const [affiliation, setAffiliation] = useState(member?.affiliation ?? '');
  const [role, setRole] = useState(member?.role ?? '');
  const [section, setSection] = useState<CommitteeGroup>(member?.section ?? 'program');
  const [missing, setMissing] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const id = useId();
  const problem = missing ?? error;

  const save = async (again: boolean) => {
    if (busy) return;
    setAdded(null);
    if (!name.trim() || !affiliation.trim()) {
      setMissing('Escreve o nome e a instituição.');
      return;
    }
    const draft = { name: name.trim(), affiliation: affiliation.trim(), role: role.trim() || null, section };
    if (!(await onSave(draft, again)) || !again) return;
    // Fica o grupo: costuma-se acrescentar várias pessoas ao mesmo.
    setName('');
    setAffiliation('');
    setRole('');
    setAdded(`${draft.name} foi adicionada. Podes escrever a pessoa seguinte.`);
    nameField.current?.focus();
  };

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    void save(false);
  };

  const change = (set: (value: string) => void) => (value: string) => {
    set(value);
    setMissing(null);
    setAdded(null);
    onEdit();
  };

  const field = (label: string, value: string, set: (value: string) => void, max: number, extra: { hint?: string; ref?: typeof nameField } = {}) => {
    const fieldId = `${id}-${label}`;
    return (
      <div className="grid gap-1.5">
        <label htmlFor={fieldId} className={LABEL}>
          {label}
        </label>
        <input
          id={fieldId}
          ref={extra.ref}
          value={value}
          maxLength={max}
          autoComplete="off"
          onChange={(event) => change(set)(event.target.value)}
          aria-describedby={extra.hint ? `${fieldId}-hint` : undefined}
          className={INPUT}
        />
        {extra.hint && (
          <span id={`${fieldId}-hint`} className={HINT}>
            {extra.hint}
          </span>
        )}
      </div>
    );
  };

  return (
    <Dialog
      title={member ? 'Alterar pessoa' : 'Adicionar à comissão'}
      description={<p className="m-0">O que escreveres aqui fica público na página. Em inglês, como o resto dela.</p>}
      closable={!busy}
      onClose={onCancel}
      initialFocus={nameField}
      footer={
        <>
          <button type="button" onClick={onCancel} disabled={busy} className={BTN_SECONDARY}>
            {member ? 'Cancelar' : 'Fechar'}
          </button>
          {!member && (
            <button type="button" onClick={() => void save(true)} disabled={busy} className={BTN_SECONDARY}>
              Guardar e continuar
            </button>
          )}
          <button type="submit" form={`${id}-form`} disabled={busy} aria-busy={busy} className={BTN_PRIMARY}>
            {busy ? 'A guardar…' : 'Guardar'}
          </button>
        </>
      }
    >
      <form id={`${id}-form`} onSubmit={submit} noValidate className="grid gap-3">
        {field('Nome', name, setName, MAX_NAME, { ref: nameField })}
        {field('Instituição', affiliation, setAffiliation, MAX_AFFILIATION, { hint: 'Ex.: University of Algarve' })}
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-group`} className={LABEL}>
            Grupo
          </label>
          <select id={`${id}-group`} value={section} onChange={(event) => change((v) => setSection(v as CommitteeGroup))(event.target.value)} className={INPUT}>
            {COMMITTEE_GROUPS.map((group) => (
              <option key={group.key} value={group.key}>
                {group.label}
              </option>
            ))}
          </select>
        </div>
        {field('Função (opcional)', role, setRole, MAX_ROLE, { hint: 'Ex.: General Chair, Program Chair' })}
        <StatusMessage kind="error" message={problem} />
        <StatusMessage kind="success" message={added} />
      </form>
    </Dialog>
  );
}
