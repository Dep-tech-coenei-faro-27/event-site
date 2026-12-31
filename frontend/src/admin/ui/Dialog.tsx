import { useEffect, useId, useRef, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { lockPage } from './pageLock';

// Os diálogos abertos, do mais antigo para o mais recente: só o de cima prende o foco.
const stack: string[] = [];

// O bloqueio é um só para todos os diálogos abertos, seja qual for a ordem em que fecham.
let unlockPage: (() => void) | null = null;

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface DialogProps {
  title: string;
  /** Texto por baixo do título; liga-se ao diálogo para o leitor de ecrã o ler. */
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** Esc e um clique fora fecham? Falso enquanto há um pedido a correr, para não se perder o resultado. */
  closable?: boolean;
  onClose: () => void;
  /** O elemento que recebe o foco ao abrir (por omissão, o primeiro que se pode focar). */
  initialFocus?: RefObject<HTMLElement | null>;
}

/**
 * Diálogo modal acessível: `role="dialog"` com título e descrição, o foco fica preso lá dentro
 * (Tab e Shift+Tab dão a volta), Esc ou um clique fora fecham, a página de trás não se mexe e, ao
 * fechar, o foco volta ao elemento que o abriu. Com vários abertos ao mesmo tempo, só o de cima responde.
 */
export default function Dialog({ title, description, children, footer, closable = true, onClose, initialFocus }: DialogProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;
  const box = useRef<HTMLDivElement>(null);
  // O que está ao serviço do momento: os valores mais recentes sem reabrir o diálogo.
  const latest = useRef({ closable, onClose });
  useEffect(() => {
    latest.current = { closable, onClose };
  });

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    stack.push(id);
    unlockPage ??= lockPage();

    const first = box.current?.querySelector<HTMLElement>(FOCUSABLE);
    (initialFocus?.current ?? first ?? box.current)?.focus();

    // Se o foco fugir para fora (um script, o leitor de ecrã), volta cá para dentro.
    const pullBack = (event: FocusEvent) => {
      if (stack.at(-1) !== id || !box.current) return;
      if (event.target instanceof Node && !box.current.contains(event.target)) {
        (box.current.querySelector<HTMLElement>(FOCUSABLE) ?? box.current).focus();
      }
    };
    document.addEventListener('focusin', pullBack);

    return () => {
      document.removeEventListener('focusin', pullBack);
      stack.splice(stack.indexOf(id), 1);
      if (stack.length === 0) {
        unlockPage?.();
        unlockPage = null;
      }
      if (opener?.isConnected) opener.focus();
    };
    // Só ao abrir e ao fechar: o `initialFocus` é de quem abre.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (stack.at(-1) !== id) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (latest.current.closable) latest.current.onClose();
      return;
    }
    if (event.key !== 'Tab' || !box.current) return;
    const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey && (active === items[0] || active === box.current)) {
      event.preventDefault();
      items[items.length - 1].focus();
    } else if (!event.shiftKey && active === items[items.length - 1]) {
      event.preventDefault();
      items[0].focus();
    }
  };

  // Fecha com um clique que comece e acabe no fundo: selecionar texto e largar fora não fecha, e com
  // uma lista aberta o primeiro clique fora fecha só a lista.
  const pressedOutside = useRef(false);
  const onPointerDown = (event: MouseEvent<HTMLDivElement>) => {
    pressedOutside.current = event.target === event.currentTarget && !box.current?.querySelector('[aria-expanded="true"]');
  };
  // O fundo não tira o foco de dentro do diálogo, para o Esc e o Tab continuarem a funcionar.
  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) event.preventDefault();
  };
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || !pressedOutside.current || stack.at(-1) !== id) return;
    if (latest.current.closable) latest.current.onClose();
  };

  // Os diálogos saem para o fim da página, fora da `.adm` da casca: levam a sua própria à volta.
  return createPortal(
    <div className="adm">
      <div onKeyDown={onKeyDown} onPointerDown={onPointerDown} onMouseDown={onMouseDown} onClick={onClick} className="adm-veil">
        <div
          ref={box}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={description ? descriptionId : undefined}
          tabIndex={-1}
          className="modal"
        >
          <div className="modal-head">
            <h2 id={titleId}>{title}</h2>
          </div>
          <div className="modal-body">
            {description && (
              <div id={descriptionId} className="modal-desc">
                {description}
              </div>
            )}
            {children}
          </div>
          {footer && <div className="modal-foot">{footer}</div>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
