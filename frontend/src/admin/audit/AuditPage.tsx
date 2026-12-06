import { useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import { usePageMeta } from '../../utils/usePageMeta';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import LoadStatus from '../ui/LoadStatus';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, H2, HINT, INPUT, LABEL } from '../ui/styles';
import { useAdmin } from '../useAdmin';
import { useDebouncedValue } from '../useDebouncedValue';
import AuditTable from './AuditTable';
import { ACTION_LABELS, actionLabel } from './describeEntry';
import { useAuditFilterOptions } from './useAuditFilterOptions';
import { useAuditLog } from './useAuditLog';

/** Registo de ações: o que foi feito no painel (e pelos comandos da VPS). Só quem tem `audit.read`. */
export default function AuditPage() {
  usePageMeta('Registo de ações · Painel ENEI 2027', 'O que foi feito no painel de administração, por quem e quando.');
  const { profile } = useAdmin();
  const ids = useId();
  const [action, setAction] = useState('');
  const [actor, setActor] = useState('');
  // O que está escrito na caixa, e o que se pesquisa (a caixa depois de uma pausa na escrita).
  const [typed, setTyped] = useState('');
  const query = useDebouncedValue(typed.trim());
  const { current, previous, loading, version, moreBusy, moreError, loadMore, refresh } = useAuditLog({
    action: action || undefined,
    actorUserId: actor ? Number(actor) : undefined,
    query: query || undefined,
  });
  const { options, failed } = useAuditFilterOptions(version);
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

  // Do servidor: as ações que existem no registo e as pessoas que fizeram alguma coisa. Se falhar,
  // só as ações conhecidas (e nenhuma pessoa). A que está escolhida nunca desaparece do menu.
  const actions = [...new Set([...(options?.actions ?? Object.keys(ACTION_LABELS)), ...(action ? [action] : [])])].sort((a, b) =>
    actionLabel(a).localeCompare(actionLabel(b), 'pt'),
  );
  const actors = [...(options?.actors ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'pt') || a.id - b.id);
  const filtered = action !== '' || actor !== '';
  const emptyText = query
    ? `Nenhuma ação encontrada para «${query}»${filtered ? ' com estes filtros' : ''}.`
    : filtered
      ? 'Nenhuma ação com estes filtros.'
      : 'Ainda não há ações registadas.';
  // Entre duas pesquisas mostra-se a lista anterior, esbatida, até chegar a nova.
  const stale = current === null && previous !== null;
  const items = (current ?? previous)?.items ?? [];

  return (
    <>
      <PageHero title="Registo de ações">
        O que foi feito no painel e pelos comandos da VPS, da ação mais recente para a mais antiga. É só para ler: o registo
        não se altera.
      </PageHero>

      <section aria-labelledby="audit-title" className="card">
        <h2 id="audit-title" ref={title} tabIndex={-1} className={H2}>
          Ações
        </h2>

        <form
          role="search"
          aria-label="Pesquisar no registo"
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
              className={INPUT}
            />
          </label>
          {typed !== '' && (
            <button type="button" onClick={clearSearch} className={BTN_SECONDARY}>
              Limpar pesquisa
            </button>
          )}
        </form>
        <div className="tools" style={{ marginBottom: 12 }}>
          <label htmlFor={`${ids}-action`} className="field">
            <span className={LABEL}>Ação</span>
            <select id={`${ids}-action`} value={action} onChange={(e) => setAction(e.target.value)} className={INPUT}>
              <option value="">Todas as ações</option>
              {actions.map((code) => (
                <option key={code} value={code}>
                  {actionLabel(code)}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={`${ids}-actor`} className="field">
            <span className={LABEL}>Feito por</span>
            <select id={`${ids}-actor`} value={actor} onChange={(e) => setActor(e.target.value)} className={INPUT}>
              <option value="">Todas as pessoas</option>
              {actors.map(({ id, name }) => (
                <option key={id} value={String(id)}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={refresh} className={BTN_SECONDARY}>
            Atualizar
          </button>
        </div>
        {failed && (
          <p className={HINT} style={{ margin: '0 0 12px' }}>
            Não foi possível carregar a lista de pessoas e de ações do registo. Os filtros só oferecem as ações
            conhecidas; «Atualizar» tenta outra vez.
          </p>
        )}

        {loading && !stale && <LoadStatus state="loading" />}
        {current && current.error !== null && items.length === 0 && (
          <LoadStatus
            state="error"
            title={query ? 'Não foi possível pesquisar o registo.' : 'Não foi possível carregar o registo.'}
            message={adminLoadErrorMessage(current.error)}
            onRetry={refresh}
          />
        )}
        {current && current.error !== null && items.length > 0 && (
          <StatusMessage kind="error" message="Não foi possível atualizar o registo. O que está no ecrã pode estar desatualizado." />
        )}
        {(stale || (current && (current.error === null || items.length > 0))) && (
          <div aria-busy={stale} style={stale ? { opacity: 0.55 } : undefined}>
            <p role="status" className={HINT} style={{ margin: '0 0 8px' }}>
              {stale ? (
                'A atualizar a lista…'
              ) : (
                <>
                  {query && <>Resultados para «{query}»: </>}
                  {items.length === 1 ? '1 ação carregada' : `${items.length} ações carregadas`}
                  {current?.next != null && ', há mais antigas'}.
                </>
              )}
            </p>
            <AuditTable entries={items} empty={emptyText} />
            {moreError !== null && (
              <div style={{ marginTop: 12 }}>
                <StatusMessage kind="error" message={`Não foi possível carregar mais ações. ${adminLoadErrorMessage(moreError)}`} />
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
