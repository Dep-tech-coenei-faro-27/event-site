import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchPayments, type PaymentRow, type PaymentsFilters, type PaymentsPage } from './paymentsApi';

/** Quanto tempo vale uma primeira página guardada: voltar a um texto já pesquisado não pede outra vez. */
export const CACHE_MS = 30_000;

const fromKey = (key: string): PaymentsFilters => {
  const [tier, status, query] = JSON.parse(key) as (string | null)[];
  return { tier: tier ?? undefined, status: status ?? undefined, query: query ?? undefined };
};

export interface Loaded {
  /** Os filtros a que esta lista responde: uma lista de outros filtros nunca se mostra. */
  key: string;
  /** Só os filtros dos botões e do menu (sem o texto): a lista anterior só se mantém à vista se for a mesma. */
  menus: string;
  items: PaymentRow[];
  next: number | null;
  error: unknown;
}

/**
 * A lista de pagamentos: a primeira página, «carregar mais» (pela `before_id` da página anterior) e «atualizar».
 * Só conta a resposta do último pedido. Trocar de filtro mostra «a carregar» (nunca pagamentos de outro filtro).
 * Mudar só o texto da pesquisa mantém a lista anterior à vista, à parte, em `previous`.
 */
export function usePayments(filters: PaymentsFilters, restored: Loaded | null = null) {
  const key = JSON.stringify([filters.tier ?? null, filters.status ?? null, filters.query ?? null]);
  const menus = JSON.stringify([filters.tier ?? null, filters.status ?? null]);
  // Ao voltar à lista (da página de um pagamento), parte-se da lista que lá estava, sem a pedir outra vez.
  const [loaded, setLoaded] = useState<Loaded | null>(restored);
  const restoredKey = useRef<string | null>(restored?.key ?? null);
  const [version, setVersion] = useState(0);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  const generation = useRef(0);
  // As primeiras páginas já vistas, só em memória e só enquanto o ecrã está aberto. «Atualizar» esvazia-as.
  const cache = useRef(new Map<string, { at: number; page: PaymentsPage }>());
  const cacheVersion = useRef(0);

  useEffect(() => {
    if (restoredKey.current !== null && restoredKey.current !== key) restoredKey.current = null;
    if (restoredKey.current === key && version === 0) return;
    const mine = ++generation.current;
    const controller = new AbortController();
    if (cacheVersion.current !== version) {
      cache.current.clear();
      cacheVersion.current = version;
    }
    const saved = cache.current.get(key);
    const fresh = saved && Date.now() - saved.at < CACHE_MS ? saved.page : null;
    const request = fresh
      ? Promise.resolve(fresh)
      : fetchPayments({ filters: fromKey(key), signal: controller.signal }).then((page) => {
          cache.current.set(key, { at: Date.now(), page });
          return page;
        });
    request.then(
      (page) => {
        if (mine !== generation.current) return;
        setLoaded({ key, menus, items: page.items, next: page.nextBeforeId, error: null });
        setMoreError(null);
        setMoreBusy(false);
      },
      (failure: unknown) => {
        if (mine !== generation.current || controller.signal.aborted) return;
        // Ao atualizar, o que já estava à vista fica; no primeiro pedido não há nada para manter.
        setLoaded((previous) =>
          previous && previous.key === key ? { ...previous, error: failure } : { key, menus, items: [], next: null, error: failure },
        );
        setMoreError(null);
        setMoreBusy(false);
      },
    );
    return () => {
      controller.abort();
      generation.current += 1;
    };
  }, [key, menus, version]);

  const current = loaded && loaded.key === key ? loaded : null;
  // A lista da pesquisa anterior, enquanto a nova não chega (com os mesmos botões): o ecrã mostra-a esbatida
  // e marcada como «a atualizar». Ao trocar de estado ou de modalidade nunca se vê a lista de outro filtro.
  const previous = loaded && loaded.key !== key && loaded.menus === menus ? loaded : null;

  const loadMore = useCallback(() => {
    if (!current || current.next === null || moreBusy) return;
    const mine = generation.current;
    setMoreBusy(true);
    setMoreError(null);
    fetchPayments({ filters: fromKey(key), beforeId: current.next }).then(
      (page) => {
        if (mine !== generation.current) return; // mudou o filtro, ou atualizou-se, entretanto
        setLoaded((before) => {
          if (!before || before.key !== key) return before;
          const have = new Set(before.items.map((item) => item.reference));
          return { ...before, items: [...before.items, ...page.items.filter((item) => !have.has(item.reference))], next: page.nextBeforeId };
        });
        setMoreBusy(false);
      },
      (failure: unknown) => {
        if (mine !== generation.current) return;
        setMoreError(failure);
        setMoreBusy(false);
      },
    );
  }, [current, key, moreBusy]);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  return { current, previous, loading: current === null, moreBusy, moreError, loadMore, refresh };
}
