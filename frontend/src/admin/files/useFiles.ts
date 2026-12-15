import { useCallback, useEffect, useRef, useState } from 'react';
import { listFiles, type FileList } from './filesApi';

export type FilesState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | ({ status: 'ready' } & FileList);

/** Os ficheiros enviados. Só conta a resposta do último pedido; `reload` mantém a lista à vista. */
export function useFiles() {
  const [list, setList] = useState<FileList | null>(null);
  const [error, setError] = useState<unknown>(null);
  const latest = useRef(0);

  const reload = useCallback((): Promise<void> => {
    const mine = ++latest.current;
    return listFiles().then(
      (result) => {
        if (mine !== latest.current) return;
        setList(result);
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

  let state: FilesState = { status: 'loading' };
  if (error) state = { status: 'error', error };
  else if (list) state = { status: 'ready', ...list };
  return { state, reload, retry };
}
