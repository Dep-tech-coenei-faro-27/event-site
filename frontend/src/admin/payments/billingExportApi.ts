import { adminApi } from '../adminApi';
import type { Download } from '../../utils/http';

export interface BillingExportResult {
  filename: string;
  rows: number | null;
}

/** Hoje, no calendário de Lisboa, como `AAAA-MM-DD` (o que um campo de data entende). */
export const todayInLisbon = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** `AAAA-MM-DD` → `DD/MM/AAAA`. */
export const toPortugueseDate = (iso: string): string => iso.split('-').reverse().join('/');

/**
 * `DD/MM/AAAA` (também com `-` ou `.`, e dia ou mês sem zero à esquerda) → `AAAA-MM-DD`; `null` se não for um dia
 * que existe (31/02/2026, 7/12/26, texto…).
 */
export function parsePortugueseDate(text: string): string | null {
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text.trim());
  if (!match) return null;
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const real = new Date(Date.UTC(year, month - 1, day));
  if (real.getUTCFullYear() !== year || real.getUTCMonth() !== month - 1 || real.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Entrega o ficheiro ao browser: cria uma ligação temporária, «carrega» nela e deita-a fora. */
function save({ blob, filename }: Download) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Descarrega o CSV dos pagamentos pagos entre duas datas (`billing.export`): nome, email, telefone, morada e NIF.
 * Pede a palavra-passe outra vez se já passaram 5 minutos (o diálogo é o de `adminApi`). A exportação fica no registo.
 */
export const exportBilling = (from: string, to: string) =>
  adminApi.download('/billing/export', { from, to }).then((file): BillingExportResult => {
    save(file);
    return { filename: file.filename, rows: file.rows };
  });
