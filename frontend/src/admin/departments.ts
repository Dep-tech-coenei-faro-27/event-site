// Os departamentos com acesso ao painel, iguais ao `Department` do backend (um teste do backend
// compara as listas). Os nomes são os que aparecem nos ecrãs.
export const DEPARTMENTS = [
  'presidente',
  'tech',
  'tesoureiro',
  'comercial',
  'marketing',
  'logistica',
  'mesa',
] as const;

export type Department = (typeof DEPARTMENTS)[number];

export const DEPARTMENT_LABELS: Record<Department, string> = {
  presidente: 'Presidente',
  tech: 'Tech',
  tesoureiro: 'Tesoureiro',
  comercial: 'Comercial',
  marketing: 'Marketing',
  logistica: 'Logística',
  mesa: 'Mesa do evento',
};

const KNOWN: ReadonlySet<string> = new Set(DEPARTMENTS);

export const isDepartment = (value: unknown): value is Department =>
  typeof value === 'string' && KNOWN.has(value);

/** Quem tem tudo e é o único a dar e tirar acessos (um teste do backend compara com `FULL_ACCESS`). */
export const FULL_ACCESS_DEPARTMENTS: readonly Department[] = ['presidente', 'tech'];

/** O nome de um departamento; um que este frontend ainda não conhece aparece com o código. */
export const departmentLabel = (code: string): string => (isDepartment(code) ? DEPARTMENT_LABELS[code] : code);
