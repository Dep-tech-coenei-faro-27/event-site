import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useBack, useRestoreScroll } from '../backLink';
import { usePageMeta } from '../../utils/usePageMeta';
import { formatDateTime } from '../format';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import { formatEuros, orDash } from '../people/peopleText';
import LoadStatus from '../ui/LoadStatus';
import StatusMessage from '../ui/StatusMessage';
import OriginLink from '../ui/OriginLink';
import { BADGE_WARN, H2 } from '../ui/styles';
import { useAdmin } from '../useAdmin';
import CancelTicketCard from './CancelTicketCard';
import PartialRefundCard, { type PartialRefundNotice } from './PartialRefundCard';
import RefundCard from './RefundCard';
import RefundHistoryCard from './RefundHistoryCard';
import SyncCard from './SyncCard';
import { isRefundable, isSyncable, paymentStatusLabel, paymentTicketLabel, personLabel, providerLabel, statusBadge } from './paymentsText';
import { usePayment } from './usePayment';
import { personPath } from '../routes';

/** As referências do site: `ENEI-` e dez letras ou números. Qualquer outra coisa nem se pede ao servidor. */
const parseReference = (raw: string | undefined): string | null => (raw && /^[A-Za-z0-9-]{1,15}$/.test(raw) ? raw : null);

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </>
);

/** A página de um pagamento. Só quem tem `payments.read` chega aqui. Só leitura, e nunca NIF nem morada. */
export default function PaymentPage() {
  const { profile, can } = useAdmin();
  const params = useParams();
  const reference = parseReference(params.reference);
  const { state, retry, reload } = usePayment(reference);
  // O resultado de uma ação vive aqui: o cartão que a fez pode desaparecer quando o estado muda.
  const [notice, setNotice] = useState<PartialRefundNotice | null>(null);
  usePageMeta('Pagamento · Painel ENEI 2027', 'A página de um pagamento: valor, estado, bilhete e pessoa.');
  // O «voltar» leva ao sítio de onde se veio (a lista, ou a ficha da pessoa).
  const backTarget = useBack({ to: '/admin/pagamentos', label: '← Voltar aos pagamentos' });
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
        <PageHero title="Pagamento" />
        <LoadStatus state="loading" />
      </>
    );
  }
  if (state.status === 'missing') {
    return (
      <>
        <PageHero title="Pagamento não encontrado" />
        <section className="card">
          {back}
          <p className="empty">Não existe nenhum pagamento com esta referência.</p>
        </section>
      </>
    );
  }
  if (state.status === 'error') {
    return (
      <>
        <PageHero title="Pagamento" />
        <LoadStatus state="error" title="Não foi possível carregar o pagamento." message={adminLoadErrorMessage(state.error)} onRetry={retry} />
      </>
    );
  }

  const { payment } = state;
  const person = personLabel(payment);

  return (
    <>
      <PageHero title={payment.reference}>{formatEuros(payment.amountCents)}</PageHero>

      <StatusMessage kind={notice?.kind ?? 'success'} message={notice?.text ?? null} />

      <section aria-labelledby="payment-title" className="card">
        {back}
        <h2 id="payment-title" className={H2}>
          Pagamento
        </h2>
        <dl className="adm-facts" style={{ marginTop: 12 }}>
          <Fact label="Estado">
            <span className="adm-inline">
              <span className={statusBadge(payment.status)}>{paymentStatusLabel(payment.status)}</span>
              {payment.overdue && <span className={BADGE_WARN}>Preso: passou o prazo</span>}
            </span>
          </Fact>
          <Fact label="Valor">{formatEuros(payment.amountCents)}</Fact>
          <Fact label="Modalidade">
            {payment.tierName ?? '—'}
            {payment.quantity > 1 ? ` × ${payment.quantity}` : ''}
          </Fact>
          {payment.discountCode && <Fact label="Código de desconto">{payment.discountCode}</Fact>}
          <Fact label="Criado em">{formatDateTime(payment.createdAt)}</Fact>
          <Fact label="Confirmado em">{orDash(payment.confirmedAt)}</Fact>
          <Fact label="Prazo">{formatDateTime(payment.expiresAt)}</Fact>
        </dl>
      </section>

      {can('payments.reconcile') && isSyncable(payment) && (
        <SyncCard
          payment={payment}
          onDone={(result) => {
            setNotice(result);
            reload();
          }}
        />
      )}

      {can('payments.refund') && isRefundable(payment.status) && <RefundCard payment={payment} onDone={reload} />}

      {can('payments.refund') && can('tickets.cancel') && payment.status === 'confirmed' && payment.ticketStatus === 'paid' && (
        <PartialRefundCard
          payment={payment}
          onDone={(result) => {
            setNotice(result);
            reload();
          }}
        />
      )}

      {payment.refunds.length > 0 && (
        <RefundHistoryCard payment={payment} canResume={can('payments.refund') && can('tickets.cancel')} onDone={reload} />
      )}

      <section aria-labelledby="payment-provider-title" className="card">
        <h2 id="payment-provider-title" className={H2}>
          Fornecedor
        </h2>
        <dl className="adm-facts" style={{ marginTop: 12 }}>
          <Fact label="Fornecedor">{providerLabel(payment.provider)}</Fact>
          <Fact label="Referência no fornecedor">
            {payment.providerReference ? <span style={{ overflowWrap: 'anywhere' }}>{payment.providerReference}</span> : '—'}
          </Fact>
        </dl>
      </section>

      <section aria-labelledby="payment-person-title" className="card">
        <h2 id="payment-person-title" className={H2}>
          Pessoa e bilhete
        </h2>
        <dl className="adm-facts" style={{ marginTop: 12 }}>
          <Fact label="Pessoa">
            {payment.personLinked ? (
              <OriginLink
                to={personPath(payment.personId)}
                backLabel="← Voltar ao pagamento"
                className="adm-link"
                style={{ overflowWrap: 'anywhere' }}
              >
                {person}
              </OriginLink>
            ) : (
              person
            )}
          </Fact>
          <Fact label="Bilhete">{paymentTicketLabel(payment.ticketStatus)}</Fact>
        </dl>
      </section>

      {can('tickets.cancel') && payment.status === 'confirmed' && payment.ticketStatus === 'paid' && (
        <CancelTicketCard payment={payment} onDone={reload} />
      )}
    </>
  );
}
