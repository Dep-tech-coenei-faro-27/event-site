import type { PaymentRow } from './paymentsApi';

/**
 * O que a lista de Pagamentos tinha no ecrã (filtros, o que estava escrito, as páginas carregadas e onde
 * estava a página), para o «Voltar aos pagamentos» da página de um pagamento a deixar tal e qual. Vive só em
 * memória, só para a mesma conta, desaparece ao recarregar o separador, ao sair do painel e passados 10 minutos.
 */
export interface PaymentsView {
  accountId: number;
  at: number;
  status: string;
  tier: string;
  typed: string;
  scrollY: number;
  /** A lista (chave dos filtros, pagamentos e cursor da página seguinte), se já tinha chegado. */
  list: { key: string; items: PaymentRow[]; next: number | null } | null;
}

export const VIEW_MAX_AGE_MS = 10 * 60_000;

let view: PaymentsView | null = null;

/** Guarda o que está no ecrã; a posição da página só muda em `rememberScroll`. */
export const saveView = (next: Omit<PaymentsView, 'at' | 'scrollY'>) => {
  view = { ...next, at: Date.now(), scrollY: view?.accountId === next.accountId ? view.scrollY : 0 };
};

/** A lista guardada desta conta, se ainda for recente. */
export const savedView = (accountId: number): PaymentsView | null =>
  view && view.accountId === accountId && Date.now() - view.at < VIEW_MAX_AGE_MS ? view : null;

export const rememberScroll = (accountId: number) => {
  if (view && view.accountId === accountId) view.scrollY = window.scrollY;
};

export const clearView = () => {
  view = null;
};
