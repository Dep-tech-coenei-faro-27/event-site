import { useCallback, useEffect, useRef, useState } from 'react';
import { listAccess, type AccessRow } from '../accessApi';

export type AccessListState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; rows: AccessRow[] };

/**
 * Quem tem acesso agora (só os ativos). Só conta a resposta do último pedido, para uma resposta
 * antiga nunca se sobrepor a uma nova. `reload` mantém a lista à vista enquanto volta a pedir.
 */
export function useAccessList() {
  const [rows, setRows] = useState<AccessRow[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const latest = useRef(0);

  const reload = useCallback((): Promise<void> => {
    const mine = ++latest.current;
    return listAccess(false).then(
      (list) => {
        if (mine !== latest.current) return;
        setRows(list);
        setError(null);
      },
      (failure: unknown) => {
        if (mine === latest.current) setError(failure);
      },
    );
  }, []);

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

  let state: AccessListState = { status: 'loading' };
  if (error) state = { status: 'error', error };
  else if (rows) state = { status: 'ready', rows };
  return { state, reload, retry };
}
