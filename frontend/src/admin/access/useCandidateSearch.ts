import { useCallback, useEffect, useState } from 'react';
import { AdminError } from '../adminApi';
import { searchCandidates, type Candidate } from '../accessApi';
import type { Department } from '../departments';

/** O máximo de pessoas por pesquisa no servidor (`MAX_SEARCH_RESULTS`; um teste do backend vigia a igualdade). */
export const CANDIDATE_RESULT_CAP = 10;

interface Entry {
  items: Candidate[];
  /** Menos que o máximo: o servidor devolveu TODAS as que acertam, por isso dá para refinar sem lhe perguntar. */
  complete: boolean;
  /** A lista de acessos a que estes departamentos respondem: se mudar, a resposta já não vale. */
  basis: unknown;
}

/** O texto usa um campo (`nome=ana`, `email:ana`): só o servidor sabe responder. */
const hasField = (text: string) => /[=:]/.test(text);

/**
 * A resposta para `key` sem perguntar ao servidor, ou `null` se for preciso perguntar:
 * 1. a mesma pesquisa já feita;
 * 2. uma pesquisa mais curta cuja resposta veio completa e está contida no texto novo: quem acerta
 *    em «mari» acerta em «mar», por isso basta filtrar essa lista (nome ou email contém o texto,
 *    sem maiúsculas: é a regra do servidor). Mantém a ordem do servidor.
 */
function answerFromCache(cache: Map<string, Entry>, key: string, basis: unknown): Candidate[] | null {
  const exact = cache.get(key);
  if (exact && exact.basis === basis) return exact.items;
  // Com `nome=` ou `email=` o servidor lê campos e várias condições: nada se refina aqui.
  if (hasField(key)) return null;
  let best: [string, Entry] | null = null;
  for (const entry of cache) {
    const [shorter, value] = entry;
    if (value.basis !== basis || !value.complete || hasField(shorter) || !key.includes(shorter)) continue;
    if (!best || shorter.length > best[0].length) best = entry;
  }
  if (!best) return null;
  return best[1].items.filter((c) => c.name.toLowerCase().includes(key) || c.email.toLowerCase().includes(key));
}

export interface CandidateSearch {
  /** O texto a que respondem `items` e `error`. */
  shownFor: string | null;
  items: Candidate[];
  error: string | null;
  /** O resultado visível é de uma pesquisa anterior: o novo ainda vem a caminho. */
  searching: boolean;
  /** Depois de dar um acesso: atualiza os departamentos mostrados e guardados. */
  addDepartment: (userId: number, department: Department) => void;
}

/**
 * Procurar pessoas à medida que se escreve com o mínimo de pedidos: guarda as respostas em memória
 * (só enquanto o ecrã está aberto; nunca em disco) e refina no próprio browser as que vieram
 * completas. `basis` identifica os dados de que dependem os departamentos mostrados (a lista de
 * acessos): quando muda, o guardado deixa de valer e a pesquisa atual volta a ser pedida.
 */
export function useCandidateSearch(query: string, basis: unknown): CandidateSearch {
  const [cache] = useState(() => new Map<string, Entry>());
  const [last, setLast] = useState<{ q: string; items: Candidate[]; error: string | null } | null>(null);

  const key = query.toLowerCase();
  const cached = query === '' ? null : answerFromCache(cache, key, basis);
  const mustAsk = query !== '' && cached === null;

  useEffect(() => {
    if (!mustAsk) return;
    const controller = new AbortController();
    searchCandidates(query, controller.signal).then(
      (items) => {
        if (controller.signal.aborted) return;
        cache.set(query.toLowerCase(), { items, complete: items.length < CANDIDATE_RESULT_CAP, basis });
        setLast({ q: query, items, error: null });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const message = error instanceof AdminError ? error.message : 'Não foi possível procurar. Tenta novamente.';
        setLast({ q: query, items: [], error: message });
      },
    );
    return () => controller.abort();
  }, [mustAsk, query, basis, cache]);

  const addDepartment = useCallback(
    (userId: number, department: Department) => {
      const patch = (items: Candidate[]) =>
        items.map((c) => (c.id === userId ? { ...c, departments: [...c.departments, department] } : c));
      for (const entry of cache.values()) entry.items = patch(entry.items);
      setLast((current) => current && { ...current, items: patch(current.items) });
    },
    [cache],
  );

  if (query === '') return { shownFor: null, items: [], error: null, searching: false, addDepartment };
  if (cached) return { shownFor: query, items: cached, error: null, searching: false, addDepartment };
  // Falta perguntar: enquanto isso vê-se o último resultado (esbatido), ou o erro desta pesquisa.
  const failed = last?.q === query && last.error !== null;
  return {
    shownFor: last?.q ?? null,
    items: last?.items ?? [],
    error: failed ? last.error : null,
    searching: !failed,
    addDepartment,
  };
}
