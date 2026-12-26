import type { ReactNode } from 'react';
import OrderButtons, { type OrderButtonsProps } from './OrderButtons';
import { BTN_SECONDARY } from './styles';

interface MediaRowProps extends Omit<OrderButtonsProps, 'row'> {
  /** Uma pessoa: a fotografia é quadrada e enche a moldura. */
  photo?: boolean;
  image: ReactNode;
  /** Por baixo do nome. */
  detail: string;
  onRemove: () => void;
  onEdit: () => void;
}

/** Uma linha de uma lista de conteúdo: a ordem, a imagem, o nome e as ações. */
export default function MediaRow({ photo, image, detail, onRemove, onEdit, ...order }: MediaRowProps) {
  const { name } = order;
  return (
    <li className={`adm-media-row${photo ? ' adm-media-row--photo' : ''}`}>
      <OrderButtons {...order} />
      <div className={`adm-media-thumb${photo ? ' adm-media-thumb--photo' : ''}`}>{image}</div>
      <div className="adm-cfp-what">
        <strong>{name}</strong>
        <span>{detail}</span>
      </div>
      <div className="adm-cfp-actions">
        <button type="button" className="adm-link adm-link-button" aria-label={`Remover: ${name}`} onClick={onRemove}>
          Remover
        </button>
        <button type="button" className={BTN_SECONDARY} aria-label={`Alterar: ${name}`} onClick={onEdit}>
          Alterar
        </button>
      </div>
    </li>
  );
}
