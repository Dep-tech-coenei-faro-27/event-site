import { useCallback, useEffect, useState } from 'react';
import { AdminError } from '../adminApi';
import { fetchPerson, type PersonDetail } from './peopleApi';

export type PersonState =
  | { status: 'loading' }
  | { status: 'ready'; person: PersonDetail }
  | { status: 'missing' }
  | { status: 'error'; error: unknown };

/** A ficha de uma pessoa. Trocar de pessoa mostra «a carregar» (nunca a ficha de outra). */
export function usePerson(id: number | null) {
  const [loaded, setLoaded] = useState<{ id: number | null; state: PersonState } | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (id === null) return;
    const controller = new AbortController();
    fetchPerson(id, controller.signal).then(
      (person) => {
        if (!controller.signal.aborted) setLoaded({ id, state: { status: 'ready', person } });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const missing = error instanceof AdminError && error.status === 404;
        setLoaded((previous) =>
          // Ao atualizar uma ficha que já estava à vista, uma falha não a apaga.
          !missing && previous?.id === id && previous.state.status === 'ready'
            ? previous
            : { id, state: missing ? { status: 'missing' } : { status: 'error', error } },
        );
      },
    );
    return () => controller.abort();
  }, [id, version]);

  const state: PersonState = id === null ? { status: 'missing' } : loaded?.id === id ? loaded.state : { status: 'loading' };
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const retry = useCallback(() => {
    setLoaded(null);
    setVersion((v) => v + 1);
  }, []);
  return { state, reload, retry };
}
