import { useEffect, useState } from 'react';

/**
 * O valor, mas só depois de uma pausa na escrita (a pesquisa à medida que se escreve não faz um
 * pedido por letra). A pausa é maior com 1–2 letras, que dão as pesquisas mais caras e menos úteis
 * (acertam em quase tudo), e menor a partir de 3. Esvaziar a caixa é imediato: voltar à lista inteira
 * não tem de esperar.
 */
export const SHORT_PAUSE_MS = 600;
export const LONG_PAUSE_MS = 250;

export const pauseFor = (value: string) => (value.length <= 2 ? SHORT_PAUSE_MS : LONG_PAUSE_MS);

export function useDebouncedValue(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), value === '' ? 0 : pauseFor(value));
    return () => clearTimeout(timer);
  }, [value]);
  return value === '' ? '' : settled;
}
