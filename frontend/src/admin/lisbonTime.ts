// O campo `datetime-local` não tem fuso: aqui é sempre hora de Lisboa. `new Date(valor)` leria o valor
// no fuso do computador, por isso a conversão faz-se à mão, nos dois sentidos.

const HOUR = 3_600_000;

const PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Lisbon',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** O instante escrito como o campo o quer: «2027-04-01T23:59», hora de Lisboa. */
export function toLisbonInput(date: Date): string {
  const part: Record<string, string> = {};
  for (const { type, value } of PARTS.formatToParts(date)) part[type] = value;
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}`;
}

/**
 * «2027-04-01T23:59» em Lisboa, com os `seconds` pedidos, como instante. `null` se o texto não for uma
 * data e hora que exista em Lisboa (na noite em que os relógios avançam há uma hora que não existe).
 * A hora que se repete em outubro lê-se como a primeira das duas.
 */
export function fromLisbonInput(value: string, seconds: number): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
  const wall = `${year}-${month}-${day}T${hour}:${minute}`;
  const asUtc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  // Lisboa só está em UTC+1 (verão) ou em UTC (inverno): serve o que, lido em Lisboa, dá o que se escreveu.
  for (const offset of [HOUR, 0]) {
    const instant = new Date(asUtc - offset);
    if (toLisbonInput(instant) === wall) return new Date(instant.getTime() + seconds * 1000);
  }
  return null;
}
