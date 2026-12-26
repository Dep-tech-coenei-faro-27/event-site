import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useRestoreScroll } from '../backLink';
import { adminLoadErrorMessage } from '../loadError';
import { personPath } from '../routes';
import CopyButton from '../ui/CopyButton';
import { counted } from '../ui/counted';
import LoadStatus from '../ui/LoadStatus';
import OriginLink from '../ui/OriginLink';
import { H2, PANEL } from '../ui/styles';
import { useAdmin } from '../useAdmin';
import { orderText, shirtTotals } from './order';
import { getShirts, type Shirts } from './shirtsApi';

type State = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; shirts: Shirts };
type View = 'order' | 'missing';

const VIEWS: readonly { key: View; label: string }[] = [
  { key: 'order', label: 'Encomenda' },
  { key: 'missing', label: 'Por escolher' },
];

// A vista em que se estava, para o «Voltar» de uma ficha.
let lastView: View = 'order';

/** Quantas camisolas pedir de cada tamanho e quem ainda não escolheu. */
export default function ShirtsPanel() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const returning = (useLocation().state as { restore?: unknown } | null)?.restore === true;
  const [view, setView] = useState<View>(returning ? lastView : 'order');
  const { can } = useAdmin();

  const load = useCallback(() => {
    getShirts().then(
      (shirts) => setState({ status: 'ready', shirts }),
      (error: unknown) => setState({ status: 'error', error }),
    );
  }, []);

  useEffect(load, [load]);
  useEffect(() => {
    lastView = view;
  }, [view]);
  useRestoreScroll(state.status === 'ready');

  if (state.status === 'loading') return <LoadStatus state="loading" />;
  if (state.status === 'error')
    return (
      <LoadStatus
        state="error"
        title="Não foi possível carregar as camisolas."
        message={adminLoadErrorMessage(state.error)}
        onRetry={() => {
          setState({ status: 'loading' });
          load();
        }}
      />
    );

  const { shirts } = state;
  const { chosen, missing, total } = shirtTotals(shirts);
  const most = Math.max(1, ...shirts.sizes.map(({ count }) => count));

  return (
    <section aria-labelledby="shirts-list" className={PANEL}>
      <h2 id="shirts-list" className={H2}>
        Camisolas
      </h2>
      <p className="adm-list-totals">
        {counted(total, 'bilhete com camisola', 'bilhetes com camisola')} · <strong>{chosen}</strong> com tamanho · <strong>{missing}</strong> por
        escolher
      </p>

      <div className="adm-list-views" role="group" aria-label="Vista">
        {VIEWS.map(({ key, label }) => (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>
            {label}
          </button>
        ))}
      </div>

      {view === 'order' ? (
        <div className="adm-shirts-order">
          <ul aria-label="Camisolas por tamanho">
            {shirts.sizes.map(({ size, count }) => (
              <li key={size}>
                <strong>{size}</strong> <span aria-hidden="true">
                  <span style={{ width: `${(100 * count) / most}%` }} />
                </span>
                <strong>{count}</strong>
              </li>
            ))}
          </ul>
          <dl>
            <div>
              <dt>Por escolher</dt>
              <dd>{missing}</dd>
            </div>
            <div className="adm-shirts-total">
              <dt>Total</dt>
              <dd>{total}</dd>
            </div>
          </dl>
          <CopyButton text={orderText(shirts)} label="Copiar encomenda" done="Encomenda copiada." failed="Não foi possível copiar a encomenda." />
        </div>
      ) : shirts.missing.length === 0 ? (
        <p className="empty">Ninguém por escolher.</p>
      ) : (
        <ul className="adm-list-people" aria-label="Pessoas por escolher o tamanho">
          {shirts.missing.map((person) => (
            <li key={person.userId}>
              <strong>{person.name}</strong>
              <span>{person.tier}</span>
              {can('people.search') && (
                <OriginLink to={personPath(person.userId)} backLabel="← Voltar às camisolas" className="adm-link">
                  Ver ficha<span className="sr-only">: {person.name}</span>
                </OriginLink>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
