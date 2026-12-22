import { useEffect, useState } from 'react';
import { parseCfpDates, parseCommittee, type CfpDates, type CommitteeMember } from '../content/cfp';
import { http } from './http';

/** O que chegou da API: a carregar, falhou (ou veio estragado), ou pronto. */
export type CfpData<T> = { status: 'loading' | 'failed'; data: null } | { status: 'ready'; data: T };

function useCfpData<T>(path: string, parse: (body: unknown) => T | null): CfpData<T> {
  const [state, setState] = useState<CfpData<T>>({ status: 'loading', data: null });

  useEffect(() => {
    const controller = new AbortController();
    const settle = (data: T | null) => {
      if (controller.signal.aborted) return;
      setState(data === null ? { status: 'failed', data: null } : { status: 'ready', data });
    };
    http(path, { signal: controller.signal })
      .then((body) => settle(parse(body)))
      .catch(() => settle(null));
    return () => controller.abort();
  }, [path, parse]);

  return state;
}

/**
 * As datas que a equipa definiu no painel. Sem resposta não há datas: mostrar umas por omissão
 * arriscava anunciar um prazo que já foi mudado.
 */
export const useCfpDates = (): CfpData<CfpDates> => useCfpData('/cfp/dates', parseCfpDates);

export const useCfpCommittee = (): CfpData<CommitteeMember[]> => useCfpData('/cfp/committee', parseCommittee);
