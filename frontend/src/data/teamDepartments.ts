/**
 * Os departamentos da página da equipa. São fixos: no painel só se muda a ordem dos blocos na página.
 * A ordem daqui é a de partida.
 */
export const TEAM_DEPARTMENTS = [
  {
    id: "direcao",
    label: "Direção",
    eyebrow: "Direção",
    title: "Coordenação do encontro",
    description: "Estratégia, gestão e representação do ENEI 2027.",
  },
  {
    id: "marketing",
    label: "Marketing",
    eyebrow: "Marketing",
    title: "Marca e comunicação",
    description: "Conteúdos, identidade e comunicação do encontro.",
  },
  {
    id: "atividades",
    label: "Atividades",
    eyebrow: "Atividades",
    title: "Programa e experiências",
    description: "Conteúdo, comunidade e momentos que dão vida ao evento.",
  },
  {
    id: "tecnologia",
    label: "Tecnologia",
    eyebrow: "Tecnologia",
    title: "Plataforma e infraestrutura",
    description: "Produto digital, sistemas e experiência tecnológica.",
  },
  {
    id: "comercial",
    label: "Comercial",
    eyebrow: "Comercial",
    title: "Parcerias e relações",
    description: "Patrocínios e ligação ao ecossistema empresarial.",
  },
  {
    id: "logistica",
    label: "Logística",
    eyebrow: "Logística",
    title: "Recinto e operação",
    description: "Acolhimento, mobilidade e execução no terreno.",
  },
] as const;

export type TeamDepartmentId = (typeof TEAM_DEPARTMENTS)[number]["id"];

export const isTeamDepartment = (value: unknown): value is TeamDepartmentId =>
  TEAM_DEPARTMENTS.some((department) => department.id === value);

/** O nome do departamento; o que não se conhece fica como veio. */
export const teamDepartmentLabel = (id: string): string =>
  TEAM_DEPARTMENTS.find((department) => department.id === id)?.label ?? id;

/** Os ids pela ordem dada, cada um uma vez; os que faltarem vão para o fim. */
export function completeOrder(ids: readonly unknown[]): TeamDepartmentId[] {
  const known = [...new Set(ids.filter(isTeamDepartment))];
  return [...known, ...TEAM_DEPARTMENTS.map((d) => d.id).filter((id) => !known.includes(id))];
}
