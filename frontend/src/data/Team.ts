import { TEAM_DEPARTMENTS, completeOrder, isTeamDepartment, type TeamDepartmentId } from "./teamDepartments";

/** `photo`: o endereço da fotografia; sem ele a página mostra a mascote. */
export type Member = { name: string; role?: string; photo?: string };

export type Department = {
  id: TeamDepartmentId;
  eyebrow: string;
  title: string;
  description: string;
  /** Nome do departamento, usado na legenda "Cargo · Departamento" */
  label: string;
  members: Member[];
};

const photos = import.meta.glob("../assets/team/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

const dir = (name: string, photo: string, role?: string): Member => ({
  name,
  photo: photos[`../assets/team/${photo}.webp`],
  role,
});

const BUILT_IN_MEMBERS: Record<TeamDepartmentId, Member[]> = {
  direcao: [
    dir("David Gonçalves", "david-goncalves", "Presidente"),
    { name: "Diogo Almeida", role: "Vice-Presidente" },
    dir("David Rodrigues", "david-rodrigues", "Tesoureiro"),
    dir("Afonso Bitoque", "afonso-bitoque", "Administrador"),
    { name: "Raquel Nunes", role: "Coordenadora LEI" },
    dir("Afonso", "afonso", "Coordenador LESTI"),
    dir("Rian Sabarense", "ryan", "Coordenador EEC"),
    { name: "David Silvestre", role: "Secretário" },
    { name: "Carolina Pires", role: "Secretária" },
  ],
  marketing: [
    { name: "Hugo Pinto" },
    dir("João Pedro", "joao"),
    { name: "Inês Campelo" },
    { name: "Afonso Amador" },
    { name: "Bruno Horta" },
  ],
  atividades: [
    { name: "Leonardo Cantachini", role: "Diretor" },
    { name: "Afonso Francisco" },
    { name: "Simão Reis" },
    { name: "Rodrigo Silva" },
    dir("Rodrigo Linhas", "rodrigo-linhas"),
    dir("Gonçalo Santinho", "goncalo-santinho"),
    dir("Pedro Salgueiro", "pedro-salgueiro"),
  ],
  tecnologia: [
    dir("Francisco Melo", "francisco-melo", "Diretor"),
    dir("Martim Neves", "martim-neves"),
    dir("Diogo Carvalho", "diogo-carvalho"),
    dir("Leo Souza", "leo-souza"),
    dir("Guilherme Guerreiro", "guilherme-guerreiro"),
    dir("Miguel Alvito", "miguel-alvito"),
    { name: "Gabriel Vaz" },
    dir("Alexandre Guerreiro", "alexandre-guerreiro"),
    dir("Diogo Almeida", "diogo-almeida2"),
  ],
  comercial: [
    { name: "Mohammed Rohaim", role: "Diretor" },
    dir("Matilde Saldanha", "matilde-saldanha"),
    { name: "Duarte Cunha" },
    { name: "Tarsila Krigger" },
  ],
  logistica: [
    { name: "Ricardo Vicente" },
    dir("João Batista", "joao-baptista"),
    dir("Francisco Afonso", "francisco-afonso"),
    dir("Tiago Lino", "tiago-lino"),
    { name: "Lara" },
    { name: "Rafael Simão" },
    { name: "Guilherme Bacoco" },
    dir("Beatriz Mateia", "beatriz-mateia"),
    dir("Bárbara Pereira", "barbara-pereira", "Diretora"),
    dir("Bruno Brás", "bruno-bras"),
  ],
};

/**
 * A cópia que vai no site, para a página nunca ficar vazia se a API falhar. A equipa que vale é a do painel
 * (`GET /api/content/equipa`).
 */
export const departments: Department[] = TEAM_DEPARTMENTS.map((department) => ({
  ...department,
  members: BUILT_IN_MEMBERS[department.id],
}));

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isOptionalText = (value: unknown): value is string | null => value === null || typeof value === "string";

/**
 * A resposta do servidor, pela ordem da página, ou `null` se não tem a forma combinada.
 * Um departamento sem ninguém não aparece.
 */
export function parseTeam(raw: unknown): Department[] | null {
  if (!isObject(raw) || !Array.isArray(raw.departments) || !Array.isArray(raw.members)) return null;
  const members = new Map<TeamDepartmentId, Member[]>();
  for (const item of raw.members as unknown[]) {
    if (!isObject(item)) return null;
    const { name, role, department, image_url: photo } = item;
    if (typeof name !== "string" || !isOptionalText(role) || !isOptionalText(photo) || !isTeamDepartment(department)) {
      return null;
    }
    const list = members.get(department) ?? [];
    list.push({ name, role: role ?? undefined, photo: photo ?? undefined });
    members.set(department, list);
  }
  return completeOrder(raw.departments as unknown[]).flatMap((id) => {
    const list = members.get(id);
    const department = TEAM_DEPARTMENTS.find((item) => item.id === id);
    return list && department ? [{ ...department, members: list }] : [];
  });
}
