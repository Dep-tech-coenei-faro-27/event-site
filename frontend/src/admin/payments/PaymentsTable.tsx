import { Link } from 'react-router-dom';
import { formatDateTime } from '../format';
import { formatEuros } from '../people/peopleText';
import DataTable, { type Column } from '../ui/DataTable';
import { BADGE_WARN } from '../ui/styles';
import type { PaymentRow } from './paymentsApi';
import { paymentPath, paymentStatusLabel, personLabel, statusBadge } from './paymentsText';

/** Cada pagamento leva à sua página. No telemóvel cada linha é um cartão. */
export default function PaymentsTable({ payments, empty, onOpen }: { payments: PaymentRow[]; empty: string; onOpen?: () => void }) {
  const columns: Column<PaymentRow>[] = [
    {
      header: 'Referência',
      rowHeader: true,
      cell: (payment) => (
        <Link to={paymentPath(payment.reference)} onClick={onOpen} className="adm-name adm-link" style={{ whiteSpace: 'nowrap' }}>
          {payment.reference}
        </Link>
      ),
    },
    {
      header: 'Pessoa',
      cell: (payment) => (
        <>
          <span style={{ overflowWrap: 'anywhere' }}>{personLabel(payment)}</span>
          <span className="adm-sub">
            {payment.tierName ?? '—'}
            {payment.quantity > 1 ? ` × ${payment.quantity}` : ''}
          </span>
        </>
      ),
    },
    { header: 'Valor', cell: (payment) => <span className="adm-nowrap">{formatEuros(payment.amountCents)}</span> },
    {
      header: 'Estado',
      cell: (payment) => (
        <span className="adm-inline">
          <span className={statusBadge(payment.status)}>{paymentStatusLabel(payment.status)}</span>
          {payment.overdue && <span className={BADGE_WARN}>Preso</span>}
        </span>
      ),
    },
    { header: 'Criado em', cell: (payment) => formatDateTime(payment.createdAt) },
  ];
  return <DataTable caption="Pagamentos" columns={columns} rows={payments} rowKey={(payment) => payment.reference} empty={empty} compact className="payments" />;
}
