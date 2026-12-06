import { createContext } from 'react';

/**
 * Onde a faixa de título da casca recebe o `<h1>` de cada página (ver `PageHero`).
 * `undefined` fora da casca (a página mostra o título no sítio onde está); `null` enquanto a casca
 * ainda não desenhou a faixa; o elemento da faixa depois disso.
 */
export const HeroSlotContext = createContext<HTMLElement | null | undefined>(undefined);
