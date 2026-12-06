import { useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { HeroSlotContext } from './heroSlot';

/**
 * O título da página, na faixa grande por baixo da barra de topo (no desenho do painel). Cada página
 * escreve o seu e a casca só dá o sítio: assim há sempre um único `<h1>` e o texto vive com a página.
 */
export default function PageHero({
  eyebrow = 'Painel de administração',
  title,
  children,
}: {
  eyebrow?: string;
  title: ReactNode;
  /** O parágrafo por baixo do título. */
  children?: ReactNode;
}) {
  const slot = useContext(HeroSlotContext);
  const content = (
    <>
      <p className="adm-eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      {children && <p className="adm-lead">{children}</p>}
    </>
  );
  // Fora da casca não há faixa: o título fica onde a página o escreveu.
  if (slot === undefined) return <header className="adm adm-hero-inline">{content}</header>;
  // A casca ainda não tem a faixa pronta (é questão de um instante).
  if (slot === null) return null;
  return createPortal(content, slot);
}
