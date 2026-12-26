import ConfirmDialog from './ConfirmDialog';

interface ResetDateDialogProps {
  label: string;
  /** O que vale agora e o que passa a valer, já escritos como se veem na lista. */
  current: string;
  fallback: string;
  warning?: string;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Confirmar que uma data volta ao valor por omissão. */
export default function ResetDateDialog({ label, current, fallback, warning, busy, error, onConfirm, onCancel }: ResetDateDialogProps) {
  return (
    <ConfirmDialog
      title={`Repor: ${label}`}
      confirmLabel="Repor"
      busy={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
      description={
        <>
          <p className="m-0">Hoje está: {current}</p>
          <p className="m-0">Volta a ficar: {fallback}</p>
          {warning && (
            <div className="mt-3">
              <p className="note">{warning}</p>
            </div>
          )}
        </>
      }
    />
  );
}
