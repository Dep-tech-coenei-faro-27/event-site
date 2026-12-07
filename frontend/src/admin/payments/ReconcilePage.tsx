import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AdminError } from '../adminApi';
import { retryAfterMessage } from '../../utils/RetryAfter';
import { usePageMeta } from '../../utils/usePageMeta';
import { formatDateTime } from '../format';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import { formatEuros } from '../people/peopleText';
import DataTable, { type Column } from '../ui/DataTable';
import LoadStatus from '../ui/LoadStatus';
import OriginLink from '../ui/OriginLink';
import StatusMessage from '../ui/StatusMessage';
import { BADGE_INFO, BADGE_WARN, BTN_PRIMARY, H2, HINT } from '../ui/styles';
import { useAdmin } from '../useAdmin';
import { paymentPath } from './paymentsText';
import {
  fetchLatestReconcile,
  InvalidResponseError,
  runReconcile,
  type ReconcileFinding,
  type ReconcileLatest,
  type ReconcileRun,
} from './reconcileApi';
import { describeFinding } from './reconcileText';

function failure(error: unknown): string {
  if (error instanceof InvalidResponseError) return 'A resposta do servidor não é a esperada. Tenta outra vez.';
  if (error instanceof AdminError) {
    if (error.status === 429) return retryAfterMessage(error.retryAfter, 'Já conferiste várias vezes esta hora.');
    return error.message;
  }
  return 'Não foi possível contactar o servidor. Tenta outra vez.';
}

type Loaded = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; data: ReconcileLatest };

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </>
);

/**
 * Conferir com o Stripe (`payments.reconcile`): compara o que o Stripe recebeu com o que o site contou.
 * Só lê: não muda nenhum pagamento nem fala em devolver dinheiro. O resultado fica guardado, por isso
 * abrir o ecrã nunca chama o Stripe; «Conferir agora» chama-o (e pede a palavra-passe).
 */
export default function ReconcilePage() {
  usePageMeta('Conferir com o Stripe · Painel ENEI 2027', 'Compara o que o Stripe recebeu com o que o site contou.');
  const { can } = useAdmin();
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchLatestReconcile(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setLoaded({ status: 'ready', data });
      },
      (failed: unknown) => {
        if (!controller.signal.aborted) setLoaded({ status: 'error', error: failed });
      },
    );
    return () => controller.abort();
  }, [version]);

  const run = useCallback(() => {
    setBusy(true);
    setError(null);
    setDone(null);
    runReconcile().then(
      (result) => {
        setBusy(false);
        setDone(result.problems === 0 ? 'Conferido: tudo bate.' : `Conferido: ${result.problems === 1 ? '1 pagamento não bate' : `${result.problems} pagamentos não batem`}.`);
        setVersion((v) => v + 1);
      },
      (failed: unknown) => {
        setBusy(false);
        setError(failure(failed));
      },
    );
  }, []);

  const canOpen = can('payments.read');

  if (loaded.status === 'loading') {
    return (
      <>
        <PageHero title="Conferir com o Stripe" />
        <LoadStatus state="loading" />
      </>
    );
  }
  if (loaded.status === 'error') {
    return (
      <>
        <PageHero title="Conferir com o Stripe" />
        <LoadStatus state="error" title="Não foi possível carregar a última conferência." message={adminLoadErrorMessage(loaded.error)} onRetry={() => { setLoaded({ status: 'loading' }); setVersion((v) => v + 1); }} />
      </>
    );
  }

  const { latest, previous } = loaded.data;
  const problems = latest?.findings.filter((f) => f.level === 'problem') ?? [];
  const infos = latest?.findings.filter((f) => f.level === 'info') ?? [];

  const columns: Column<ReconcileFinding>[] = [
    {
      header: 'Pagamento',
      rowHeader: true,
      cell: (f) =>
        canOpen && f.siteStatus !== '' ? (
          <OriginLink to={paymentPath(f.reference)} backLabel="← Voltar à conferência" className="adm-link adm-nowrap">
            {f.reference}
          </OriginLink>
        ) : (
          <span className="adm-nowrap" style={{ overflowWrap: 'anywhere' }}>
            {f.reference || f.paymentIntent}
          </span>
        ),
    },
    {
      header: 'O que se passa',
      cell: (f) => (
        <>
          {f.isNew && <span className={BADGE_WARN}>Novo</span>} {describeFinding(f)}
        </>
      ),
    },
  ];

  return (
    <>
      <PageHero title="Conferir com o Stripe">
        Compara o que o Stripe recebeu com o que o site contou como vendido. Só lê: não muda nenhum pagamento nem devolve dinheiro.
      </PageHero>

      <section aria-labelledby="reconcile-last-title" className="card">
        <p style={{ margin: '0 0 12px' }}>
          <Link to="/admin/pagamentos" className="adm-link">
            ← Voltar aos pagamentos
          </Link>
        </p>
        <h2 id="reconcile-last-title" className={H2}>
          Última conferência
        </h2>
        {latest === null ? (
          <p className="empty">Ainda ninguém conferiu. «Conferir agora» lê o Stripe e compara-o com o site.</p>
        ) : (
          <LastRun run={latest} />
        )}
        <div style={{ marginTop: 14 }}>
          <StatusMessage kind="success" message={done} />
          <StatusMessage kind="error" message={error} />
          <button type="button" className={BTN_PRIMARY} onClick={run} disabled={busy} aria-busy={busy}>
            {busy ? 'A conferir… (pode demorar alguns segundos)' : 'Conferir agora'}
          </button>
          <p className={HINT} style={{ margin: '8px 0 0' }}>
            Lê todos os pagamentos do Stripe, por isso pede a palavra-passe e só se pode fazer umas vezes por hora.
          </p>
        </div>
      </section>

      {latest !== null && (
        <section aria-labelledby="reconcile-problems-title" className="card">
          <h2 id="reconcile-problems-title" className={H2}>
            O que não bate
          </h2>
          {latest.comparedWith !== null && (
            <p className={HINT} style={{ margin: '8px 0 0' }}>
              {problems.filter((f) => f.isNew).length === 0
                ? `Nenhum problema novo desde a conferência de ${formatDateTime(latest.comparedWith)}.`
                : `${problems.filter((f) => f.isNew).length === 1 ? '1 problema novo' : `${problems.filter((f) => f.isNew).length} problemas novos`} desde a conferência de ${formatDateTime(latest.comparedWith)}.`}
            </p>
          )}
          <div style={{ marginTop: 12 }}>
            <DataTable caption="Pagamentos que não batem" columns={columns} rows={problems} rowKey={(f) => `${f.reference}-${f.paymentIntent}`} empty="Nada por resolver: o que o Stripe recebeu é o que o site contou." />
          </div>
          {latest.findingsLeftOut > 0 && (
            <p className={HINT} style={{ margin: '12px 0 0' }}>
              Há mais {latest.findingsLeftOut} {latest.findingsLeftOut === 1 ? 'caso' : 'casos'} que não cabem aqui; as contagens de cima estão completas.
            </p>
          )}
        </section>
      )}

      {infos.length > 0 && (
        <section aria-labelledby="reconcile-infos-title" className="card" style={{ opacity: 0.85 }}>
          <h2 id="reconcile-infos-title" className={H2}>
            Para ter em conta
          </h2>
          <p className={HINT} style={{ margin: '8px 0 12px' }}>
            Não são erros: pagamentos muito recentes, que o site ainda pode estar a apanhar, e coisas já esperadas.
          </p>
          <DataTable caption="Pagamentos a ter em conta" columns={columns} rows={infos} rowKey={(f) => `${f.reference}-${f.paymentIntent}`} empty="" />
        </section>
      )}

      {previous.length > 0 && (
        <section aria-labelledby="reconcile-previous-title" className="card">
          <h2 id="reconcile-previous-title" className={H2}>
            Conferências anteriores
          </h2>
          <ul className="adm-list" style={{ marginTop: 12 }}>
            {previous.map((r) => (
              <li key={r.id}>
                {formatDateTime(r.ranAt)}
                {r.ranBy ? `, por ${r.ranBy}` : ''}: {r.problems === 0 ? 'tudo bate' : r.problems === 1 ? '1 problema' : `${r.problems} problemas`}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function LastRun({ run }: { run: ReconcileRun }) {
  const { totals } = run;
  const difference = totals.stripeCents - totals.siteCents;
  return (
    <dl className="adm-facts" style={{ marginTop: 12 }}>
      <Fact label="Feita em">
        {formatDateTime(run.ranAt)}
        {run.ranBy ? `, por ${run.ranBy}` : ''}
      </Fact>
      <Fact label="Resultado">
        {run.problems === 0 ? (
          <span className="badge b-ok">Tudo bate</span>
        ) : (
          <span className="badge b-bad">{run.problems === 1 ? '1 pagamento não bate' : `${run.problems} pagamentos não batem`}</span>
        )}
        {run.infos > 0 && (
          <>
            {' '}
            <span className={BADGE_INFO}>{run.infos === 1 ? '1 a ter em conta' : `${run.infos} a ter em conta`}</span>
          </>
        )}
      </Fact>
      <Fact label="No Stripe">
        {totals.stripePaid === 1 ? '1 pagamento' : `${totals.stripePaid} pagamentos`}, {formatEuros(totals.stripeCents)} recebidos
        {totals.stripeRefundedCents > 0 && ` (${formatEuros(totals.stripeRefundedCents)} já reembolsados)`}
      </Fact>
      <Fact label="No site">
        {totals.siteCounted === 1 ? '1 pagamento' : `${totals.siteCounted} pagamentos`}, {formatEuros(totals.siteCents)} contados
      </Fact>
      <Fact label="Diferença">
        {difference === 0 ? 'Nenhuma' : `${formatEuros(Math.abs(difference))} ${difference > 0 ? 'a mais no Stripe' : 'a mais no site'}`}
      </Fact>
      {totals.otherPaid > 0 && (
        <Fact label="Fora da conta">
          {totals.otherPaid === 1 ? '1 pagamento' : `${totals.otherPaid} pagamentos`} de outros produtos da mesma conta do Stripe, que não entram.
        </Fact>
      )}
    </dl>
  );
}
