import type { ReactNode } from 'react';
import { MAIN_ID } from '../components/SkipLink';

/** Uma página sozinha, fora da casca (entrada, «Sem permissão»): um cartão ao centro. */
export default function AdminCard({ children }: { children: ReactNode }) {
  return (
    <main id={MAIN_ID} tabIndex={-1} className="adm adm-solo">
      <div className="card">{children}</div>
    </main>
  );
}

export const CARD_TITLE = 'adm-card-title';
export const CARD_TEXT = 'adm-card-text';
export const CARD_BUTTON = 'btn primary';
export const CARD_LINK = 'adm-link';
/** Um botão que se lê como ligação («Sair»). */
export const CARD_LINK_BUTTON = 'adm-link adm-link-button';
