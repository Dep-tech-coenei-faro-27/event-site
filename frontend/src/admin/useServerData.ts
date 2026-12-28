import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Uma leitura do servidor. Só conta a resposta do último pedido, para uma resposta antiga nunca se
 * sobrepor a uma nova. `reload` mantém o que está à vista enquanto volta a pedir; `replace` fica com
 * o que o servidor devolveu ao gravar. `read` tem de ser estável.
 */
export function useServerData<T>(read: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const latest = useRef(0);

  const reload = useCallback((): Promise<void> => {
    const mine = ++latest.current;
    return read().then(
      (next) => {
        if (mine !== latest.current) return;
        setData(next);
        setError(null);
      },
      (failure: unknown) => {
        if (mine === latest.current) setError(failure);
      },
    );
  }, [read]);

  useEffect(() => {
    void reload();
    return () => {
      latest.current += 1;
    };
  }, [reload]);

  const retry = useCallback(() => {
    setError(null);
    return reload();
  }, [reload]);

  const replace = useCallback((next: T) => {
    latest.current += 1;
    setData(next);
    setError(null);
  }, []);

  return { data, error, reload, retry, replace };
}
