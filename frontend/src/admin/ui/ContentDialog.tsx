import { useId, type ReactNode, type RefObject, type SyntheticEvent } from 'react';
import Dialog from './Dialog';
import StatusMessage from './StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY } from './styles';

interface ContentDialogProps {
  title: string;
  /** Um pedido está a correr: nada se fecha nem se envia duas vezes. */
  busy: boolean;
  error: string | null;
  initialFocus: RefObject<HTMLElement | null>;
  onSubmit: () => void;
  onCancel: () => void;
  children: ReactNode;
}

/** Um formulário de conteúdo do site num diálogo: o que se guarda aparece logo. */
export default function ContentDialog({ title, busy, error, initialFocus, onSubmit, onCancel, children }: ContentDialogProps) {
  const id = useId();

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!busy) onSubmit();
  };

  return (
    <Dialog
      title={title}
      description={<p className="m-0">Aparece no site assim que guardares.</p>}
      closable={!busy}
      onClose={onCancel}
      initialFocus={initialFocus}
      footer={
        <>
          <button type="button" onClick={onCancel} disabled={busy} className={BTN_SECONDARY}>
            Cancelar
          </button>
          <button type="submit" form={id} disabled={busy} aria-busy={busy} className={BTN_PRIMARY}>
            {busy ? 'A guardar…' : 'Guardar'}
          </button>
        </>
      }
    >
      <form id={id} onSubmit={submit} noValidate className="grid gap-3">
        {children}
        <StatusMessage kind="error" message={error} />
      </form>
    </Dialog>
  );
}
