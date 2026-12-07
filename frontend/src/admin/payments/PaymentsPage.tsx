import { useEffect, useId, useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react';
import { Link } from 'react-router-dom';
import { usePageMeta } from '../../utils/usePageMeta';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import { TIER_OPTIONS } from '../people/peopleText';
import LoadStatus from '../ui/LoadStatus';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, H2, HINT, INPUT, LABEL } from '../ui/styles';
import { useAdmin } from '../useAdmin';
import { useDebouncedValue } from '../useDebouncedValue';
import ExportDialog from './ExportDialog';
import PaymentsTable from './PaymentsTable';
import { STATUS_FILTERS } from './paymentsText';
import { rememberScroll, saveView, savedView } from './paymentsView';
import { usePayments } from './usePayments';

/** Pagamentos: todos os pagamentos do site, com estado. Só quem tem `payments.read` chega aqui. Só leitura. */
export default function PaymentsPage() {
  usePageMeta('Pagamentos · Painel ENEI 2027', 'Todos os pagamentos do site, com o estado de cada um.');
  const { profile, can } = useAdmin();
  const ids = useId();
  const [exporting, setExporting] = useState(false);
  // Ao voltar da página de um pagamento, a lista está como estava: filtros, o que estava escrito, páginas carregadas e posição.
  const [saved] = useState(() => (profile ? savedView(profile.id) : null));
  const [status, setStatus] = useState(saved?.status ?? '');
  const [tier, setTier] = useState(saved?.tier ?? '');
  // O que está escrito na caixa, e o que se pesquisa (a caixa depois de uma pausa na escrita).
  const [typed, setTyped] = useState(saved?.typed ?? '');
  const query = useDebouncedValue(typed.trim());
  const { current, previous, loading, moreBusy, moreError, loadMore, refresh } = usePayments(
    {
      status: status || undefined,
      tier: tier || undefined,
      query: query || undefined,
    },
    saved?.list ? { ...saved.list, menus: JSON.stringify([tier || null, status || null]), error: null } : null,
  );
  const accountId = profile?.id;
  // Guarda-se o que está no ecrã (a posição guarda-se ao abrir um pagamento).
  useEffect(() => {
    if (accountId === undefined) return;
    const list = current && current.error === null ? { key: current.key, items: current.items, next: current.next } : null;
    saveView({ accountId, status, tier, typed, list });
  }, [accountId, status, tier, typed, current]);
  // Repõe a posição quando a lista guardada volta ao ecrã (a mudança de rota leva a página ao topo).
  useLayoutEffect(() => {
    if (!saved?.list || saved.scrollY === 0) return;
    const top = saved.scrollY;
    window.scrollTo({ top, behavior: 'instant' });
    const frame = requestAnimationFrame(() => window.scrollTo({ top, behavior: 'instant' }));
    return () => cancelAnimationFrame(frame);
  }, [saved]);
  const title = useRef<HTMLHeadingElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);

  // Se «Carregar mais» desaparece (era a última página) com o foco nele, o foco não pode cair no vazio.
  const checkFocus = useRef(false);
  const next = current?.next;
  useEffect(() => {
    if (!checkFocus.current || next !== null) return;
    checkFocus.current = false;
    if (document.activeElement === document.body || document.activeElement === null) title.current?.focus();
  }, [next]);

  if (!profile) return null;

  const clearSearch = () => {
    setTyped('');
    searchBox.current?.focus();
  };

  const canContact = can('people.contact');
  const filtered = status !== '' || tier !== '';
  const emptyText = query
    ? `Nenhum pagamento encontrado para «${query}»${filtered ? ' com estes filtros' : ''}.`
    : filtered
      ? 'Nenhum pagamento com estes filtros.'
      : 'Ainda não há pagamentos.';
  // Entre duas pesquisas mostra-se a lista anterior, esbatida, até chegar a nova.
  const stale = current === null && previous !== null;
  const items = (current ?? previous)?.items ?? [];

  return (
    <>
      <PageHero title="Pagamentos">
        Todos os pagamentos do site, com o estado de cada um. Só leitura: o NIF e a morada abrem-se na ficha da pessoa e ficam no
        registo de ações.
      </PageHero>

      {can('payments.reconcile') && (
        <section aria-labelledby="payments-reconcile-title" className="card">
          <h2 id="payments-reconcile-title" className={H2}>
            Conferir com o Stripe
          </h2>
          <p className={HINT} style={{ margin: '8px 0 12px' }}>
            Compara o que o Stripe recebeu com o que o site contou, e mostra o que não bate.
          </p>
          <Link to="/admin/pagamentos/conferencia" className={BTN_SECONDARY}>
            Abrir a conferência
          </Link>
        </section>
      )}

      <section aria-labelledby="payments-list-title" className="card">
        <h2 id="payments-list-title" ref={title} tabIndex={-1} className={H2}>
          Pagamentos
        </h2>

        <form
          role="search"
          aria-label="Pesquisar pagamentos"
          onSubmit={(event: SyntheticEvent<HTMLFormElement>) => event.preventDefault()}
          noValidate
          className="tools"
          style={{ marginBottom: 12 }}
        >
          <label htmlFor={`${ids}-q`} className="field">
            <span className={LABEL}>Pesquisar</span>
            <input
              id={`${ids}-q`}
              ref={searchBox}
              type="search"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              maxLength={100}
              autoComplete="off"
              aria-describedby={`${ids}-hint`}
              className={INPUT}
            />
          </label>
          {typed !== '' && (
            <button type="button" onClick={clearSearch} className={BTN_SECONDARY}>
              Limpar pesquisa
            </button>
          )}
        </form>
        <p id={`${ids}-hint`} className={HINT} style={{ margin: '0 0 12px' }}>
          {canContact
            ? 'Pela referência, pelo nome ou pelo email da pessoa. Podes juntar várias palavras: têm de aparecer todas.'
            : 'Pela referência do pagamento. Os nomes e emails estão ocultos para o teu departamento.'}
        </p>

        <div className="tools" style={{ marginBottom: 12 }}>
          <label htmlFor={`${ids}-status`} className="field">
            <span className={LABEL}>Estado do pagamento</span>
            <select id={`${ids}-status`} value={status} onChange={(e) => setStatus(e.target.value)} className={INPUT}>
              <option value="">Todos os estados</option>
              {STATUS_FILTERS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={`${ids}-tier`} className="field">
            <span className={LABEL}>Modalidade</span>
            <select id={`${ids}-tier`} value={tier} onChange={(e) => setTier(e.target.value)} className={INPUT}>
              <option value="">Todas as modalidades</option>
              {TIER_OPTIONS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={refresh} className={BTN_SECONDARY}>
            Atualizar
          </button>
          {can('billing.export') && (
            <button type="button" onClick={() => setExporting(true)} className={BTN_SECONDARY}>
              Exportar CSV…
            </button>
          )}
        </div>

        {loading && !stale && <LoadStatus state="loading" />}
        {current && current.error !== null && items.length === 0 && (
          <LoadStatus
            state="error"
            title={query ? 'Não foi possível pesquisar.' : 'Não foi possível carregar os pagamentos.'}
            message={adminLoadErrorMessage(current.error)}
            onRetry={refresh}
          />
        )}
        {current && current.error !== null && items.length > 0 && (
          <StatusMessage kind="error" message="Não foi possível atualizar a lista. O que está no ecrã pode estar desatualizado." />
        )}
        {(stale || (current && (current.error === null || items.length > 0))) && (
          <div aria-busy={stale} style={stale ? { opacity: 0.55 } : undefined}>
            <p role="status" className={HINT} style={{ margin: '0 0 8px' }}>
              {stale ? (
                'A atualizar a lista…'
              ) : (
                <>
                  {query && <>Resultados para «{query}»: </>}
                  {items.length === 1 ? '1 pagamento carregado' : `${items.length} pagamentos carregados`}
                  {current?.next != null && ', há mais antigos'}.
                </>
              )}
            </p>
            <PaymentsTable payments={items} empty={emptyText} onOpen={() => rememberScroll(profile.id)} />
            {moreError !== null && (
              <div style={{ marginTop: 12 }}>
                <StatusMessage kind="error" message={`Não foi possível carregar mais pagamentos. ${adminLoadErrorMessage(moreError)}`} />
              </div>
            )}
            {current?.next != null && (
              <p style={{ margin: '14px 0 0' }}>
                <button
                  type="button"
                  disabled={moreBusy}
                  aria-busy={moreBusy}
                  onClick={() => {
                    checkFocus.current = true;
                    loadMore();
                  }}
                  className={BTN_PRIMARY}
                >
                  {moreBusy ? 'A carregar…' : 'Carregar mais'}
                </button>
              </p>
            )}
          </div>
        )}
      </section>
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
    </>
  );
}
