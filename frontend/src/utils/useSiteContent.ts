import { useEffect, useState } from 'react';
import { http } from './http';

/** Ao fim disto sem resposta mostra-se a cópia do site; se a resposta ainda chegar, substitui-a. */
export const PATIENCE_MS = 5000;

/**
 * Conteúdo do site que vem do painel: `null` enquanto não há resposta. Se o pedido falhar, demorar ou vier
 * com outra forma, fica `fallback`. `parse` e `fallback` têm de ser estáveis (de fora do componente).
 */
export function useSiteContent<T>(path: string, parse: (raw: unknown) => T | null, fallback: T): T | null {
  const [content, setContent] = useState<T | null>(null);

  useEffect(() => {
    let current = true;
    const patience = window.setTimeout(() => setContent(() => fallback), PATIENCE_MS);
    const settle = (next: T) => {
      window.clearTimeout(patience);
      if (current) setContent(() => next);
    };
    http<unknown>(path).then(
      (raw) => settle(parse(raw) ?? fallback),
      () => settle(fallback),
    );
    return () => {
      current = false;
      window.clearTimeout(patience);
    };
  }, [path, parse, fallback]);

  return content;
}
