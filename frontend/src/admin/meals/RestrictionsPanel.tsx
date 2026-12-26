import { useCallback, useEffect, useState } from 'react';
import { dietarySummary } from '../../utils/dietary';
import { personPath } from '../routes';
import { useRestoreScroll } from '../backLink';
import { adminLoadErrorMessage } from '../loadError';
import LoadStatus from '../ui/LoadStatus';
import OriginLink from '../ui/OriginLink';
import { H2, INPUT, LABEL, PANEL } from '../ui/styles';
import { useAdmin } from '../useAdmin';
import KitchenView from './KitchenView';
import { getMeals, type Meals } from './mealsApi';
import { FILTERS, filterPeople, matches, type MealsFilter } from './restrictions';

type State = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; meals: Meals };
type View = 'people' | 'kitchen';

const VIEWS: readonly { key: View; label: string }[] = [
  { key: 'people', label: 'Pessoas' },
  { key: 'kitchen', label: 'Para a cozinha' },
];

const counted = (n: number, one: string, many: string) => (
  <>
    <strong>{n}</strong> {n === 1 ? one : many}
  </>
);

/** Quem tem restrições alimentares, e o resumo sem nomes para quem prepara as refeições. */
export default function RestrictionsPanel() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [view, setView] = useState<View>('people');
  const [filter, setFilter] = useState<MealsFilter>(null);
  const [query, setQuery] = useState('');
  const { can } = useAdmin();

  const load = useCallback(() => {
    getMeals().then(
      (meals) => setState({ status: 'ready', meals }),
      (error: unknown) => setState({ status: 'error', error }),
    );
  }, []);

  useEffect(load, [load]);
  // Ao voltar de uma ficha, a página fica onde estava.
  useRestoreScroll(state.status === 'ready');

  if (state.status === 'loading') return <LoadStatus state="loading" />;
  if (state.status === 'error')
    return (
      <LoadStatus
        state="error"
        title="Não foi possível carregar as restrições."
        message={adminLoadErrorMessage(state.error)}
        onRetry={() => {
          setState({ status: 'loading' });
          load();
        }}
      />
    );

  const { meals } = state;
  const { withMeals, people } = meals;
  const shown = filterPeople(people, filter, query);

  return (
    <section aria-labelledby="meals-list" className={PANEL}>
      <h2 id="meals-list" className={H2}>
        Restrições alimentares
      </h2>
      <p className="adm-meals-totals">
        {counted(withMeals, 'pessoa com refeições', 'pessoas com refeições')} · {counted(people.length, 'indicou restrições', 'indicaram restrições')} ·{' '}
        <strong>{withMeals - people.length}</strong> sem nada a assinalar
      </p>

      <div className="adm-meals-views" role="group" aria-label="Vista">
        {VIEWS.map(({ key, label }) => (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>
            {label}
          </button>
        ))}
      </div>

      {view === 'kitchen' ? (
        <KitchenView meals={meals} />
      ) : people.length === 0 ? (
        <p className="empty">Ninguém indicou restrições.</p>
      ) : (
        <>
          <div className="adm-meals-filters" role="group" aria-label="Filtrar por restrição">
            {FILTERS.map(({ key, label }) => (
              <button key={label} type="button" aria-pressed={filter === key} onClick={() => setFilter(filter === key ? null : key)}>
                <strong>{people.filter((person) => matches(person.dietary, key)).length}</strong> <span>{label}</span>
              </button>
            ))}
          </div>
          <label className="field adm-meals-search">
            <span className={LABEL}>Procurar por nome</span>
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} maxLength={100} autoComplete="off" className={INPUT} />
          </label>
          <ul className="adm-meals-people" aria-label="Pessoas com restrições">
            {shown.map((person) => (
              <li key={person.userId}>
                <strong>{person.name}</strong>
                <span>{dietarySummary(person.dietary)}</span>
                {can('people.search') && (
                  <OriginLink to={personPath(person.userId)} backLabel="← Voltar às refeições" className="adm-link">
                    Ver ficha<span className="sr-only">: {person.name}</span>
                  </OriginLink>
                )}
              </li>
            ))}
          </ul>
          {shown.length === 0 && <p className="empty">Ninguém com esse nome ou restrição.</p>}
        </>
      )}
    </section>
  );
}
