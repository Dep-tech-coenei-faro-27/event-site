import mascot from '../../assets/mascot.webp';
import { teamDepartmentLabel, type TeamDepartmentId } from '../../data/teamDepartments';
import { usePageMeta } from '../../utils/usePageMeta';
import { moved } from '../moved';
import PageHero from '../PageHero';
import ConfirmDialog from '../ui/ConfirmDialog';
import ContentList from '../ui/ContentList';
import MediaRow from '../ui/MediaRow';
import OrderButtons from '../ui/OrderButtons';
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
  const { list, open, show, close, busy, dialogError, run } = editor;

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
      <ContentList
        title="Pessoas"
        addLabel="Adicionar pessoa"
        onAdd={() => show({ mode: 'add' })}
        editor={editor}
        errorTitle="Não foi possível carregar a equipa."
      >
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
              <ul className="adm-cfp-people" aria-label={label}>
                {people.map((member, index) => (
                  <MediaRow
                    key={member.id}
                    photo
                    name={member.name}
                    busy={busy}
                    first={index === 0}
                    last={index === people.length - 1}
                    onMove={(step) => move(department, ids, index, step)}
                    image={<img src={member.imageUrl ?? mascot} alt="" width={64} height={64} loading="lazy" />}
                    detail={[member.role, member.imageUrl ? null : 'Sem fotografia'].filter(Boolean).join(' · ')}
                    onRemove={() => show({ mode: 'remove', member })}
                    onEdit={() => show({ mode: 'edit', member })}
                  />
                ))}
              </ul>
            </div>
          );
        })}
      </ContentList>

      {list && (open?.mode === 'add' || open?.mode === 'edit') && (
        <MemberDialog
          member={open.mode === 'edit' ? open.member : null}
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
