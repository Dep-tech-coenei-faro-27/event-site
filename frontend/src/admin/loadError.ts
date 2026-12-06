import { loadErrorMessage } from '../utils/loadError';
import { retryAfterMessage } from '../utils/RetryAfter';
import { AdminError } from './adminApi';

const SPEAKING_CODES: ReadonlySet<string> = new Set([
  'query_invalid',
  'query_field_unknown',
  'search_too_slow',
  'query_empty',
  'query_too_long',
]);

/** O que dizer quando uma leitura do painel falha (rede, servidor, limite de pedidos). */
export function adminLoadErrorMessage(error: unknown): string {
  if (error instanceof AdminError) {
    // A pesquisa do registo recusa o que não se pode procurar: a frase diz o que escrever.
    if (SPEAKING_CODES.has(error.code ?? '')) return error.message;
    if (error.status === 429) return retryAfterMessage(error.retryAfter, 'Demasiados pedidos.');
    return 'O servidor não conseguiu responder. Tenta novamente daqui a pouco.';
  }
  return loadErrorMessage(error);
}
