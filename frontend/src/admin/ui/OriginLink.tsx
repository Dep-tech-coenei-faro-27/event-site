import type { CSSProperties, ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { rememberScroll, type BackTarget } from '../backLink';

/** Uma ligação para outra página do painel que se pode desfazer com o «Voltar» da página de destino: volta aqui, onde se estava. */
export default function OriginLink({
  to,
  backLabel,
  className,
  style,
  children,
}: {
  to: string;
  /** O texto do «voltar» da página de destino, por exemplo «← Voltar ao pagamento». */
  backLabel: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  const back: BackTarget = { to: pathname, label: backLabel };
  return (
    <Link to={to} state={{ back }} onClick={() => rememberScroll(pathname)} className={className} style={style}>
      {children}
    </Link>
  );
}
