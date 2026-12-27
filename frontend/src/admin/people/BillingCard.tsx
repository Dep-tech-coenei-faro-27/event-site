import { useEffect, useRef, useState } from 'react';
import { adminLoadErrorMessage } from '../loadError';
import { InvalidResponseError } from '../parse';
import StatusMessage from '../ui/StatusMessage';
import { BTN_SECONDARY, H2, HINT } from '../ui/styles';
import OldItems from './OldItems';
import { fetchBilling, type BillingItem } from './peopleApi';

function BillingList({ items }: { items: BillingItem[] }) {
  return (
    <ul className="adm-list" style={{ marginTop: 12 }}>
      {items.map((item) => (
        <li key={item.reference}>
          <dl className="adm-facts">
            <dt>Pagamento</dt>
            <dd>{item.reference}</dd>
            <dt>NIF</dt>
            <dd>{item.nif ?? '—'}</dd>
            <dt>Morada</dt>
            <dd>{[item.street, [item.postalCode, item.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || '—'}</dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

type State = { status: 'closed' } | { status: 'loading' } | { status: 'error'; message: string } | { status: 'open'; items: BillingItem[] };

/**
 * O NIF e a morada de faturação não vêm com a ficha: abrem-se aqui, num pedido à parte, e cada
 * abertura fica no registo de ações (gravada antes de o servidor responder). Só quem tem `billing.read`.
 */
export default function BillingCard({ personId, oldReferences }: { personId: number; oldReferences: string[] }) {
  const [state, setState] = useState<State>({ status: 'closed' });
  // Outra pessoa (ou a mesma outra vez) cancela o pedido que ainda corre.
  const controller = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [personId],
  );

  const open = () => {
    controller.current?.abort();
    const mine = new AbortController();
    controller.current = mine;
    setState({ status: 'loading' });
    fetchBilling(personId, mine.signal).then(
      (items) => {
        if (!mine.signal.aborted) setState({ status: 'open', items });
      },
      (error: unknown) => {
        if (mine.signal.aborted) return;
        setState({
          status: 'error',
          message: error instanceof InvalidResponseError ? 'A resposta do servidor não é a esperada.' : adminLoadErrorMessage(error),
        });
      },
    );
  };

  const items = state.status === 'open' ? state.items : [];
  const live = items.filter((item) => !oldReferences.includes(item.reference));
  const old = items.filter((item) => oldReferences.includes(item.reference));

  return (
    <section aria-labelledby="billing-title" className="card">
      <h2 id="billing-title" className={H2}>
        Dados de faturação
      </h2>
      {state.status !== 'open' && (
        <>
          <p className={HINT} style={{ margin: '8px 0 12px' }}>
            O NIF e a morada ficam escondidos. Cada vez que os abres fica no registo de ações, com o teu nome.
          </p>
          <button type="button" onClick={open} disabled={state.status === 'loading'} aria-busy={state.status === 'loading'} className={BTN_SECONDARY}>
            {state.status === 'loading' ? 'A abrir…' : 'Ver dados de faturação'}
          </button>
          {state.status === 'error' && (
            <div style={{ marginTop: 12 }}>
              <StatusMessage kind="error" message={`Não foi possível abrir os dados de faturação. ${state.message}`} />
            </div>
          )}
        </>
      )}
      {state.status === 'open' && (
        <>
          {state.items.length === 0 ? (
            <p className="empty" style={{ marginTop: 12 }}>
              Esta pessoa não tem pagamentos.
            </p>
          ) : (
            <>
              {live.length > 0 ? (
                <BillingList items={live} />
              ) : (
                <p className="empty" style={{ marginTop: 12 }}>
                  Sem pagamentos ativos.
                </p>
              )}
              <OldItems label="Anteriores" count={old.length}>
                <BillingList items={old} />
              </OldItems>
            </>
          )}
          <p style={{ margin: '14px 0 0' }}>
            <button type="button" onClick={() => setState({ status: 'closed' })} className={BTN_SECONDARY}>
              Esconder
            </button>
          </p>
        </>
      )}
    </section>
  );
}
