import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { useRestoreScroll } from '../backLink';
import { adminLoadErrorMessage } from '../loadError';
import CopyButton from '../ui/CopyButton';
import { counted } from '../ui/counted';
import LoadStatus from '../ui/LoadStatus';
import PersonList from '../ui/PersonList';
import { H2, PANEL } from '../ui/styles';
import Totals from '../ui/Totals';
import ViewToggle from '../ui/ViewToggle';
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
  // Pelo «Voltar» da ficha (`restore`) ou pelo gesto de recuar do browser (`POP`).
  const restore = (useLocation().state as { restore?: unknown } | null)?.restore === true;
  const returning = useNavigationType() === 'POP' || restore;
  const [view, setView] = useState<View>(returning ? lastView : 'order');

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

      <ViewToggle views={VIEWS} value={view} onChange={setView} />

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
          <Totals label="Por escolher" value={missing} total={total} />
          <CopyButton text={orderText(shirts)} label="Copiar encomenda" done="Encomenda copiada." failed="Não foi possível copiar a encomenda." />
        </div>
      ) : shirts.missing.length === 0 ? (
        <p className="empty">Ninguém por escolher.</p>
      ) : (
        <PersonList
          label="Pessoas por escolher o tamanho"
          backLabel="← Voltar às camisolas"
          people={shirts.missing.map((person) => ({ userId: person.userId, name: person.name, detail: person.tier }))}
        />
      )}
    </section>
  );
}
