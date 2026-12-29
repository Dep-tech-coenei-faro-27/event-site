import { useSearchParams } from 'react-router-dom';
import { AGENDA_DAYS } from '../../content/agenda';
import { usePageMeta } from '../../utils/usePageMeta';
import PageHero from '../PageHero';
import ConfirmDialog from '../ui/ConfirmDialog';
import ContentList from '../ui/ContentList';
import RowActions from '../ui/RowActions';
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
  const { list, open, show, close, busy, dialogError, run } = editor;
  // `?dia=sexta` no endereço; sem ele (ou com um valor que não existe) aparecem os quatro dias.
  const [params, setParams] = useSearchParams();
  const filter = AGENDA_DAYS.find((day) => day.key === params.get('dia'))?.key ?? null;
  const showDay = (key: Session['day'] | null) => setParams(key ? { dia: key } : {}, { replace: true });

  const save = (draft: SessionDraft) => {
    const editing = open?.mode === 'edit' ? open.session : null;
    void run(async () => {
      await (editing ? updateSession(editing.id, draft) : addSession(draft));
      // Guardada noutro dia: passa para ele, para não desaparecer da vista.
      if (filter && draft.day !== filter) showDay(draft.day);
    }, 'Guardado. Já aparece no site.');
  };

  return (
    <>
      <PageHero title="Agenda">O programa do evento, dia a dia. No site aparece pela hora de início.</PageHero>
      <ContentList
        title="Atividades"
        addLabel="Adicionar atividade"
        onAdd={() => show({ mode: 'add' })}
        editor={editor}
        errorTitle="Não foi possível carregar a agenda."
      >
        {list && (
          <div className="adm-days" role="group" aria-label="Filtrar por dia">
            <button type="button" aria-pressed={!filter} onClick={() => showDay(null)}>
              <small>TODOS</small> <strong>{AGENDA_DAYS.length} dias</strong>
            </button>
            {AGENDA_DAYS.map(({ key, tab, short }) => (
              <button key={key} type="button" aria-pressed={filter === key} onClick={() => showDay(key)}>
                <small>{tab}</small> <strong>{short}</strong>
              </button>
            ))}
          </div>
        )}
        {list &&
          AGENDA_DAYS.filter(({ key }) => !filter || key === filter).map(({ key, label }) => {
            const sessions = list.items.filter((session) => session.day === key);
            const [weekday, date] = label.split(', ');
            return (
              <div key={key} className="adm-cfp-group adm-agenda-day">
                <h3>
                  <strong>{weekday}</strong> <span>{date}</span>{' '}
                  <span className="adm-agenda-count">{sessions.length === 1 ? '1 atividade' : `${sessions.length} atividades`}</span>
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
      </ContentList>

      {list && (open?.mode === 'add' || open?.mode === 'edit') && (
        <SessionDialog
          session={open.mode === 'edit' ? open.session : null}
          day={filter}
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
