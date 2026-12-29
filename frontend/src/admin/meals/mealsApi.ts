import { DIETARY_OPTIONS, type DietaryChoices } from '../../utils/dietary';
import { adminApi } from '../adminApi';
import { InvalidResponseError, boolean, isObject, number, optionalText, parseList, text } from '../parse';

/** Alguém com refeições que disse alguma coisa sobre o que come. */
export interface MealsPerson {
  userId: number;
  name: string;
  dietary: DietaryChoices;
}

export interface Meals {
  /** Todos os que têm um bilhete pago com refeições. */
  withMeals: number;
  /** Só quem indicou alguma coisa, por nome. */
  people: MealsPerson[];
}

const parseChoices = (raw: unknown): DietaryChoices => {
  if (!isObject(raw)) throw new InvalidResponseError('dietary');
  const chosen = Object.fromEntries(DIETARY_OPTIONS.map(({ key }) => [key, boolean(raw[key], key)]));
  return { ...(chosen as Omit<DietaryChoices, 'other'>), other: optionalText(raw.other, 'other') };
};

const parsePerson = (raw: unknown): MealsPerson => {
  if (!isObject(raw)) throw new InvalidResponseError('person');
  return { userId: number(raw.user_id, 'user_id'), name: text(raw.name, 'name'), dietary: parseChoices(raw.dietary) };
};

export async function getMeals(): Promise<Meals> {
  const raw = await adminApi.get<unknown>('/meals');
  if (!isObject(raw)) throw new InvalidResponseError('meals');
  return { withMeals: number(raw.with_meals, 'with_meals'), people: parseList(raw.people, parsePerson, 'people') };
}
