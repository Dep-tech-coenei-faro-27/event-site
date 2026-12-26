import { useEffect, useRef, type MouseEvent } from 'react';

const Chevron = ({ path }: { path: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={path} />
  </svg>
);

export interface OrderButtonsProps {
  /** O que se move, para o nome dos botões. */
  name: string;
  busy: boolean;
  first: boolean;
  last: boolean;
  /** Lado a lado, para um título; por omissão um por cima do outro. */
  row?: boolean;
  onMove: (step: -1 | 1) => void;
}

/** Subir e descer numa lista, num só controlo. */
export default function OrderButtons({ name, busy, first, last, row, onMove }: OrderButtonsProps) {
  const pressed = useRef<HTMLButtonElement | null>(null);

  // Enquanto o pedido corre os botões ficam inativos e o browser tira-lhes o foco: quem usa o teclado
  // voltava ao início da página. Devolve-se ao mesmo botão, ou ao outro se este chegou ao limite.
  useEffect(() => {
    const button = pressed.current;
    if (busy || !button) return;
    pressed.current = null;
    if (document.activeElement !== document.body && document.activeElement !== button) return;
    const target = button.disabled ? button.parentElement?.querySelector<HTMLButtonElement>('button:enabled') : button;
    target?.focus();
  }, [busy]);

  const move = (step: -1 | 1, event: MouseEvent<HTMLButtonElement>) => {
    // Só pelo teclado (`detail` 0): com o rato a página não deve saltar atrás do que se moveu.
    if (event.detail === 0) pressed.current = event.currentTarget;
    onMove(step);
  };

  return (
    <div className={`adm-order${row ? ' adm-order--row' : ''}`}>
      <button type="button" aria-label={`Subir: ${name}`} disabled={busy || first} onClick={(event) => move(-1, event)}>
        <Chevron path="M6 15l6-6 6 6" />
      </button>
      <button type="button" aria-label={`Descer: ${name}`} disabled={busy || last} onClick={(event) => move(1, event)}>
        <Chevron path="M6 9l6 6 6-6" />
      </button>
    </div>
  );
}
