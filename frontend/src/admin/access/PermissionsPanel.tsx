import { useEffect, useRef, useState } from 'react';
import { AdminError } from '../adminApi';
import { departmentLabel, type Department } from '../departments';
import { adminLoadErrorMessage } from '../loadError';
import ConfirmDialog from '../ui/ConfirmDialog';
import LoadStatus from '../ui/LoadStatus';
import SelectMenu from '../ui/SelectMenu';
import { BTN_PRIMARY, BTN_SECONDARY, H2, PANEL } from '../ui/styles';
import { useLeaveGuard } from '../useLeaveGuard';
import { useServerData } from '../useServerData';
import { PERMISSION_CATEGORIES, PERMISSION_LINES, levelText, permissionLine, type PermissionLine } from './permissionCatalog';
import { EDITABLE_DEPARTMENTS, getPermissions, savePermissions, type PermissionChange } from './permissionsApi';

interface PermissionsPanelProps {
  onSuccess: (message: string) => void;
  onProblem: (message: string) => void;
}

const cell = (department: Department, item: string) => `${department}:${item}`;
const changesText = (n: number) => (n === 1 ? '1 alteração' : `${n} alterações`);

/** Permissões: o que cada departamento vê e faz, por categorias. Marca-se e grava-se tudo junto. */
export default function PermissionsPanel({ onSuccess, onProblem }: PermissionsPanelProps) {
  const { data, error, reload, retry, replace } = useServerData(getPermissions);
  const levels = data?.levels;
  const soon = new Set(data?.soon);
  /** Só o que foi marcado e ainda não se gravou. */
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [department, setDepartment] = useState<Department>(EDITABLE_DEPARTMENTS[0]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);

  // Depois de gravar, a barra desaparece com o botão onde se carregou: o foco não pode cair no vazio. Vai
  // para o título, e a página sobe até lá, onde está a mensagem.
  const focusTitle = useRef(false);
  useEffect(() => {
    if (focusTitle.current && !confirming) {
      focusTitle.current = false;
      title.current?.focus();
    }
  });

  const saved = (dept: Department, item: string) => levels?.[dept]?.[item] ?? 0;
  const value = (dept: Department, item: string) => draft[cell(dept, item)] ?? saved(dept, item);
  const isChanged = (dept: Department, item: string) => value(dept, item) !== saved(dept, item);
  const changes: PermissionChange[] = levels
    ? EDITABLE_DEPARTMENTS.flatMap((dept) =>
        PERMISSION_LINES.filter(({ id }) => isChanged(dept, id)).map(({ id }) => ({
          department: dept,
          item: id,
          was: saved(dept, id),
          level: value(dept, id),
        })),
      )
    : [];
  const leaving = useLeaveGuard(changes.length > 0);

  // Marcar «Alterar» marca «Ver»; tirar «Ver» tira «Alterar».
  const toggle = (item: string, box: number, on: boolean) =>
    setDraft((all) => ({ ...all, [cell(department, item)]: on ? box + 1 : box }));

  const discard = () => {
    setDraft({});
    // Também aqui o botão desaparece, mas quem descarta não sai de onde está: não há nada a ler no topo.
    title.current?.focus({ preventScroll: true });
  };

  const save = async () => {
    if (busy || changes.length === 0) return;
    setBusy(true);
    setSaveError(null);
    try {
      replace(await savePermissions(changes));
      setDraft({});
      setConfirming(false);
      focusTitle.current = true;
      onSuccess('Permissões guardadas. Valem já no próximo pedido de cada pessoa.');
    } catch (failure) {
      if (failure instanceof AdminError && failure.code === 'permissions_changed') {
        // O que se via já não era verdade: não se grava por cima do que outra pessoa fez.
        setDraft({});
        setConfirming(false);
        focusTitle.current = true;
        onProblem(failure.message);
        await reload();
      } else {
        setSaveError(failure instanceof AdminError ? failure.message : 'Não foi possível guardar. Tenta novamente.');
      }
    } finally {
      setBusy(false);
    }
  };

  const line = (item: PermissionLine) => (
    <fieldset
      key={item.id}
      className={`adm-perm-line${isChanged(department, item.id) ? ' is-changed' : ''}`}
      disabled={item.fixed}
    >
      <legend className="sr-only">
        {item.name}
        {item.fixed ? ' (fixo)' : soon.has(item.id) ? ' (em breve)' : ''}
      </legend>
      <span className="adm-perm-name" aria-hidden="true">
        {item.name}
        {(item.fixed || soon.has(item.id)) && <small>{item.fixed ? 'fixo' : 'em breve'}</small>}
      </span>
      <div className="adm-perm-boxes">
        {item.boxes.map((label, box) => (
          <label className="adm-check" key={label}>
            <input
              type="checkbox"
              checked={value(department, item.id) > box}
              onChange={(event) => toggle(item.id, box, event.target.checked)}
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );

  return (
    <section aria-labelledby="permissions-title" className={`${PANEL} adm-perm`}>
      <h2 id="permissions-title" ref={title} tabIndex={-1} className={H2}>
        Permissões
      </h2>
      <p className="adm-perm-note">Presidente e Tech têm sempre tudo.</p>

      {!levels && !error && <LoadStatus state="loading" />}
      {!levels && !!error && (
        <LoadStatus
          state="error"
          title="Não foi possível carregar as permissões."
          message={adminLoadErrorMessage(error)}
          onRetry={() => void retry()}
        />
      )}

      {levels && (
        <>
          <div className="adm-perm-pick">
            <SelectMenu
              label="Departamento"
              value={department}
              options={EDITABLE_DEPARTMENTS.map((d) => ({ key: d, label: departmentLabel(d) }))}
              onChange={setDepartment}
            />
          </div>

          {PERMISSION_CATEGORIES.map(({ title: category, lines }) => {
            const given = lines.filter((item) => value(department, item.id) > 0).length;
            const changed = lines.filter((item) => isChanged(department, item.id)).length;
            return (
              <details className="adm-perm-cat" key={category}>
                <summary>
                  <span>{category}</span>
                  {changed > 0 && <em>{changesText(changed)}</em>}
                  <small>
                    {given} de {lines.length}
                  </small>
                </summary>
                {lines.map(line)}
              </details>
            );
          })}

          <p className="adm-perm-note">
            Só Presidente e Tech: acessos, registo de ações, estado do sistema, mudar preços, abrir e fechar a venda,
            aprovar emails à lista.
          </p>

          {changes.length > 0 && (
            <div className="adm-perm-bar">
              <b role="status">{changesText(changes.length)}</b>
              <button type="button" className={BTN_SECONDARY} onClick={discard}>
                Descartar
              </button>
              <button
                type="button"
                className={BTN_PRIMARY}
                onClick={() => {
                  setSaveError(null);
                  setConfirming(true);
                }}
              >
                Guardar
              </button>
            </div>
          )}
        </>
      )}

      {confirming && (
        <ConfirmDialog
          title="Guardar permissões"
          confirmLabel="Guardar"
          busy={busy}
          error={saveError}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void save()}
          description={
            <ul className="adm-perm-list">
              {changes.map((change) => {
                const item = permissionLine(change.item)!;
                return (
                  <li key={cell(change.department, change.item)}>
                    <strong>{departmentLabel(change.department)}</strong> · {item.name}: {levelText(item, change.was)} →{' '}
                    {levelText(item, change.level)}
                    {item.warn && change.was === 0 && <em>{item.warn}</em>}
                  </li>
                );
              })}
            </ul>
          }
        />
      )}

      {leaving.asking && (
        <ConfirmDialog
          title="Sair sem guardar?"
          confirmLabel="Sair sem guardar"
          danger
          onCancel={leaving.stay}
          onConfirm={leaving.leave}
          description={`Tens ${changesText(changes.length)} por guardar nas permissões. Se saíres, ${
            changes.length === 1 ? 'não fica guardada' : 'não ficam guardadas'
          }.`}
        />
      )}
    </section>
  );
}
