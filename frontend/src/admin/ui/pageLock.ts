/** As teclas que fazem a página andar, e para que lado. */
const SCROLL_KEYS: Record<string, number> = { ArrowUp: -1, PageUp: -1, Home: -1, ArrowDown: 1, PageDown: 1, End: 1, ' ': 1 };

/** Há, entre o alvo e a página, uma caixa que ainda tenha para onde andar (um diálogo alto, uma lista)? */
function scrollsInside(target: EventTarget | null, direction: number): boolean {
  for (let box = target instanceof Element ? target : null; box && box !== document.body; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
    if (direction < 0 ? box.scrollTop > 0 : box.scrollTop + box.clientHeight < box.scrollHeight - 1) return true;
  }
  return false;
}

/** O elemento usa ele próprio a tecla: escreve-se nele, escolhe-se nele, ou o espaço carrega-lhe. */
const takesKey = (target: EventTarget | null, key: string): boolean =>
  target instanceof Element &&
  // Numa caixa de verificação ou num botão, as setas fazem andar a página.
  target.matches(key === ' ' ? 'input, textarea, select, button, summary' : 'input:not([type=checkbox], [type=button], [type=submit], [type=reset]), textarea, select');

/**
 * Para a página de trás não se mexer enquanto há um diálogo, sem nada mudar no ecrã. Devolve o que repõe tudo.
 *
 * Onde a barra de scroll ocupa espaço (o computador), escondê-la fazia o ecrã piscar: fica onde está, e
 * trava-se a roda, o dedo e as teclas que fariam a página andar. Onde não ocupa (telemóvel, iPad), basta o
 * `overflow` no `<html>`; no `<body>`, como o `<html>` tem `overflow-x: clip`, a barra de topo e o menu
 * soltavam-se do sítio onde estão presos.
 */
export function lockPage(): () => void {
  const root = document.documentElement;
  if (window.innerWidth <= root.clientWidth) {
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = previous;
    };
  }

  const onWheel = (event: WheelEvent) => {
    // Com Ctrl é o zoom e com Shift é para os lados; sem movimento na vertical a página não anda.
    if (!event.ctrlKey && !event.shiftKey && event.deltaY !== 0 && !scrollsInside(event.target, event.deltaY)) event.preventDefault();
  };
  const onTouchMove = (event: TouchEvent) => {
    if (!scrollsInside(event.target, -1) && !scrollsInside(event.target, 1)) event.preventDefault();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const direction = SCROLL_KEYS[event.key];
    if (!direction || event.ctrlKey || event.metaKey || event.altKey || takesKey(event.target, event.key)) return;
    if (!scrollsInside(event.target, event.key === ' ' && event.shiftKey ? -1 : direction)) event.preventDefault();
  };

  document.addEventListener('wheel', onWheel, { passive: false });
  document.addEventListener('touchmove', onTouchMove, { passive: false });
  document.addEventListener('keydown', onKeyDown);
  return () => {
    document.removeEventListener('wheel', onWheel);
    document.removeEventListener('touchmove', onTouchMove);
    document.removeEventListener('keydown', onKeyDown);
  };
}
