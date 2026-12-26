// Ajudas para validar as respostas do servidor: o que não tem a forma combinada é um erro,
// nunca dados a meio no ecrã.

/** A resposta do servidor não tem a forma combinada: mostra-se um erro, nunca dados a meio. */
export class InvalidResponseError extends Error {
  constructor(what: string) {
    super(`invalid ${what}`);
    this.name = 'InvalidResponseError';
  }
}

export type Raw = Record<string, unknown>;

export const isObject = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const text = (value: unknown, what: string): string => {
  if (typeof value !== 'string') throw new InvalidResponseError(what);
  return value;
};

export const optionalText = (value: unknown, what: string): string | null =>
  value == null ? null : text(value, what);

export const date = (value: unknown, what: string): Date => {
  const parsed = new Date(text(value, what));
  if (Number.isNaN(parsed.getTime())) throw new InvalidResponseError(what);
  return parsed;
};

export function parseList<T>(raw: unknown, parse: (item: unknown) => T, what: string): T[] {
  if (!Array.isArray(raw)) throw new InvalidResponseError(what);
  return raw.map(parse);
}

export const number = (value: unknown, what: string): number => {
  if (typeof value !== 'number') throw new InvalidResponseError(what);
  return value;
};

export const boolean = (value: unknown, what: string): boolean => {
  if (typeof value !== 'boolean') throw new InvalidResponseError(what);
  return value;
};

/** A chave de uma das opções da página. */
export const oneOf = <K extends string>(options: readonly { key: K }[], value: unknown, what: string): K => {
  const found = options.find((option) => option.key === value);
  if (!found) throw new InvalidResponseError(what);
  return found.key;
};
