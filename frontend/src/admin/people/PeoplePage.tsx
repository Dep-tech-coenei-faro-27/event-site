import { useEffect, useId, useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react';
import { usePageMeta } from '../../utils/usePageMeta';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import LoadStatus from '../ui/LoadStatus';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, H2, HINT, INPUT, LABEL } from '../ui/styles';
import { useAdmin } from '../useAdmin';
import { useDebouncedValue } from '../useDebouncedValue';
import PeopleTable from './PeopleTable';
import { rememberScroll, saveView, savedView } from './peopleView';
import { STUDENT_OPTIONS, TICKET_STATUS_OPTIONS, TIER_OPTIONS } from './peopleText';
import { usePeople } from './usePeople';

/** Pessoas: procurar uma conta e abrir a ficha. Só quem tem `people.search` chega aqui. */
export default function PeoplePage() {
  usePageMeta('Pessoas · Painel ENEI 2027', 'Procurar pessoas e ver o bilhete e o estado de cada uma.');
  const { profile, can } = useAdmin();
  const ids = useId();
  // Ao voltar da ficha, a lista está como estava: filtros, o que estava escrito, páginas carregadas e posição.
  const [saved] = useState(() => (profile ? savedView(profile.id) : null));
  const [tier, setTier] = useState(saved?.tier ?? '');
  const [status, setStatus] = useState(saved?.status ?? '');
  const [student, setStudent] = useState(saved?.student ?? '');
  // O que está escrito na caixa, e o que se pesquisa (a caixa depois de uma pausa na escrita).
  const [typed, setTyped] = useState(saved?.typed ?? '');
  const query = useDebouncedValue(typed.trim());
  const { current, previous, loading, moreBusy, moreError, loadMore, refresh } = usePeople(
    {
      tier: tier || undefined,
      status: status || undefined,
      student: student || undefined,
      query: query || undefined,
    },
    saved?.list ? { ...saved.list, menus: JSON.stringify([tier || null, status || null, student || null]), error: null } : null,
  );
  const accountId = profile?.id;
  // Guarda-se o que está no ecrã (a posição guarda-se ao abrir uma ficha).
  useEffect(() => {
    if (accountId === undefined) return;
    const list = current && current.error === null ? { key: current.key, items: current.items, next: current.next } : null;
    saveView({ accountId, tier, status, student, typed, list });
  }, [accountId, tier, status, student, typed, current]);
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
  const filtered = tier !== '' || status !== '' || student !== '';
  const emptyText = query
    ? `Nenhuma pessoa encontrada para «${query}»${filtered ? ' com estes filtros' : ''}.`
    : filtered
      ? 'Nenhuma pessoa com estes filtros.'
      : 'Ainda não há contas.';
  // Entre duas pesquisas mostra-se a lista anterior, esbatida, até chegar a nova.
  const stale = current === null && previous !== null;
  const items = (current ?? previous)?.items ?? [];

  return (
    <>
      <PageHero title="Pessoas">
        Procura uma conta, vê o bilhete, o estado de estudante e os pagamentos dela. Cada abertura de dados de
        faturação fica no registo de ações.
      </PageHero>

      <section aria-labelledby="people-title" className="card">
        <h2 id="people-title" ref={title} tabIndex={-1} className={H2}>
          Contas
        </h2>

        <form
          role="search"
          aria-label="Pesquisar pessoas"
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
            ? 'Por nome, email, telemóvel ou referência de um pagamento. Podes juntar várias palavras: têm de aparecer todas.'
            : 'Pela referência de um pagamento. Os nomes, emails e telemóveis estão ocultos para o teu departamento.'}
        </p>
        <div className="tools" style={{ marginBottom: 12 }}>
          <label htmlFor={`${ids}-tier`} className="field">
            <span className={LABEL}>Bilhete</span>
            <select id={`${ids}-tier`} value={tier} onChange={(e) => setTier(e.target.value)} className={INPUT}>
              <option value="">Todos os bilhetes</option>
              {TIER_OPTIONS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={`${ids}-status`} className="field">
            <span className={LABEL}>Estado do bilhete</span>
            <select id={`${ids}-status`} value={status} onChange={(e) => setStatus(e.target.value)} className={INPUT}>
              <option value="">Todos os estados</option>
              {TICKET_STATUS_OPTIONS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={`${ids}-student`} className="field">
            <span className={LABEL}>Estudante</span>
            <select id={`${ids}-student`} value={student} onChange={(e) => setStudent(e.target.value)} className={INPUT}>
              <option value="">Todos</option>
              {STUDENT_OPTIONS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={refresh} className={BTN_SECONDARY}>
            Atualizar
          </button>
        </div>

        {loading && !stale && <LoadStatus state="loading" />}
        {current && current.error !== null && items.length === 0 && (
          <LoadStatus
            state="error"
            title={query ? 'Não foi possível pesquisar.' : 'Não foi possível carregar as pessoas.'}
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
                  {items.length === 1 ? '1 conta carregada' : `${items.length} contas carregadas`}
                  {current?.next != null && ', há mais antigas'}.
                </>
              )}
            </p>
            <PeopleTable
              people={items}
              empty={emptyText}
              onOpen={() => rememberScroll(profile.id)}
            />
            {moreError !== null && (
              <div style={{ marginTop: 12 }}>
                <StatusMessage kind="error" message={`Não foi possível carregar mais contas. ${adminLoadErrorMessage(moreError)}`} />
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
    </>
  );
}
