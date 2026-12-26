// Os caminhos do painel num só sítio (nenhum ecrã escreve um caminho à mão).
export const ADMIN_HOME = '/admin';
export const ADMIN_ENTRY = '/admin/entrar';
export const ADMIN_NO_ACCESS = '/admin/sem-permissao';
export const personPath = (id: number) => `/admin/pessoas/${id}`;

/** Para onde vai quem tem de voltar a entrar: com `motivo=sessao` o ecrã explica porquê. */
export const entryPath = (expired: boolean) => (expired ? `${ADMIN_ENTRY}?motivo=sessao` : ADMIN_ENTRY);

/**
 * Onde voltar depois de entrar: a página que a pessoa pedia, guardada no estado do router
 * (`state.from`), nunca num parâmetro do endereço. Só dentro do painel (`/admin` ou `/admin/…`,
 * nunca `//outro-site`) e nunca as páginas de entrada: senão volta-se ao início do painel.
 */
export function safeAdminTarget(state: unknown): string {
  const from = (state as { from?: { pathname?: unknown; search?: unknown; hash?: unknown } } | null)?.from;
  const pathname = typeof from?.pathname === 'string' ? from.pathname : '';
  const inPanel = pathname === ADMIN_HOME || pathname.startsWith(`${ADMIN_HOME}/`);
  if (!inPanel || pathname.includes('//') || pathname.includes('\\')) return ADMIN_HOME;
  if (pathname === ADMIN_ENTRY || pathname === ADMIN_NO_ACCESS) return ADMIN_HOME;
  const search = typeof from?.search === 'string' ? from.search : '';
  const hash = typeof from?.hash === 'string' ? from.hash : '';
  return `${pathname}${search}${hash}`;
}
