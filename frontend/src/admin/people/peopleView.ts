import type { PersonRow } from './peopleApi';

/**
 * O que a lista de Pessoas tinha no ecrã (filtros, o que estava escrito, as páginas carregadas e onde
 * estava a página), para o «Voltar às pessoas» da ficha a deixar tal e qual. Vive só em memória, só
 * para a mesma conta, desaparece ao recarregar o separador, ao sair do painel e passados 10 minutos.
 */
export interface PeopleView {
  accountId: number;
  at: number;
  tier: string;
  status: string;
  student: string;
  typed: string;
  scrollY: number;
  /** A lista (chave dos filtros, pessoas e cursor da página seguinte), se já tinha chegado. */
  list: { key: string; items: PersonRow[]; next: number | null } | null;
}

export const VIEW_MAX_AGE_MS = 10 * 60_000;

let view: PeopleView | null = null;

/** Guarda o que está no ecrã; a posição da página só muda em `rememberScroll`. */
export const saveView = (next: Omit<PeopleView, 'at' | 'scrollY'>) => {
  view = { ...next, at: Date.now(), scrollY: view?.accountId === next.accountId ? view.scrollY : 0 };
};

/** A lista guardada desta conta, se ainda for recente. */
export const savedView = (accountId: number): PeopleView | null =>
  view && view.accountId === accountId && Date.now() - view.at < VIEW_MAX_AGE_MS ? view : null;

export const rememberScroll = (accountId: number) => {
  if (view && view.accountId === accountId) view.scrollY = window.scrollY;
};

/** Depois de corrigir um nome na ficha, a lista guardada já mostra o nome novo. */
export const renameInView = (personId: number, name: string) => {
  if (!view?.list) return;
  view.list = { ...view.list, items: view.list.items.map((p) => (p.id === personId ? { ...p, name } : p)) };
};

export const clearView = () => {
  view = null;
};
