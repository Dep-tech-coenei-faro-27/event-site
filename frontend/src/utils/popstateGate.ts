/**
 * Deixa uma página travar o «Voltar» e o «Avançar» antes de o router os ver. No Chrome e no Edge os
 * ouvintes de `popstate` da `window` correm pela ordem de registo (também os de captura), por isso este
 * é registado ao carregar o módulo, que o `App.tsx` importa antes de o router existir.
 */
type Gate = (event: PopStateEvent) => void;

let gate: Gate | null = null;

window.addEventListener('popstate', (event) => gate?.(event));

/** Quem chama `stopImmediatePropagation` em `next` esconde a mudança do router. Devolve como sair. */
export function setPopstateGate(next: Gate) {
  gate = next;
  return () => {
    if (gate === next) gate = null;
  };
}
