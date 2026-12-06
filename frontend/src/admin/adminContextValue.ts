import { createContext } from 'react';
import type { AdminProfile } from './adminProfile';
import type { Permission } from './permissions';

export type AdminState =
  | { status: 'loading' }
  | { status: 'ready'; profile: AdminProfile }
  /** Sem sessão do painel (ou terminou): vai à entrada. `expired` leva a mensagem de sessão gasta. */
  | { status: 'login_required'; expired: boolean }
  /** A conta existe mas não tem nenhum departamento (ou perdeu-o): «Sem permissão». */
  | { status: 'denied' }
  /** Não se sabe (rede, servidor, resposta estranha): mostra o erro com «Tentar novamente». */
  | { status: 'error'; error: unknown };

export interface AdminContextValue {
  state: AdminState;
  /** O perfil, só quando `state.status === 'ready'`. */
  profile: AdminProfile | null;
  /** A pessoa tem esta permissão? Só decide o que se mostra; o servidor decide sempre. */
  can: (permission: Permission) => boolean;
  /** Volta a ler `/admin/me` (a cada mudança de página e depois de certos 403). */
  refresh: () => Promise<void>;
}

export const AdminContext = createContext<AdminContextValue | null>(null);
