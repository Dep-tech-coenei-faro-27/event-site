import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminError } from '../adminApi';
import { adminLoadErrorMessage } from '../loadError';
import ConfirmDialog from '../ui/ConfirmDialog';
import LoadStatus from '../ui/LoadStatus';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, H2, PANEL } from '../ui/styles';
import { COMMITTEE_GROUPS, addMember, listMembers, removeMember, updateMember, type Member, type MemberDraft } from './committeeApi';
import MemberDialog from './MemberDialog';

type State = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; members: Member[] };
type Open = { mode: 'add' } | { mode: 'edit' | 'remove'; member: Member };

const message = (error: unknown) =>
  error instanceof AdminError ? error.message : 'Não foi possível guardar. Verifica a ligação e tenta novamente.';

/** A comissão que a página pública do Call for Papers mostra: adicionar, alterar e remover pessoas. */
export default function CommitteePanel() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const latest = useRef(0);
  const addButton = useRef<HTMLButtonElement>(null);
  // Depois de remover, o botão que abriu o diálogo desaparece: o foco passa para «Adicionar».
  const focusAdd = useRef(false);

  const load = useCallback(() => {
    const mine = ++latest.current;
    return listMembers().then(
      (members) => {
        if (mine === latest.current) setState({ status: 'ready', members });
      },
      (error: unknown) => {
        if (mine === latest.current) setState({ status: 'error', error });
      },
    );
  }, []);

  useEffect(() => {
    void load();
    return () => {
      latest.current += 1;
    };
  }, [load]);

  useEffect(() => {
    if (open || !focusAdd.current) return;
    focusAdd.current = false;
    addButton.current?.focus();
  }, [open]);

  const show = (next: Open) => {
    setDialogError(null);
    setSuccess(null);
    setOpen(next);
  };

  const close = () => {
    setOpen(null);
    setDialogError(null);
  };

  /** Faz o pedido e volta a ler a lista (a ordem é do servidor). `true` se correu bem. */
  const run = async (request: () => Promise<unknown>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setDialogError(null);
    try {
      await request();
      await load();
      return true;
    } catch (error) {
      setDialogError(message(error));
      // Outra pessoa pode ter mudado a lista: mostra-se a de agora.
      if (error instanceof AdminError && (error.status === 404 || error.status === 409)) await load();
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async (draft: MemberDraft, again: boolean) => {
    const editing = open?.mode === 'edit' ? open.member : null;
    const saved = await run(() => (editing ? updateMember(editing.id, draft) : addMember(draft)));
    if (saved && !again) {
      close();
      setSuccess('Guardado. Aparece no site em poucos segundos.');
    }
    return saved;
  };

  const remove = async (member: Member) => {
    focusAdd.current = true;
    if (await run(() => removeMember(member.id))) {
      close();
      setSuccess('Pessoa removida da comissão.');
    }
  };

  const members = state.status === 'ready' ? state.members : null;

  return (
    <section aria-labelledby="cfp-committee" className={PANEL}>
      <div className="adm-cfp-head">
        <h2 id="cfp-committee" className={H2}>
          Comissão
        </h2>
        {members && (
          <button type="button" ref={addButton} className={BTN_PRIMARY} onClick={() => show({ mode: 'add' })}>
            Adicionar pessoa
          </button>
        )}
      </div>
      <p className="adm-cfp-hint">
        Os nomes ficam públicos: adiciona só quem aceitou. Em cada grupo aparecem primeiro as pessoas com função e depois as
        outras, por ordem alfabética.
      </p>

      <div className="contents">
        <StatusMessage kind="success" message={success} />
      </div>

      {state.status === 'loading' && <LoadStatus state="loading" />}
      {state.status === 'error' && (
        <LoadStatus
          state="error"
          title="Não foi possível carregar a comissão."
          message={adminLoadErrorMessage(state.error)}
          onRetry={() => {
            setState({ status: 'loading' });
            void load();
          }}
        />
      )}

      {members?.length === 0 && (
        <p className="note">
          Ainda não há ninguém: a página diz que os membros serão anunciados. O Microsoft CMT pede que o site mostre a
          comissão antes de aprovar o pedido.
        </p>
      )}

      {COMMITTEE_GROUPS.map((group) => {
        const people = members?.filter((member) => member.section === group.key) ?? [];
        if (people.length === 0) return null;
        return (
          <div key={group.key} className="adm-cfp-group">
            <h3>
              {group.label} <span>({people.length})</span>
            </h3>
            <ul className="adm-cfp-people">
              {people.map((member) => (
                <li key={member.id}>
                  <div className="adm-cfp-what">
                    <strong>{member.name}</strong>
                    <span>{member.role ? `${member.role} · ${member.affiliation}` : member.affiliation}</span>
                  </div>
                  <div className="adm-cfp-actions">
                    <button
                      type="button"
                      className="adm-link adm-link-button"
                      aria-label={`Remover: ${member.name}`}
                      onClick={() => show({ mode: 'remove', member })}
                    >
                      Remover
                    </button>
                    <button
                      type="button"
                      className={BTN_SECONDARY}
                      aria-label={`Alterar: ${member.name}`}
                      onClick={() => show({ mode: 'edit', member })}
                    >
                      Alterar
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}

      {(open?.mode === 'add' || open?.mode === 'edit') && (
        <MemberDialog
          member={open.mode === 'edit' ? open.member : null}
          busy={busy}
          error={dialogError}
          onSave={save}
          onEdit={() => setDialogError(null)}
          onCancel={close}
        />
      )}

      {open?.mode === 'remove' && (
        <ConfirmDialog
          title="Remover da comissão"
          confirmLabel="Remover"
          danger
          busy={busy}
          error={dialogError}
          onCancel={() => {
            focusAdd.current = false;
            close();
          }}
          onConfirm={() => void remove(open.member)}
          description={
            <p className="m-0">
              {open.member.name} ({open.member.affiliation}) deixa de aparecer na página.
            </p>
          }
        />
      )}
    </section>
  );
}
