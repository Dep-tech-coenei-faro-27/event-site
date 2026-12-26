import { useState } from 'react';
import StatusMessage from './StatusMessage';
import { BTN_PRIMARY } from './styles';

interface CopyButtonProps {
  /** O que vai para a área de transferência. */
  text: string;
  label: string;
  done: string;
  failed: string;
}

/** Copiar um texto e dizer se correu bem. */
export default function CopyButton({ text, label, done, failed }: CopyButtonProps) {
  const [copied, setCopied] = useState<boolean | null>(null);

  const copy = () => {
    // Sem a API da área de transferência (ligação sem HTTPS) também se diz que falhou.
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => setCopied(true),
        () => setCopied(false),
      );
  };

  return (
    <div className="adm-list-copy">
      <button type="button" className={BTN_PRIMARY} onClick={copy}>
        {label}
      </button>
      <StatusMessage kind="success" message={copied ? done : null} />
      <StatusMessage kind="error" message={copied === false ? failed : null} />
    </div>
  );
}
