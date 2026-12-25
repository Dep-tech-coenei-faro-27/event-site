import mascot from '../../assets/mascot.webp';
import { teamDepartmentLabel, type TeamDepartmentId } from '../../data/teamDepartments';
import { usePageMeta } from '../../utils/usePageMeta';
import { adminLoadErrorMessage } from '../loadError';
import { moved } from '../moved';
import PageHero from '../PageHero';
import ConfirmDialog from '../ui/ConfirmDialog';
import LoadStatus from '../ui/LoadStatus';
import OrderButtons from '../ui/OrderButtons';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, H2, PANEL } from '../ui/styles';
import { useContentEditor } from '../useContentEditor';
import MemberDialog from './MemberDialog';
import {
  addMember,
  listTeam,
  orderDepartments,
  removeMember,
  reorderMembers,
  updateMember,
  type Member,
  type MemberDraft,
  type TeamList,
} from './teamApi';

type Open = { mode: 'add' } | { mode: 'edit' | 'remove'; member: Member };

/** As pessoas da página da equipa, por departamento e pela ordem da página. Para quem tem `content.site`. */
export default function TeamPage() {
  usePageMeta('Equipa · Painel ENEI 2027', 'As pessoas da página da equipa.');
  const editor = useContentEditor<TeamList, Open>(listTeam);
  const { state, list, open, show, close, busy, dialogError, run } = editor;

  const save = (draft: MemberDraft) => {
    const editing = open?.mode === 'edit' ? open.member : null;
    void run(() => (editing ? updateMember(editing.id, draft) : addMember(draft)), 'Guardado. Já aparece no site.');
  };

  const move = (department: TeamDepartmentId, ids: number[], index: number, step: -1 | 1) =>
    void run(() => reorderMembers(department, moved(ids, index, step)), 'Ordem guardada.', 'page');

  const moveDepartment = (departments: TeamDepartmentId[], index: number, step: -1 | 1) =>
    void run(() => orderDepartments(moved(departments, index, step)), 'Ordem guardada.', 'page');

  return (
    <>
      <PageHero title="Equipa">As pessoas da página da equipa, por departamento e pela ordem em que aparecem.</PageHero>
      <div className="adm">
        <section aria-labelledby="team-list" className={PANEL}>
          <div className="adm-cfp-head">
            <h2 id="team-list" className={H2}>
              Pessoas
            </h2>
            {list && (
              <button type="button" className={BTN_PRIMARY} onClick={() => show({ mode: 'add' })}>
                Adicionar pessoa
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
              title="Não foi possível carregar a equipa."
              message={adminLoadErrorMessage(state.error)}
              onRetry={editor.retry}
            />
          )}

          {list?.departments.map((department, position) => {
            const label = teamDepartmentLabel(department);
            const people = list.members.filter((member) => member.department === department);
            const ids = people.map((member) => member.id);
            return (
              <div key={department} className="adm-cfp-group">
                <div className="adm-team-head">
                  <h3>
                    {label} <span>({people.length})</span>
                  </h3>
                  <OrderButtons
                    row
                    name={`departamento ${label}`}
                    busy={busy}
                    first={position === 0}
                    last={position === list.departments.length - 1}
                    onMove={(step) => moveDepartment(list.departments, position, step)}
                  />
                </div>
                {people.length === 0 && <p className="note">Sem ninguém: o departamento não aparece no site.</p>}
                <ul className="adm-cfp-people">
                  {people.map((member, index) => (
                    <li key={member.id} className="adm-media-row adm-media-row--photo">
                      <OrderButtons
                        name={member.name}
                        busy={busy}
                        first={index === 0}
                        last={index === people.length - 1}
                        onMove={(step) => move(department, ids, index, step)}
                      />
                      <div className="adm-media-thumb adm-media-thumb--photo">
                        <img src={member.imageUrl ?? mascot} alt="" width={64} height={64} loading="lazy" />
                      </div>
                      <div className="adm-cfp-what">
                        <strong>{member.name}</strong>
                        <span>{[member.role, member.imageUrl ? null : 'Sem fotografia'].filter(Boolean).join(' · ')}</span>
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
        </section>
      </div>

      {list && (open?.mode === 'add' || open?.mode === 'edit') && (
        <MemberDialog
          member={open.mode === 'edit' ? open.member : null}
          maxBytes={list.maxBytes}
          maxSide={list.maxSide}
          busy={busy}
          error={dialogError}
          onSave={save}
          onEdit={editor.clearDialogError}
          onCancel={close}
        />
      )}

      {open?.mode === 'remove' && (
        <ConfirmDialog
          title="Remover pessoa"
          confirmLabel="Remover"
          danger
          busy={busy}
          error={dialogError}
          onCancel={close}
          onConfirm={() => void run(() => removeMember(open.member.id), 'Pessoa removida.')}
          description={
            <p className="m-0">
              {open.member.name} ({teamDepartmentLabel(open.member.department)}) deixa de aparecer no site.
            </p>
          }
        />
      )}
    </>
  );
}
