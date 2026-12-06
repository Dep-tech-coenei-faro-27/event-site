import type { AccessRow } from '../accessApi';
import { FULL_ACCESS_DEPARTMENTS, departmentLabel, isDepartment } from '../departments';
import { formatDateTime } from '../format';
import DataTable, { type Column } from '../ui/DataTable';
import { BADGE, BADGE_INFO, BTN_DANGER, BTN_SMALL, HINT } from '../ui/styles';
import { groupAccess, type PersonAccess } from './groupAccess';

const SYSTEM = 'Comando da VPS ou migração';

/**
 * Quem tem acesso agora: uma linha por pessoa, com o departamento (ou os departamentos), quem o deu
 * e quando. Quem tem acesso total só mostra esse. Tirar acesso a si próprio não se oferece (o
 * servidor também o recusa). O que já foi tirado não está aqui: está no registo de ações.
 */
export default function AccessTable({
  rows,
  ownId,
  onRevoke,
}: {
  rows: AccessRow[];
  ownId: number;
  onRevoke: (row: AccessRow) => void;
}) {
  const columns: Column<PersonAccess>[] = [
    {
      header: 'Pessoa',
      rowHeader: true,
      cell: ({ user }) => (
        <>
          <strong className="adm-name">
            {user.name}
            {user.id === ownId && <span className={`${BADGE} ml-2 align-middle`}>Tu</span>}
          </strong>
          <span className="adm-sub">{user.email}</span>
        </>
      ),
    },
    {
      header: 'Acesso',
      cell: ({ user, shown }) => (
        <ul className="adm-list" style={{ gap: 12 }}>
          {shown.map((row) => (
            <li
              key={row.id}
              // Telemóvel: com um só acesso, o botão (ou, na tua linha, o aviso) sobe para o canto do cabeçalho da linha (ao lado do nome);
              // com vários, cada um fica no canto superior direito do seu acesso (ver `admin.css`).
              className={`flex items-start justify-between gap-3 md:flex-wrap md:items-center md:gap-x-4 md:gap-y-2${
                shown.length === 1 ? ' adm-corner' : ''
              }`}
            >
              <div className="min-w-0">
                <span className="block">
                  {departmentLabel(row.department)}
                  {isDepartment(row.department) && FULL_ACCESS_DEPARTMENTS.includes(row.department) && (
                    <span className={`${BADGE_INFO} ml-2`}>Acesso total</span>
                  )}
                </span>
                <span className={HINT}>
                  Dado por {row.grantedByName ?? SYSTEM} · {formatDateTime(row.grantedAt)}
                </span>
              </div>
              {user.id === ownId ? (
                <span className={`${HINT} adm-corner-note`}>Não podes mudar o teu acesso</span>
              ) : (
                <button
                  type="button"
                  onClick={() => onRevoke(row)}
                  // O nome acessível diz de quem é o botão (há um por linha).
                  aria-label={`Tirar acesso: ${departmentLabel(row.department)}, a ${row.user.name}`}
                  className={`${BTN_DANGER} ${BTN_SMALL} flex-none`}
                >
                  Tirar acesso
                </button>
              )}
            </li>
          ))}
        </ul>
      ),
    },
  ];

  return (
    <DataTable
      caption="Quem tem acesso ao painel"
      columns={columns}
      rows={groupAccess(rows)}
      rowKey={(person) => person.user.id}
      empty="Ninguém tem acesso."
    />
  );
}
