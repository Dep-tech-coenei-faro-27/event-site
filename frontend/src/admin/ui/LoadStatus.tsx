import { useLayoutEffect, useRef } from 'react';

type Loading = { state: 'loading'; message?: string; className?: string };
type Failure = {
  state: 'error';
  /** O que falhou e o que fazer (ver `adminLoadErrorMessage`). */
  message: string;
  onRetry: () => void;
  title?: string;
  /** 1 quando o estado ocupa a página inteira (não há outro <h1>); 2 dentro de uma página. */
  titleLevel?: 1 | 2;
  className?: string;
};

/**
 * Estado de um pedido à API no desenho do painel: «A carregar…» (`role="status"`) ou a falha com
 * «Tentar novamente» (`role="alert"`). O erro recebe o foco, para o leitor de ecrã e o teclado irem
 * direto ao botão. Leva a sua `.adm`, porque também aparece fora da casca (a entrada).
 */
export default function LoadStatus(props: Loading | Failure) {
  const errorRef = useRef<HTMLDivElement>(null);
  const isError = props.state === 'error';

  // Antes de pintar: o foco já está no erro quando ele aparece.
  useLayoutEffect(() => {
    if (isError) errorRef.current?.focus();
  }, [isError]);

  if (props.state === 'loading') {
    return (
      <div className="adm">
        <div role="status" className={`adm-loading ${props.className ?? ''}`}>
          {props.message ?? 'A carregar…'}
        </div>
      </div>
    );
  }

  const Heading = props.titleLevel === 1 ? 'h1' : 'h2';
  return (
    <div className="adm">
      <div ref={errorRef} role="alert" tabIndex={-1} className={`adm-status-error ${props.className ?? ''}`}>
        <Heading>{props.title ?? 'Não foi possível carregar.'}</Heading>
        <p>{props.message}</p>
        <button type="button" onClick={props.onRetry} className="btn primary">
          Tentar novamente
        </button>
      </div>
    </div>
  );
}
