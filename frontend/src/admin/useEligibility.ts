import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../utils/useAuth';
import { AdminError, adminApi } from './adminApi';

/** `GET /admin/session`: a conta tem algum departamento (então a palavra-passe faz sentido)? */
async function fetchEligible(signal: AbortSignal): Promise<boolean> {
  const status = await adminApi.get<{ eligible?: unknown }>('/session', { signal, quiet: true });
  if (typeof status?.eligible !== 'boolean') throw new Error('invalid session status');
  return status.eligible;
}

/**
 * Pergunta ao servidor se a conta com sessão no site tem algum departamento. É a conta a ver o
 * seu próprio estado, antes de escrever a palavra-passe; quem decide é sempre o servidor.
 * `eligible` é `null` enquanto não se sabe; `error` guarda uma falha para mostrar «Tentar novamente».
 */
export function useEligibility() {
  const { loading, user, refresh } = useAuth();
  const [eligible, setEligible] = useState<boolean | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);

  const userId = user?.id;
  useEffect(() => {
    if (loading || userId === undefined) return;
    const controller = new AbortController();
    fetchEligible(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setEligible(value);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        // Sem sessão no site: confirma-se (o ecrã passa a mandar para o início de sessão do site).
        // Se a sessão afinal existe, o erro fica à vista com «Tentar novamente» em vez de um ecrã preso.
        if (failure instanceof AdminError && failure.status === 401) void refresh();
        setError(failure);
      });
    return () => controller.abort();
  }, [loading, userId, refresh, attempt]);

  const retry = useCallback(() => {
    setError(null);
    setEligible(null);
    setAttempt((n) => n + 1);
  }, []);

  return { eligible, error, retry };
}
