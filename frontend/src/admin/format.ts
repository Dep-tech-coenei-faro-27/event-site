// Datas e horas do painel: sempre na hora de Lisboa, qualquer que seja o fuso do computador
// ou do telemóvel (a equipa está em Faro e o evento também).
const LISBON = 'Europe/Lisbon';

const DATE_TIME = new Intl.DateTimeFormat('pt-PT', {
  timeZone: LISBON,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const TIME = new Intl.DateTimeFormat('pt-PT', { timeZone: LISBON, hour: '2-digit', minute: '2-digit' });

const parse = (value: string | Date): Date | null => {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** «05/12/2026, 21:51», ou «—» se o valor não for uma data. */
export function formatDateTime(value: string | Date): string {
  const date = parse(value);
  return date ? DATE_TIME.format(date) : '—';
}

/** «21:51», ou «—» se o valor não for uma data. */
export function formatTime(value: string | Date): string {
  const date = parse(value);
  return date ? TIME.format(date) : '—';
}
