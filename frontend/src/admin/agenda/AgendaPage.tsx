import { AGENDA_DAYS } from '../../content/agenda';
import { usePageMeta } from '../../utils/usePageMeta';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import ConfirmDialog from '../ui/ConfirmDialog';
import LoadStatus from '../ui/LoadStatus';
import RowActions from '../ui/RowActions';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, H2, PANEL } from '../ui/styles';
import { useContentEditor } from '../useContentEditor';
import { addSession, listAgenda, removeSession, updateSession, type AgendaList, type Session, type SessionDraft } from './agendaApi';
import SessionDialog from './SessionDialog';

type Open = { mode: 'add' } | { mode: 'edit' | 'remove'; session: Session };

const times = ({ start, end }: Session) => (end ? `${start} – ${end}` : start);

const detail = (session: Session) =>
  [session.kind, session.location, session.speaker, session.paid ? 'Paga' : null, session.hidden ? 'Escondida' : null]
    .filter(Boolean)
    .join(' · ');

const dayLabel = (key: Session['day']) => AGENDA_DAYS.find((day) => day.key === key)?.label ?? key;

/** O programa do evento, dia a dia e pela hora. Para quem tem `content.agenda`. */
export default function AgendaPage() {
  usePageMeta('Agenda · Painel ENEI 2027', 'O programa do evento.');
  const editor = useContentEditor<AgendaList, Open>(listAgenda);
  const { state, list, open, show, close, busy, dialogError, run } = editor;

  const save = (draft: SessionDraft) => {
    const editing = open?.mode === 'edit' ? open.session : null;
    void run(() => (editing ? updateSession(editing.id, draft) : addSession(draft)), 'Guardado. Já aparece no site.');
  };

  return (
    <>
      <PageHero title="Agenda">O programa do evento, dia a dia. No site aparece pela hora de início.</PageHero>
      <div className="adm">
        <section aria-labelledby="agenda-list" className={PANEL}>
          <div className="adm-cfp-head">
            <h2 id="agenda-list" className={H2}>
              Atividades
            </h2>
            {list && (
              <button type="button" className={BTN_PRIMARY} onClick={() => show({ mode: 'add' })}>
                Adicionar atividade
              </button>
            )}
          </div>

          <div className="contents">
            <StatusMessage kind="success" message={editor.success} />
            <StatusMessage kind="error" message={editor.pageError} />
          </div>

          {state.status === 'loading' && <LoadStatus state="loading" />}
          {state.status === 'error' && (
            <LoadStatus
              state="error"
              title="Não foi possível carregar a agenda."
              message={adminLoadErrorMessage(state.error)}
              onRetry={editor.retry}
            />
          )}

          {list &&
            AGENDA_DAYS.map(({ key, label }) => {
              const sessions = list.items.filter((session) => session.day === key);
              return (
                <div key={key} className="adm-cfp-group">
                  <h3>
                    {label} <span>({sessions.length})</span>
                  </h3>
                  {sessions.length === 0 && <p className="note">Sem atividades neste dia.</p>}
                  <ul className="adm-cfp-people" aria-label={label}>
                    {sessions.map((session) => (
                      <li key={session.id} className="adm-agenda-row">
                        <span className="adm-cfp-when">{times(session)}</span>
                        <div className="adm-cfp-what">
                          <strong>{session.title}</strong>
                          <span>{detail(session)}</span>
                        </div>
                        <RowActions
                          name={`${session.title}, ${label.split(',')[0]} ${session.start}`}
                          onRemove={() => show({ mode: 'remove', session })}
                          onEdit={() => show({ mode: 'edit', session })}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
        </section>
      </div>

      {list && (open?.mode === 'add' || open?.mode === 'edit') && (
        <SessionDialog
          session={open.mode === 'edit' ? open.session : null}
          limits={list}
          busy={busy}
          error={dialogError}
          onSave={save}
          onEdit={editor.clearDialogError}
          onCancel={close}
        />
      )}

      {open?.mode === 'remove' && (
        <ConfirmDialog
          title="Remover atividade"
          confirmLabel="Remover"
          danger
          busy={busy}
          error={dialogError}
          onCancel={close}
          onConfirm={() => void run(() => removeSession(open.session.id), 'Atividade removida.')}
          description={
            <p className="m-0">
              {open.session.title} ({dayLabel(open.session.day)}, {open.session.start}) deixa de aparecer no site.
            </p>
          }
        />
      )}
    </>
  );
}
