import { http } from "./http";

/** As opções que a pessoa marca, pela ordem do ecrã. */
export const DIETARY_OPTIONS = [
  { key: "vegetarian", label: "Vegetariano" },
  { key: "vegan", label: "Vegano" },
  { key: "gluten_free", label: "Sem glúten" },
  { key: "lactose_free", label: "Sem lactose" },
] as const;

export type DietaryOption = (typeof DIETARY_OPTIONS)[number]["key"];

export const DIETARY_OTHER_MAX_LENGTH = 200;

export type DietaryChoices = Record<DietaryOption, boolean> & { other: string | null };

/** O que o servidor diz sobre as restrições da própria pessoa. */
export interface Dietary {
  /** Tem um bilhete pago com refeições. */
  applies: boolean;
  can_change: boolean;
  change_until: string | null;
  preferences: DietaryChoices | null;
}

export const getDietary = (signal?: AbortSignal) => http<Dietary>("/users/me/dietary", { signal });

/** `consent` vai sempre: são dados de saúde e o servidor não os guarda sem ele. */
export const saveDietary = (choices: DietaryChoices) =>
  http<Dietary>("/users/me/dietary", { method: "PUT", body: { ...choices, consent: true } });

export const deleteDietary = () => http<null>("/users/me/dietary", { method: "DELETE" });
