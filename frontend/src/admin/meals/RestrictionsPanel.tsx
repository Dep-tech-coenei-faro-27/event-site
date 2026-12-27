import { useCallback, useEffect, useState } from 'react';
import { dietarySummary } from '../../utils/dietary';
import { useRestoreScroll } from '../backLink';
import { adminLoadErrorMessage } from '../loadError';
import LoadStatus from '../ui/LoadStatus';
import PersonList from '../ui/PersonList';
import { counted } from '../ui/counted';
import { H2, INPUT, LABEL, PANEL } from '../ui/styles';
import ViewToggle from '../ui/ViewToggle';
import KitchenView from './KitchenView';
import { getMeals, type Meals } from './mealsApi';
import { FILTERS, filterPeople, matches, type MealsFilter } from './restrictions';

type State = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; meals: Meals };
type View = 'people' | 'kitchen';

const VIEWS: readonly { key: View; label: string }[] = [
  { key: 'people', label: 'Pessoas' },
  { key: 'kitchen', label: 'Para a cozinha' },
];

/** Quem tem restrições alimentares, e o resumo sem nomes para quem prepara as refeições. */
export default function RestrictionsPanel() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [view, setView] = useState<View>('people');
  const [filter, setFilter] = useState<MealsFilter>(null);
  const [query, setQuery] = useState('');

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
      <p className="adm-list-totals">
        {counted(withMeals, 'pessoa com refeições', 'pessoas com refeições')} · {counted(people.length, 'indicou restrições', 'indicaram restrições')} ·{' '}
        <strong>{withMeals - people.length}</strong> sem nada a assinalar
      </p>

      <ViewToggle views={VIEWS} value={view} onChange={setView} />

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
          <PersonList
            label="Pessoas com restrições"
            backLabel="← Voltar às refeições"
            people={shown.map((person) => ({ userId: person.userId, name: person.name, detail: dietarySummary(person.dietary) }))}
          />
          {shown.length === 0 && <p className="empty">Ninguém com esse nome ou restrição.</p>}
        </>
      )}
    </section>
  );
}
