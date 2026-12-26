// O que a lista das restrições conta e o resumo que se envia a quem prepara as refeições.
import { DIETARY_OPTIONS, dietarySummary, type DietaryChoices, type DietaryOption } from '../../utils/dietary';
import type { Meals, MealsPerson } from './mealsApi';

/** `null`: todos os que indicaram alguma coisa; `other`: quem escreveu uma alergia ou outra nota. */
export type MealsFilter = DietaryOption | 'other' | null;

export const FILTERS: readonly { key: MealsFilter; label: string }[] = [
  { key: null, label: 'Com restrições' },
  ...DIETARY_OPTIONS,
  { key: 'other', label: 'Alergias e outras' },
];

export const matches = (dietary: DietaryChoices, filter: MealsFilter) =>
  filter === null || (filter === 'other' ? dietary.other !== null : dietary[filter]);

/** Sem maiúsculas nem acentos, para «ines» encontrar «Inês». */
const plain = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export const filterPeople = (people: MealsPerson[], filter: MealsFilter, query: string) => {
  const wanted = plain(query.trim());
  return people.filter((person) => matches(person.dietary, filter) && plain(person.name).includes(wanted));
};

export interface KitchenSummary {
  /** Quem só marcou opções, agrupado por combinação («Vegano + sem glúten»). */
  regimes: { label: string; count: number }[];
  /** Quem escreveu alguma coisa, uma linha por pessoa e sem o nome. */
  notes: string[];
  none: number;
  total: number;
}

/** Cada pessoa conta uma só vez: ou num regime, ou numa nota, ou sem restrições. */
export function kitchenSummary({ withMeals, people }: Meals): KitchenSummary {
  const groups = new Map<string, { labels: string[]; order: string; count: number }>();
  const notes: string[] = [];
  for (const { dietary } of people) {
    if (dietary.other !== null) {
      notes.push(dietarySummary(dietary));
      continue;
    }
    const chosen = DIETARY_OPTIONS.flatMap((option, index) => (dietary[option.key] ? [{ ...option, index }] : []));
    const order = chosen.map(({ index }) => index).join('');
    const group = groups.get(order) ?? { labels: chosen.map(({ label }) => label), order, count: 0 };
    groups.set(order, { ...group, count: group.count + 1 });
  }
  // Os mais pedidos primeiro; no empate, os simples antes das combinações, pela ordem das opções.
  const regimes = [...groups.values()]
    .sort((a, b) => b.count - a.count || a.order.length - b.order.length || a.order.localeCompare(b.order))
    .map(({ labels, count }) => ({ label: labels.map((label, i) => (i ? label.toLowerCase() : label)).join(' + '), count }));
  // Por ordem alfabética, para a ordem das linhas não dizer de quem são.
  return { regimes, notes: notes.sort((a, b) => a.localeCompare(b, 'pt')), none: withMeals - people.length, total: withMeals };
}

/**
 * O resumo em texto, para copiar. Cada linha com o que alguém escreveu começa por «•»: colado numa
 * folha de cálculo, um texto começado por «=», «+» ou «-» não vira fórmula.
 */
export function summaryText({ regimes, notes, none, total }: KitchenSummary): string {
  const block = (title: string, lines: string[]) => (lines.length ? ['', title, ...lines.map((line) => `• ${line}`)] : []);
  return [
    'Refeições ENEI 2027',
    ...block('Regimes', regimes.map(({ label, count }) => `${label}: ${count}`)),
    ...block('Com alergias ou outras notas, uma a uma', notes),
    '',
    `Sem restrições: ${none}`,
    `Total: ${total}`,
  ].join('\n');
}
