import { useCallback, useEffect, useRef, useState } from 'react';
import { listProofs, type StudentProof } from './studentsApi';

export type ProofQueueState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; proofs: StudentProof[] };

/**
 * Os comprovativos à espera. Só conta a resposta do último pedido, para uma resposta antiga nunca
 * se sobrepor a uma nova; `reload` mantém a lista à vista enquanto volta a pedir.
 */
export function useProofQueue() {
  const [proofs, setProofs] = useState<StudentProof[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const latest = useRef(0);

  const reload = useCallback((): Promise<void> => {
    const mine = ++latest.current;
    return listProofs().then(
      (list) => {
        if (mine !== latest.current) return;
        setProofs(list);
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

  let state: ProofQueueState = { status: 'loading' };
  if (error) state = { status: 'error', error };
  else if (proofs) state = { status: 'ready', proofs };
  return { state, reload, retry };
}
