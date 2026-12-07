import { useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * O «Voltar» das páginas de detalhe leva ao sítio de onde se veio: uma ficha aberta a partir de um
 * pagamento volta ao pagamento, não à lista de pessoas. Quem abre a ligação (`OriginLink`) deixa no
 * estado da navegação o caminho e o texto do «voltar»; sem isso (página aberta por endereço, ou noutro
 * separador) vale o «voltar» de origem de cada página.
 */
export interface BackTarget {
  to: string;
  label: string;
}

/** Só se volta a páginas do painel (o estado da navegação nunca leva a outro sítio). */
export const readBack = (state: unknown): BackTarget | null => {
  const back = (state as { back?: { to?: unknown; label?: unknown } } | null)?.back;
  if (!back || typeof back.to !== 'string' || typeof back.label !== 'string') return null;
  return /^\/admin\/[A-Za-z0-9/_-]*$/.test(back.to) && !back.to.includes('//') ? { to: back.to, label: back.label } : null;
};

/** Para onde leva o «voltar» desta página: de onde se veio, ou o sítio de origem. */
export const useBack = (fallback: BackTarget): BackTarget => readBack(useLocation().state) ?? fallback;

// A posição da página de onde se saiu, por caminho; gasta-se uma vez, ao voltar.
const scrolls = new Map<string, number>();

export const rememberScroll = (path: string) => scrolls.set(path, window.scrollY);

export const forgetScrolls = () => scrolls.clear();

/** Ao voltar a uma página de detalhe, deixa-a onde estava. `ready`: quando já tem o conteúdo. */
export function useRestoreScroll(ready: boolean) {
  const { pathname, state } = useLocation();
  const restore = (state as { restore?: unknown } | null)?.restore === true;
  useLayoutEffect(() => {
    if (!ready || !restore) return;
    const top = scrolls.get(pathname);
    if (top === undefined) return;
    scrolls.delete(pathname);
    window.scrollTo({ top, behavior: 'instant' });
    const frame = requestAnimationFrame(() => window.scrollTo({ top, behavior: 'instant' }));
    return () => cancelAnimationFrame(frame);
  }, [ready, restore, pathname]);
}
