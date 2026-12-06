import { loadErrorMessage } from '../utils/loadError';
import { retryAfterMessage } from '../utils/RetryAfter';
import { AdminError } from './adminApi';

/** O que dizer quando uma leitura do painel falha (rede, servidor, limite de pedidos). */
export function adminLoadErrorMessage(error: unknown): string {
  if (error instanceof AdminError) {
    // A pesquisa do registo recusa o que não se pode procurar: a frase diz o que escrever.
    if (error.code === 'query_invalid' || error.code === 'query_field_unknown' || error.code === 'search_too_slow') return error.message;
    if (error.status === 429) return retryAfterMessage(error.retryAfter, 'Demasiados pedidos.');
    return 'O servidor não conseguiu responder. Tenta novamente daqui a pouco.';
  }
  return loadErrorMessage(error);
}
