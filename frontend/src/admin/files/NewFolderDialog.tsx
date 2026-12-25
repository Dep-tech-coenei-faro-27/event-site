import { useId, useRef, useState, type SyntheticEvent } from 'react';
import Dialog from '../ui/Dialog';
import { BTN_PRIMARY, BTN_SECONDARY, HINT, INPUT, LABEL } from '../ui/styles';
import { FOLDER_PATTERN, NAME_MAX_LENGTH } from './filesApi';

interface NewFolderDialogProps {
  /** As pastas que o site já usa: não se podem criar. */
  reservedFolders: string[];
  /** O endereço do site, sem a barra final (`https://eneiconf.pt`), para mostrar onde fica. */
  origin: string;
  onCreate: (name: string) => void;
  onClose: () => void;
}

/**
 * Nova pasta. Não grava nada no servidor: uma pasta só existe enquanto tiver ficheiros, por isso este
 * passo só escolhe o nome e leva a pessoa para dentro da pasta, a enviar o primeiro ficheiro.
 */
export default function NewFolderDialog({ reservedFolders, origin, onCreate, onClose }: NewFolderDialogProps) {
  const ids = useId();
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');

  const reserved = reservedFolders.includes(name);
  const valid = FOLDER_PATTERN.test(name) && !reserved;
  const problem = name !== '' && !valid;

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (valid) onCreate(name);
  };

  return (
    <Dialog
      title="Nova pasta"
      description="Uma pasta só existe depois de lhe enviares o primeiro ficheiro."
      onClose={onClose}
      initialFocus={field}
      footer={
        <>
          <button type="button" onClick={onClose} className={BTN_SECONDARY}>
            Cancelar
          </button>
          <button type="submit" form={`${ids}-form`} disabled={!valid} className={BTN_PRIMARY}>
            Criar e carregar ficheiro…
          </button>
        </>
      }
    >
      <form id={`${ids}-form`} onSubmit={submit} noValidate className="grid gap-3">
        <div className="grid gap-1.5">
          <label htmlFor={`${ids}-name`} className={LABEL}>
            Nome da pasta
          </label>
          <input
            id={`${ids}-name`}
            ref={field}
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={NAME_MAX_LENGTH}
            value={name}
            onChange={(e) => setName(e.target.value.toLowerCase())}
            aria-invalid={problem}
            aria-describedby={`${ids}-hint`}
            className={INPUT}
          />
          <span id={`${ids}-hint`} className={problem ? 'error-text' : HINT}>
            {reserved
              ? 'Essa pasta já é usada pelo site. Escolhe outro nome.'
              : problem
                ? 'Só letras minúsculas (sem acentos), números e hífenes; não pode começar nem acabar com hífen.'
                : `Letras minúsculas, números e hífenes. Vai ficar em ${origin}/${name || 'nome-da-pasta'}/`}
          </span>
        </div>
      </form>
    </Dialog>
  );
}
