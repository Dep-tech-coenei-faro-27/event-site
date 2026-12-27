import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useBack, useRestoreScroll } from '../backLink';
import { dietarySummary } from '../../utils/dietary';
import { usePageMeta } from '../../utils/usePageMeta';
import { AdminError } from '../adminApi';
import { formatDateTime } from '../format';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import LoadStatus from '../ui/LoadStatus';
import OriginLink from '../ui/OriginLink';
import StatusMessage from '../ui/StatusMessage';
import { BADGE, BADGE_INFO, BADGE_WARN, BTN_SECONDARY, H2, HINT } from '../ui/styles';
import { useAdmin } from '../useAdmin';
import BillingCard from './BillingCard';
import EmailsCard from './EmailsCard';
import FixNameDialog from './FixNameDialog';
import OldItems from './OldItems';
import { fixName, type PersonDetail } from './peopleApi';
import { renameInView } from './peopleView';
import {
  formatEuros,
  isOldPayment,
  orDash,
  paymentStatusLabel,
  proofLabel,
  studentLabel,
  ticketStatusLabel,
  timelineLabel,
  tierLabel,
} from './peopleText';
import { paymentPath } from '../payments/paymentsText';
import { usePerson } from './usePerson';

const parseId = (raw: string | undefined): number | null => (raw && /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : null);

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </>
);

/** A modalidade de um pagamento e, quando são vários, quantos. */
const paymentTier = ({ tierName, quantity }: { tierName: string | null; quantity: number }): string =>
  `${tierName ?? '—'}${quantity > 1 ? ` × ${quantity}` : ''}`;

function shownName(person: PersonDetail): string {
  return person.contactHidden || !person.account.name ? `Conta n.º ${person.id}` : person.account.name;
}

/** A ficha de uma pessoa: conta, bilhete, estudante, pagamentos e cronologia. Só quem tem `people.search` chega aqui. */
export default function PersonPage() {
  const { profile, can } = useAdmin();
  const params = useParams();
  const id = parseId(params.id);
  const { state, reload, retry } = usePerson(id);
  const [fixing, setFixing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  usePageMeta('Pessoa · Painel ENEI 2027', 'A ficha de uma pessoa: conta, bilhete, estudante e pagamentos.');
  // O «voltar» leva ao sítio de onde se veio (a lista, ou o pagamento).
  const backTarget = useBack({ to: '/admin/pessoas', label: '← Voltar às pessoas' });
  useRestoreScroll(state.status === 'ready');

  if (!profile) return null;

  const back = (
    <p style={{ margin: '0 0 12px' }}>
      <Link to={backTarget.to} state={{ restore: true }} className="adm-link">
        {backTarget.label}
      </Link>
    </p>
  );

  if (state.status === 'loading') {
    return (
      <>
        <PageHero title="Pessoa" />
        <LoadStatus state="loading" />
      </>
    );
  }
  if (state.status === 'missing') {
    return (
      <>
        <PageHero title="Pessoa não encontrada" />
        <section className="card">
          {back}
          <p className="empty">Não existe nenhuma conta com este número.</p>
        </section>
      </>
    );
  }
  if (state.status === 'error') {
    return (
      <>
        <PageHero title="Pessoa" />
        <LoadStatus state="error" title="Não foi possível carregar a ficha." message={adminLoadErrorMessage(state.error)} onRetry={retry} />
      </>
    );
  }

  const { person } = state;
  const { account } = person;
  // Cada conta só tem um bilhete por cancelar (a base garante-o): é o ativo.
  const current = person.tickets.find((ticket) => ticket.status !== 'cancelled');
  const cancelled = person.tickets.filter((ticket) => ticket.status === 'cancelled');
  const livePayments = person.payments.filter((payment) => !isOldPayment(payment.status));
  const oldPayments = person.payments.filter((payment) => isOldPayment(payment.status));
  const name = shownName(person);
  const canFix = can('people.fix_name') && !person.contactHidden && account.name !== null;

  const submitName = async (newName: string) => {
    if (busy) return;
    setBusy(true);
    setDialogError(null);
    try {
      const changed = await fixName(person.id, newName);
      setFixing(false);
      if (changed) renameInView(person.id, newName);
      setProblem(null);
      setSuccess(changed ? 'Nome corrigido. Ficou no registo de ações.' : 'O nome já era esse. Não foi alterado nada.');
      reload();
      heading.current?.focus();
    } catch (error) {
      if (error instanceof AdminError && error.status === 404) {
        setFixing(false);
        setSuccess(null);
        setProblem(error.message);
        reload();
      } else if (error instanceof AdminError && error.status === 422) {
        setDialogError('Esse nome não é válido. Escreve o nome completo, sem sinais < nem >.');
      } else {
        setDialogError(error instanceof AdminError ? error.message : 'Não foi possível corrigir o nome. Tenta novamente.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHero title={name}>
        {person.contactHidden ? 'Os contactos desta conta estão ocultos para o teu departamento.' : (account.email ?? undefined)}
      </PageHero>

      <div className="contents">
        <StatusMessage kind="success" message={success} />
        <StatusMessage kind="error" message={problem} />
      </div>

      <section aria-labelledby="account-title" className="card">
        {back}
        <h2 id="account-title" ref={heading} tabIndex={-1} className={H2}>
          Conta
        </h2>
        {!account.isActive && (
          <p className="note bad" style={{ margin: '12px 0 0' }}>
            <strong>Conta desativada.</strong> A pessoa não consegue entrar no site.
          </p>
        )}
        <dl className="adm-facts" style={{ marginTop: 12 }}>
          <Fact label="Nome">{person.contactHidden ? <span className={HINT}>Oculto</span> : (account.name ?? '—')}</Fact>
          <Fact label="Email">
            {person.contactHidden ? (
              <span className={HINT}>Oculto</span>
            ) : (
              <span className="adm-inline">
                <span style={{ overflowWrap: 'anywhere' }}>{account.email ?? '—'}</span>
                {account.emailVerified ? <span className="badge b-ok">Confirmado</span> : <span className={BADGE_WARN}>Por confirmar</span>}
              </span>
            )}
          </Fact>
          <Fact label="Telemóvel">{person.contactHidden ? <span className={HINT}>Oculto</span> : (account.phone ?? '—')}</Fact>
          <Fact label="Conta criada">{orDash(account.createdAt)}</Fact>
          <Fact label="Termos aceites">
            {account.termsVersion ? `versão ${account.termsVersion}, ${orDash(account.termsAcceptedAt)}` : '—'}
          </Fact>
        </dl>
        {canFix && (
          <p style={{ margin: '14px 0 0' }}>
            <button
              type="button"
              onClick={() => {
                setDialogError(null);
                setFixing(true);
              }}
              className={BTN_SECONDARY}
            >
              Corrigir nome
            </button>
          </p>
        )}
      </section>

      {can('people.resend_email') && (
        <EmailsCard
          key={`emails-${person.id}`}
          personId={person.id}
          email={account.email}
          canVerify={account.isActive && !account.emailVerified}
          canTicket={current?.status === 'paid'}
          verificationAfter={person.resendVerificationAfter}
          ticketAfter={person.resendTicketAfter}
          onChanged={reload}
        />
      )}

      <section aria-labelledby="ticket-title" className="card">
        <h2 id="ticket-title" className={H2}>
          Bilhete
        </h2>
        {person.tickets.length === 0 ? (
          <p className="empty" style={{ marginTop: 12 }}>
            Esta pessoa ainda não tem bilhete.
          </p>
        ) : (
          <>
            {current ? (
              <dl className="adm-facts" style={{ marginTop: 12 }}>
                <Fact label="Modalidade">{tierLabel(current.tier)}</Fact>
                <Fact label="Estado">
                  <span className={current.status === 'paid' ? 'badge b-ok' : BADGE_WARN}>{ticketStatusLabel(current.status)}</span>
                </Fact>
                <Fact label="Pago em">{orDash(current.paidAt)}</Fact>
                <Fact label="Check-in">{current.checkedInAt ? orDash(current.checkedInAt) : 'Ainda não entrou'}</Fact>
                <Fact label="T-shirt">{current.shirtSize ?? '—'}</Fact>
                {current.dietary && <Fact label="Alimentação">{dietarySummary(current.dietary) || 'Nada indicado'}</Fact>}
              </dl>
            ) : (
              <p className="empty" style={{ marginTop: 12 }}>
                Sem bilhete ativo.
              </p>
            )}
            <OldItems label="Cancelados" count={cancelled.length}>
              <ul className="adm-old-lines">
                {cancelled.map((ticket) => (
                  <li key={ticket.id}>
                    {tierLabel(ticket.tier)} · {ticket.paidAt ? `pago em ${orDash(ticket.paidAt)}` : 'não chegou a ser pago'}
                    {ticket.checkedInAt && ` · entrou em ${orDash(ticket.checkedInAt)}`}
                  </li>
                ))}
              </ul>
            </OldItems>
          </>
        )}
      </section>

      <section aria-labelledby="student-title" className="card">
        <h2 id="student-title" className={H2}>
          Estudante
        </h2>
        <dl className="adm-facts" style={{ marginTop: 12 }}>
          <Fact label="Estado">
            {person.student.status === 'verified' ? <span className={BADGE_INFO}>{studentLabel(person.student.status)}</span> : studentLabel(person.student.status)}
          </Fact>
          <Fact label="Verificado em">{orDash(person.student.verifiedAt)}</Fact>
          <Fact label="Último comprovativo">
            {person.student.proof ? (
              <>
                {proofLabel(person.student.proof.status)}, enviado a {formatDateTime(person.student.proof.submittedAt)}
                {person.student.proof.decidedAt ? `, decidido a ${formatDateTime(person.student.proof.decidedAt)}` : ''}
              </>
            ) : (
              'Nenhum'
            )}
          </Fact>
        </dl>
      </section>

      <section aria-labelledby="payments-title" className="card">
        <h2 id="payments-title" className={H2}>
          Pagamentos
        </h2>
        {person.paymentsHidden ? (
          <p className="empty" style={{ marginTop: 12 }}>
            Os pagamentos só os vê quem tem acesso ao dinheiro (Tesoureiro). O estado do bilhete está em «Bilhete».
          </p>
        ) : person.payments.length === 0 ? (
          <p className="empty" style={{ marginTop: 12 }}>
            Nenhum pagamento.
          </p>
        ) : (
          <>
            {livePayments.length > 0 ? (
              <ul className="adm-list" style={{ marginTop: 12 }}>
                {livePayments.map((payment) => (
                  <li key={payment.reference}>
                    <dl className="adm-facts">
                      <Fact label="Referência">
                        <OriginLink to={paymentPath(payment.reference)} backLabel="← Voltar à pessoa" className="adm-link">
                          {payment.reference}
                        </OriginLink>
                      </Fact>
                      <Fact label="Modalidade">{paymentTier(payment)}</Fact>
                      <Fact label="Valor">{formatEuros(payment.amountCents)}</Fact>
                      <Fact label="Estado">
                        <span className={payment.status === 'confirmed' ? 'badge b-ok' : BADGE}>{paymentStatusLabel(payment.status)}</span>
                      </Fact>
                      {payment.discountCode && <Fact label="Código de desconto">{payment.discountCode}</Fact>}
                      <Fact label="Criado em">{formatDateTime(payment.createdAt)}</Fact>
                      <Fact label="Confirmado em">{orDash(payment.confirmedAt)}</Fact>
                    </dl>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty" style={{ marginTop: 12 }}>
                Sem pagamentos ativos.
              </p>
            )}
            <OldItems label="Anteriores" count={oldPayments.length}>
              <ul className="adm-old-lines">
                {oldPayments.map((payment) => (
                  <li key={payment.reference}>
                    <OriginLink to={paymentPath(payment.reference)} backLabel="← Voltar à pessoa" className="adm-link">
                      {payment.reference}
                    </OriginLink>
                    {' · '}
                    {paymentStatusLabel(payment.status)} · {paymentTier(payment)} · {formatEuros(payment.amountCents)} · {formatDateTime(payment.createdAt)}
                  </li>
                ))}
              </ul>
            </OldItems>
          </>
        )}
      </section>

      {can('billing.read') && <BillingCard key={`billing-${person.id}`} personId={person.id} oldReferences={oldPayments.map((payment) => payment.reference)} />}

      <section aria-labelledby="timeline-title" className="card">
        <h2 id="timeline-title" className={H2}>
          Cronologia
        </h2>
        {person.timeline.length === 0 ? (
          <p className="empty" style={{ marginTop: 12 }}>
            Ainda não há nada a mostrar.
          </p>
        ) : (
          <ol className="adm-timeline" style={{ marginTop: 12 }}>
            {person.timeline.map((entry, index) => (
              <li key={`${entry.kind}-${entry.at.getTime()}-${index}`}>
                <time dateTime={entry.at.toISOString()}>{formatDateTime(entry.at)}</time>
                <span>{timelineLabel(entry.kind)}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {fixing && account.name !== null && (
        <FixNameDialog
          currentName={account.name}
          busy={busy}
          error={dialogError}
          onConfirm={(newName) => void submitName(newName)}
          onCancel={() => setFixing(false)}
        />
      )}
    </>
  );
}
