import { listAccess, type AccessRow } from '../accessApi';
import { useServerData } from '../useServerData';

export type AccessListState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; rows: AccessRow[] };

const readActive = () => listAccess(false);

/** Quem tem acesso agora (só os ativos). */
export function useAccessList() {
  const { data: rows, error, reload, retry } = useServerData(readActive);

  let state: AccessListState = { status: 'loading' };
  if (error) state = { status: 'error', error };
  else if (rows) state = { status: 'ready', rows };
  return { state, reload, retry };
}
