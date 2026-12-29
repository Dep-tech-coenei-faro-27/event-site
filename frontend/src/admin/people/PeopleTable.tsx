import { Link } from 'react-router-dom';
import { formatDateTime } from '../format';
import DataTable, { type Column } from '../ui/DataTable';
import { BADGE, BADGE_INFO, BADGE_WARN, HINT } from '../ui/styles';
import type { PersonRow } from './peopleApi';
import { studentLabel, ticketStatusLabel, tierLabel } from './peopleText';
import { personPath } from '../routes';

const STATUS_BADGE: Record<string, string> = { paid: 'badge b-ok', pending: BADGE_WARN, cancelled: 'badge b-bad' };

/** Cada pessoa leva à sua ficha. No telemóvel cada linha é um cartão. */
export default function PeopleTable({ people, empty, onOpen }: { people: PersonRow[]; empty: string; onOpen?: () => void }) {
  const columns: Column<PersonRow>[] = [
    {
      header: 'Pessoa',
      rowHeader: true,
      cell: (person) => (
        <>
          <Link to={personPath(person.id)} onClick={onOpen} className="adm-name adm-link" style={{ overflowWrap: 'anywhere' }}>
            {person.contactHidden ? `Conta n.º ${person.id}` : (person.name ?? `Conta n.º ${person.id}`)}
          </Link>
          {person.contactHidden ? (
            <span className="adm-sub">Contactos ocultos para o teu departamento</span>
          ) : (
            person.email && <span className="adm-sub" style={{ overflowWrap: 'anywhere' }}>{person.email}</span>
          )}
          {!person.emailVerified && <span className={`${BADGE_WARN} mt-1`}>Email por confirmar</span>}
          {!person.isActive && <span className={`${BADGE} mt-1`}>Conta desativada</span>}
        </>
      ),
    },
    {
      header: 'Bilhete',
      cell: (person) =>
        person.ticketStatus === null ? (
          <span className={HINT}>Sem bilhete</span>
        ) : (
          <span className="adm-inline">
            <span>{tierLabel(person.ticketTier)}</span>
            <span className={STATUS_BADGE[person.ticketStatus] ?? BADGE}>{ticketStatusLabel(person.ticketStatus)}</span>
          </span>
        ),
    },
    {
      header: 'Estudante',
      cell: (person) =>
        person.studentStatus === 'verified' ? (
          <span className={BADGE_INFO}>{studentLabel(person.studentStatus)}</span>
        ) : person.studentStatus === 'none' || person.studentStatus === 'pending' ? (
          <span className={HINT}>—</span>
        ) : (
          <span>{studentLabel(person.studentStatus)}</span>
        ),
    },
    { header: 'Desde', cell: (person) => <span className="adm-nowrap">{person.createdAt ? formatDateTime(person.createdAt) : '—'}</span>,
    },
  ];
  return <DataTable caption="Pessoas" columns={columns} rows={people} rowKey={(person) => person.id} empty={empty} compact className="people" />;
}
