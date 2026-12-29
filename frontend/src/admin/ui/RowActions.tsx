import { BTN_SECONDARY } from './styles';

interface RowActionsProps {
  /** De quê, para os nomes dos botões. */
  name: string;
  onRemove: () => void;
  onEdit: () => void;
}

/** «Remover» e «Alterar» de uma linha de uma lista de conteúdo. */
export default function RowActions({ name, onRemove, onEdit }: RowActionsProps) {
  return (
    <div className="adm-cfp-actions">
      <button type="button" className="adm-link adm-link-button" aria-label={`Remover: ${name}`} onClick={onRemove}>
        Remover
      </button>
      <button type="button" className={BTN_SECONDARY} aria-label={`Alterar: ${name}`} onClick={onEdit}>
        Alterar
      </button>
    </div>
  );
}
