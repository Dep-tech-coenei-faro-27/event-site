import { useEffect, useLayoutEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { setPopstateGate } from '../utils/popstateGate';

/** Para o que tira a pessoa da página sem ser um link (o «Sair»): `<button {...{ [LEAVES_PAGE]: true }}>`. */
export const LEAVES_PAGE = 'data-leaves-page';

/** A posição no histórico, que o router guarda em cada entrada. */
const historyIndex = (): number | null => (typeof window.history.state?.idx === 'number' ? window.history.state.idx : null);

/**
 * No «Voltar», o Chrome e o Edge põem o scroll onde estava na outra página e desenham-na assim antes de o
 * aviso conseguir regressar: a página saltava. Só conta o que estiver dito na entrada do histórico antes de
 * se sair dela, por isso vale para o painel inteiro (as entradas novas herdam-no). Em cada mudança de página
 * o site já vai ao topo ou repõe ele próprio a posição, por isso nada mais muda.
 */
export function useKeepScrollOnBack() {
  useLayoutEffect(() => {
    window.history.scrollRestoration = 'manual';
    return () => {
      window.history.scrollRestoration = 'auto';
    };
  }, []);
}

/**
 * Segura quem tem alterações por gravar e está a sair da página: um link ou o «Sair», o «Voltar» e o
 * «Avançar» do browser, e fechar ou recarregar o separador (aí o aviso é o do próprio browser).
 * O router é um `BrowserRouter`, sem `useBlocker`: trava-se o clique e o `popstate` antes de ele os ver.
 * Um só de cada vez: só uma página por vez pode ter alterações por gravar.
 */
export function useLeaveGuard(dirty: boolean) {
  const { pathname } = useLocation();
  /** O que se ia fazer, para o repetir se a pessoa quiser mesmo sair. */
  const [pending, setPending] = useState<{ go: () => void } | null>(null);
  // Gravadas ou descartadas entretanto: já não há nada a perguntar.
  if (pending && !dirty) setPending(null);

  useEffect(() => {
    if (!dirty) return;
    let index = historyIndex();
    let allowed = false;

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    const onClick = (event: MouseEvent) => {
      // Com Ctrl, Shift, etc. abre noutro separador ou janela: esta página fica.
      if (allowed || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;
      const element = event.target.closest<HTMLElement>(`a[href], [${LEAVES_PAGE}]`);
      if (!element) return;
      if (element instanceof HTMLAnchorElement) {
        // Para outro site a página é descarregada e quem avisa é o `beforeunload`.
        if (element.target === '_blank' || element.hasAttribute('download')) return;
        if (element.origin !== window.location.origin || element.pathname === pathname) return;
      }
      event.preventDefault();
      event.stopPropagation();
      setPending({
        go: () => {
          allowed = true;
          element.click();
          allowed = false;
        },
      });
    };

    const onPopState = (event: PopStateEvent) => {
      const next = historyIndex();
      if (allowed) {
        allowed = false;
        return;
      }
      if (window.location.pathname === pathname) {
        index = next ?? index;
        return;
      }
      if (next === null || index === null) return;
      // O router não vê a saída: volta-se logo a esta página (o ramo de cima) e só depois se pergunta.
      event.stopImmediatePropagation();
      const delta = next - index;
      window.history.go(-delta);
      setPending({
        go: () => {
          allowed = true;
          window.history.go(delta);
        },
      });
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    const stopGate = setPopstateGate(onPopState);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
      stopGate();
    };
  }, [dirty, pathname]);

  return {
    asking: pending !== null,
    stay: () => setPending(null),
    leave: () => {
      setPending(null);
      pending?.go();
    },
  };
}
