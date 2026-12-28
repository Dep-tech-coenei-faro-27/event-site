import { useEffect, useRef, useState } from 'react';
import LoadStatus from '../ui/LoadStatus';
import { usePageMeta } from '../../utils/usePageMeta';
import { AdminError } from '../adminApi';
import { revokeAccess, type AccessRow } from '../accessApi';
import { departmentLabel } from '../departments';
import { adminLoadErrorMessage } from '../loadError';
import ConfirmDialog from '../ui/ConfirmDialog';
import StatusMessage from '../ui/StatusMessage';
import ViewToggle from '../ui/ViewToggle';
import { H2 } from '../ui/styles';
import PageHero from '../PageHero';
import { useAdmin } from '../useAdmin';
import AccessTable from './AccessTable';
import GrantSection from './GrantSection';
import PermissionsPanel from './PermissionsPanel';
import { useAccessList } from './useAccessList';

// Erros em que o que se vê no ecrã já não é verdade: fecha-se o diálogo e recarrega-se a lista.
const STALE = new Set(['access_not_found', 'already_revoked']);
const MAX_REASON = 200;
const VIEWS = [
  { key: 'people', label: 'Pessoas' },
  { key: 'permissions', label: 'Permissões' },
] as const;
type View = (typeof VIEWS)[number]['key'];

/** Acessos: quem tem que departamento, e o que cada um pode fazer. Só quem tem `access.manage` chega aqui. */
export default function AccessPage() {
  usePageMeta('Acessos · Painel ENEI 2027', 'Quem tem acesso ao painel de administração e a que departamento.');
  const { profile } = useAdmin();
  const { state, reload, retry } = useAccessList();
  const [success, setSuccess] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<AccessRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const listTitle = useRef<HTMLHeadingElement>(null);
  const [view, setView] = useState<View>('people');
  // As permissões só se pedem quando se abrem; depois ficam montadas, para trocar de vista não
  // apagar o que se marcou e ainda não se gravou.
  const [permissionsOpened, setPermissionsOpened] = useState(false);

  // Quando a linha onde se carregou desaparece, o foco não pode cair no vazio. Só se sabe depois de
  // a lista nova estar desenhada, por isso a verificação corre aqui e não logo a seguir ao pedido.
  const checkFocus = useRef(false);
  const rows = state.status === 'ready' ? state.rows : null;
  useEffect(() => {
    if (!checkFocus.current || rows === null) return;
    checkFocus.current = false;
    if (document.activeElement === document.body || document.activeElement === null) listTitle.current?.focus();
  }, [rows]);

  if (!profile) return null;

  // O que a pessoa continua a ter depois de tirar este (pode haver acessos que a lista não mostra).
  const remaining =
    revoking && state.status === 'ready'
      ? state.rows
          .filter((r) => r.user.id === revoking.user.id && r.id !== revoking.id && !r.revokedAt)
          .map((r) => r.department)
      : [];

  const say = (message: string) => {
    setProblem(null);
    setSuccess(message);
  };
  const complain = (message: string) => {
    setSuccess(null);
    setProblem(message);
  };

  const show = (next: View) => {
    setView(next);
    setSuccess(null);
    setProblem(null);
    if (next === 'permissions') setPermissionsOpened(true);
  };

  const reloadAndFocus = async () => {
    checkFocus.current = true;
    await reload();
  };

  const confirmRevoke = async (reason: string) => {
    if (!revoking || busy) return;
    const row = revoking;
    setBusy(true);
    setRevokeError(null);
    try {
      await revokeAccess(row.id, reason);
      setRevoking(null);
      say(`Tiraste o departamento ${departmentLabel(row.department)} a ${row.user.name}.`);
      await reloadAndFocus();
    } catch (error) {
      if (error instanceof AdminError && error.code && STALE.has(error.code)) {
        setRevoking(null);
        complain(error.message);
        await reloadAndFocus();
      } else {
        setRevokeError(error instanceof AdminError ? error.message : 'Não foi possível tirar o acesso. Tenta novamente.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHero title="Acessos">
        Dá e tira acessos ao painel, por departamento. Só o Presidente e o Tech o podem fazer. Cada alteração fica no registo de ações.
      </PageHero>

      <div className="contents">
        <StatusMessage kind="success" message={success} />
        <StatusMessage kind="error" message={problem} />
      </div>

      <ViewToggle views={VIEWS} value={view} onChange={show} />

      {permissionsOpened && (
        <div className={view === 'permissions' ? 'contents' : undefined} hidden={view !== 'permissions'}>
          <PermissionsPanel onSuccess={say} onProblem={complain} />
        </div>
      )}

      <div className={view === 'people' ? 'contents' : undefined} hidden={view !== 'people'}>
        <section aria-labelledby="access-title" className="card">
          <h2 id="access-title" ref={listTitle} tabIndex={-1} className={H2}>
            Quem tem acesso
          </h2>

          {state.status === 'loading' && <LoadStatus state="loading" />}
          {state.status === 'error' && (
            <LoadStatus
              state="error"
              title="Não foi possível carregar os acessos."
              message={adminLoadErrorMessage(state.error)}
              onRetry={() => void retry()}
            />
          )}
          {state.status === 'ready' && (
            <AccessTable
              rows={state.rows}
              ownId={profile.id}
              onRevoke={(row) => {
                setRevokeError(null);
                setRevoking(row);
              }}
            />
          )}
        </section>

        <GrantSection ownId={profile.id} listVersion={state.status === 'ready' ? state.rows : null} onChanged={reloadAndFocus} onSuccess={say} onProblem={complain} />
      </div>

      {revoking && (
        <ConfirmDialog
          title={`Tirar o acesso ${departmentLabel(revoking.department)}`}
          confirmLabel="Tirar acesso"
          danger
          busy={busy}
          error={revokeError}
          reason={{
            label: 'Motivo',
            hint: 'Fica no registo de ações. Não escrevas emails, telefones nem NIF.',
            maxLength: MAX_REASON,
          }}
          onConfirm={(reason) => void confirmRevoke(reason)}
          onCancel={() => setRevoking(null)}
          description={
            <>
              <p className="m-0 mb-2">
                Vais tirar o departamento <strong className="text-branco">{departmentLabel(revoking.department)}</strong> a{' '}
                <strong className="text-branco" style={{ overflowWrap: 'anywhere' }}>{revoking.user.name}</strong> (
                <span className="break-all">{revoking.user.email}</span>).
              </p>
              {remaining.length > 0 && (
                <p className="m-0 mb-2">Continua a ter: {remaining.map(departmentLabel).join(', ')}.</p>
              )}
              <p className="m-0">A pessoa e quem tem acesso total recebem um email de aviso (sem o motivo).</p>
            </>
          }
        />
      )}
    </>
  );
}
