// Para confirmar a forma de uma resposta antes de a usar.
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

export const isOptionalText = (value: unknown): value is string | null => value === null || typeof value === "string";
