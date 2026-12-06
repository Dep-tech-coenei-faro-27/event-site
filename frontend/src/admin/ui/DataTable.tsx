import type { ReactNode } from 'react';

export interface Column<T> {
  header: string;
  cell: (row: T) => ReactNode;
  /** Esta coluna é o cabeçalho da linha (o nome da pessoa): o leitor de ecrã diz de quem é cada célula. */
  rowHeader?: boolean;
}

/**
 * Tabela simples e acessível: legenda para leitores de ecrã, cabeçalhos de coluna e de linha
 * corretos. A partir de 768 px é uma tabela normal (deslizante na horizontal se for preciso); nos
 * ecrãs estreitos cada linha passa a um cartão, com o nome da coluna antes de cada valor, para não
 * espremer cinco colunas em 390 px (o CSS está em `admin.css`). Os papéis ARIA estão escritos de propósito: com `display: block`
 * alguns navegadores perdem a semântica de tabela, e assim o leitor de ecrã continua a ler uma tabela.
 */
export default function DataTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  empty,
  compact = false,
  className,
}: {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  empty: string;
  /** No telemóvel, o nome da coluna fica ao lado do valor (e não em cima): linhas mais baixas, para listas compridas. */
  compact?: boolean;
  /** Uma classe a mais para o CSS de uma lista em concreto (ver `admin.css`). */
  className?: string;
}) {
  if (rows.length === 0) return <p className="empty">{empty}</p>;
  return (
    <div className={[compact ? 'tablewrap compact' : 'tablewrap', className].filter(Boolean).join(' ')}>
      <table role="table">
        <caption className="sr-only">{caption}</caption>
        <thead role="rowgroup">
          <tr role="row">
            {columns.map((column) => (
              <th key={column.header} role="columnheader" scope="col">
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <tr key={rowKey(row)} role="row">
              {columns.map((column) =>
                column.rowHeader ? (
                  <th key={column.header} role="rowheader" scope="row">
                    {column.cell(row)}
                  </th>
                ) : (
                  <td key={column.header} role="cell" data-label={column.header}>
                    {column.cell(row)}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
