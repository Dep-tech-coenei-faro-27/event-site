import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

/**
 * O padrão «combobox só de seleção» do WAI-ARIA, sem aspeto: o botão mantém o foco e aponta para a opção ativa com
 * `aria-activedescendant`. Usado pelo filtro da Agenda e pelas listas do painel; cada um desenha o seu.
 */
export function useSelectOnlyCombobox(count: number, selected: number, onChoose: (index: number) => void) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const buttonId = `${uid}-button`;
  const listId = `${uid}-list`;
  const optionId = (index: number) => `${uid}-opt-${index}`;

  // Tocar fora fecha.
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const show = () => {
    setActive(selected);
    setOpen(true);
  };
  const choose = (index: number) => {
    onChoose(index);
    setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault();
        show();
      }
      return;
    }
    const moves: Record<string, number> = {
      ArrowDown: Math.min(active + 1, count - 1),
      ArrowUp: Math.max(active - 1, 0),
      Home: 0,
      End: count - 1,
    };
    if (event.key in moves) {
      event.preventDefault();
      setActive(moves[event.key]);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(active);
    } else if (event.key === 'Escape') {
      // Fecha só a lista: um diálogo à volta fica aberto.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  return {
    rootRef,
    open,
    buttonId,
    listId,
    buttonProps: {
      id: buttonId,
      type: 'button' as const,
      role: 'combobox',
      'aria-haspopup': 'listbox' as const,
      'aria-expanded': open,
      'aria-controls': listId,
      'aria-activedescendant': open ? optionId(active) : undefined,
      onClick: () => (open ? setOpen(false) : show()),
      onKeyDown,
    },
    optionProps: (index: number) => ({
      id: optionId(index),
      role: 'option',
      'aria-selected': index === selected,
      className: index === active ? 'is-active' : undefined,
      onPointerEnter: () => setActive(index),
      onPointerDown: (event: ReactPointerEvent) => event.preventDefault(),
      onClick: () => choose(index),
    }),
  };
}
