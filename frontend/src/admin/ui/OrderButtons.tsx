const Chevron = ({ path }: { path: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={path} />
  </svg>
);

interface OrderButtonsProps {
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
  return (
    <div className={`adm-order${row ? ' adm-order--row' : ''}`}>
      <button type="button" aria-label={`Subir: ${name}`} disabled={busy || first} onClick={() => onMove(-1)}>
        <Chevron path="M6 15l6-6 6 6" />
      </button>
      <button type="button" aria-label={`Descer: ${name}`} disabled={busy || last} onClick={() => onMove(1)}>
        <Chevron path="M6 9l6 6 6-6" />
      </button>
    </div>
  );
}
