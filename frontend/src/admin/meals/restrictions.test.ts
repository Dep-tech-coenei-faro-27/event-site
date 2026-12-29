import { describe, expect, it } from 'vitest';
import type { MealsPerson } from './mealsApi';
import { kitchenSummary } from './restrictions';

const who = (userId: number, said: Partial<MealsPerson['dietary']>): MealsPerson => ({
  userId,
  name: `Pessoa ${userId}`,
  dietary: { vegetarian: false, vegan: false, gluten_free: false, lactose_free: false, other: null, ...said },
});

describe('kitchenSummary', () => {
  it('conta cada pessoa uma vez, os regimes mais pedidos primeiro e as notas por ordem alfabética', () => {
    const summary = kitchenSummary({
      withMeals: 9,
      people: [
        who(1, { vegetarian: true, lactose_free: true }),
        who(2, { vegan: true, gluten_free: true }),
        who(3, { vegan: true }),
        who(4, { lactose_free: true }),
        who(5, { lactose_free: true }),
        who(6, { other: 'Marisco' }),
        who(7, { vegetarian: true, other: 'Amendoins' }),
      ],
    });

    expect(summary).toEqual({
      regimes: [
        { label: 'Sem lactose', count: 2 },
        { label: 'Vegano', count: 1 },
        { label: 'Vegetariano + sem lactose', count: 1 },
        { label: 'Vegano + sem glúten', count: 1 },
      ],
      notes: ['Marisco', 'Vegetariano · Amendoins'],
      none: 2,
      total: 9,
    });
  });
});
