import { useId, useState, type SyntheticEvent } from 'react';
import { AdminError } from '../adminApi';
import { grantAccess, type Candidate } from '../accessApi';
import { DEPARTMENTS, FULL_ACCESS_DEPARTMENTS, departmentLabel, type Department } from '../departments';
import ConfirmDialog from '../ui/ConfirmDialog';
import StatusMessage from '../ui/StatusMessage';
import { useDebouncedValue } from '../useDebouncedValue';
import { useCandidateSearch } from './useCandidateSearch';
import { BADGE, BTN_SECONDARY, H2, HINT, INPUT, LABEL, PANEL } from '../ui/styles';

// Erros em que o que se vê no ecrã já não é verdade: fecha-se o diálogo e atualiza-se tudo.
const STALE = new Set(['already_has_access']);

interface Pick {
  candidate: Candidate;
  department: Department;
}

/**
 * Procurar uma pessoa e dar-lhe um departamento. O diálogo de confirmação repete o nome E o email
 * (duas contas podem chamar-se «Rita Silva») e os departamentos que a pessoa já tem.
 */
export default function GrantSection({
  ownId,
  listVersion,
  onChanged,
  onSuccess,
  onProblem,
}: {
  ownId: number;
  /** A lista de acessos que está no ecrã: quando muda, as respostas guardadas deixam de valer. */
  listVersion: unknown;
  /** Depois de dar um acesso: o ecrã recarrega a lista. */
  onChanged: () => Promise<void>;
  onSuccess: (message: string) => void;
  onProblem: (message: string) => void;
}) {
  const inputId = useId();
  const [query, setQuery] = useState('');
  // O que se procura é o que está escrito depois de uma pausa: a lista muda à medida que se escreve.
  const searched = useDebouncedValue(query.trim());
  const { shownFor, items: results, error: searchError, searching, addDepartment } = useCandidateSearch(searched, listVersion);
  const [pick, setPick] = useState<Pick | null>(null);
  const [granting, setGranting] = useState(false);
  const [grantError, setGrantError] = useState<string | null>(null);

  const confirmGrant = async () => {
    if (!pick || granting) return;
    setGranting(true);
    setGrantError(null);
    try {
      await grantAccess(pick.candidate.id, pick.department);
      const { candidate, department } = pick;
      addDepartment(candidate.id, department);
      setPick(null);
      onSuccess(`Deste o departamento ${departmentLabel(department)} a ${candidate.name}.`);
      await onChanged();
    } catch (error) {
      if (error instanceof AdminError && error.code && STALE.has(error.code)) {
        setPick(null);
        onProblem(error.message);
        await onChanged();
      } else {
        setGrantError(error instanceof AdminError ? error.message : 'Não foi possível dar o acesso. Tenta novamente.');
      }
    } finally {
      setGranting(false);
    }
  };

  return (
    <section aria-labelledby="grant-title" className={PANEL}>
      <h2 id="grant-title" className={H2}>
        Dar acesso a uma pessoa
      </h2>
      <p className="adm-card-text" style={{ marginTop: 6 }}>
        Procura a conta pelo nome ou pelo email e escolhe o departamento. A pessoa tem de ter conta no site.
      </p>

      <form
        role="search"
        aria-label="Procurar uma pessoa"
        onSubmit={(event: SyntheticEvent<HTMLFormElement>) => event.preventDefault()}
        noValidate
        className="tools"
        style={{ marginBottom: 8 }}
      >
        <label htmlFor={inputId} className="field">
          <span className={LABEL}>Nome ou email</span>
          <input
            id={inputId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            maxLength={100}
            autoComplete="off"
            className={INPUT}
          />
        </label>
      </form>

      <StatusMessage kind="error" message={searchError} />

      {shownFor !== null && !searchError && (
        <div className="mt-3" aria-busy={searching} style={searching ? { opacity: 0.55 } : undefined}>
          <h3 className="adm-h3">Resultados para «{shownFor}»</h3>
          {results.length === 0 ? (
            <p className="empty">
              Não encontrámos nenhuma conta com «{shownFor}».
            </p>
          ) : (
            <ul className="adm-list">
              {results.map((candidate) => (
                <CandidateRow
                  key={candidate.id}
                  candidate={candidate}
                  isSelf={candidate.id === ownId}
                  onPick={(department) => {
                    setGrantError(null);
                    setPick({ candidate, department });
                  }}
                />
              ))}
            </ul>
          )}
        </div>
      )}

      {pick && (
        <ConfirmDialog
          title={`Dar o acesso ${departmentLabel(pick.department)}`}
          confirmLabel="Dar acesso"
          busy={granting}
          error={grantError}
          onConfirm={() => void confirmGrant()}
          onCancel={() => setPick(null)}
          description={
            <>
              <p className="m-0 mb-2">
                Vais dar o departamento <strong className="text-branco">{departmentLabel(pick.department)}</strong> a{' '}
                <strong className="break-words text-branco">{pick.candidate.name}</strong> (
                <span className="break-all">{pick.candidate.email}</span>).
              </p>
              <p className="m-0 mb-2">
                {pick.candidate.departments.length > 0
                  ? `Já tem: ${pick.candidate.departments.map(departmentLabel).join(', ')}.`
                  : 'Ainda não tem nenhum departamento.'}
              </p>
              {FULL_ACCESS_DEPARTMENTS.includes(pick.department) && (
                <p className="note" style={{ marginBottom: 8 }}>
                  {departmentLabel(pick.department)} tem acesso a tudo e é dos únicos departamentos que dão e tiram acessos.
                </p>
              )}
              <p className="m-0">A pessoa e quem tem acesso total recebem um email de aviso.</p>
            </>
          }
        />
      )}
    </section>
  );
}

function CandidateRow({
  candidate,
  isSelf,
  onPick,
}: {
  candidate: Candidate;
  isSelf: boolean;
  onPick: (department: Department) => void;
}) {
  const selectId = useId();
  const [choice, setChoice] = useState<Department | ''>('');
  const available = DEPARTMENTS.filter((d) => !candidate.departments.includes(d));
  const hasFullAccess = candidate.departments.some((d) => FULL_ACCESS_DEPARTMENTS.includes(d));

  return (
    <li className="adm-item">
      <strong className="adm-name">
        {candidate.name}
        {isSelf && <span className={`${BADGE} ml-2 align-middle`}>Tu</span>}
      </strong>
      <span className="adm-sub">{candidate.email}</span>
      <p className="adm-sub" style={{ marginTop: 8 }}>
        {candidate.departments.length > 0
          ? `Tem: ${candidate.departments.map(departmentLabel).join(', ')}`
          : 'Ainda não tem nenhum departamento.'}
      </p>

      {isSelf ? (
        <p className={`${HINT} mb-0 mt-2.5`}>Ninguém muda o próprio acesso.</p>
      ) : hasFullAccess ? (
        // Um departamento a somar ao acesso total não muda o que a pessoa vê, e nem apareceria na lista.
        <p className={`${HINT} mb-0 mt-2.5`}>Já tem acesso total.</p>
      ) : available.length === 0 ? (
        <p className={`${HINT} mb-0 mt-2.5`}>Já tem todos os departamentos.</p>
      ) : (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (choice) onPick(choice);
          }}
          className="tools"
          style={{ marginTop: 10 }}
        >
          <label htmlFor={selectId} className="field">
            <span className={LABEL}>Departamento para {candidate.name}</span>
            <select
              id={selectId}
              value={choice}
              onChange={(e) => setChoice(e.target.value as Department | '')}
              className={INPUT}
            >
              <option value="">Escolhe…</option>
              {available.map((d) => (
                <option key={d} value={d}>
                  {departmentLabel(d)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={choice === ''} className={BTN_SECONDARY}>
            Dar acesso…
          </button>
        </form>
      )}
    </li>
  );
}
