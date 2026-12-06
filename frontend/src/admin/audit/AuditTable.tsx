import { formatDateTime } from '../format';
import DataTable, { type Column } from '../ui/DataTable';
import type { AuditEntry } from './auditApi';
import { describeEntry } from './describeEntry';

/**
 * O registo, uma linha por ação: quando, quem e o que foi feito numa frase (nunca JSON). Os comandos
 * da VPS aparecem como «Comando da VPS», sem nome de pessoa, com quem o correu quando se sabe.
 */
export default function AuditTable({ entries, empty }: { entries: AuditEntry[]; empty: string }) {
  const columns: Column<AuditEntry>[] = [
    {
      header: 'Quando',
      rowHeader: true,
      cell: (entry) => <span style={{ whiteSpace: 'nowrap' }}>{formatDateTime(entry.at)}</span>,
    },
    {
      header: 'Quem',
      cell: (entry) => {
        const { who, whoHint } = describeEntry(entry);
        return (
          <>
            <span className="adm-name">{who}</span>
            {whoHint && <span className="adm-sub">{whoHint}</span>}
          </>
        );
      },
    },
    {
      header: 'O que foi feito',
      cell: (entry) => {
        const { what, note } = describeEntry(entry);
        return (
          <>
            <span style={{ display: 'block', overflowWrap: 'anywhere' }}>{what}</span>
            {note && <span className="adm-sub">{note}</span>}
          </>
        );
      },
    },
  ];

  return <DataTable caption="Registo de ações" columns={columns} rows={entries} rowKey={(entry) => entry.id} empty={empty} compact />;
}
