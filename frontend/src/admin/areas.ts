import type { Permission } from './permissions';

/**
 * As áreas do painel. A pessoa vê uma área se tiver QUALQUER uma das permissões da lista; o menu
 * só mostra as que já têm página (`path`), o início mostra todas e diz «Em breve» nas que faltam.
 * Quando um passo cria uma página, põe-se aqui o `path` e passa a aparecer no menu. Numa área com
 * página, cada permissão da lista tem de a abrir: é a que o `RequirePermission` da rota pede.
 */
export interface AdminArea {
  id: string;
  label: string;
  description: string;
  anyOf: readonly Permission[];
  /** A página da área, ou `null` enquanto não existe. */
  path: string | null;
}

export const AREAS: readonly AdminArea[] = [
  {
    id: 'overview',
    label: 'Visão geral',
    description: 'Os números da venda e dos lugares.',
    anyOf: ['overview.full', 'stats.read', 'seats.read'],
    path: null,
  },
  {
    id: 'people',
    label: 'Pessoas e bilhetes',
    description: 'Procurar pessoas e ver ou corrigir bilhetes.',
    anyOf: ['people.search'],
    path: '/admin/pessoas',
  },
  {
    id: 'payments',
    label: 'Pagamentos',
    description: 'Pagamentos, reembolsos e a conferência com o Stripe.',
    anyOf: ['payments.read'],
    path: '/admin/pagamentos',
  },
  {
    id: 'pricing',
    label: 'Preços e vendas',
    description: 'Preços, códigos de desconto e a abertura da venda.',
    anyOf: ['pricing.read', 'codes.read', 'sales.control'],
    path: null,
  },
  {
    id: 'students',
    label: 'Estudantes',
    description: 'Rever os comprovativos de matrícula.',
    anyOf: ['students.review'],
    path: '/admin/estudantes',
  },
  {
    id: 'cfp',
    label: 'Call for Papers',
    description: 'As datas e a comissão das submissões de artigos.',
    anyOf: ['content.cfp'],
    path: '/admin/call-for-papers',
  },
  {
    id: 'logistics',
    label: 'Participantes e logística',
    description: 'As camisolas: quantas pedir e quem falta escolher.',
    anyOf: ['shirts.read'],
    path: '/admin/logistica',
  },
  {
    id: 'meals',
    label: 'Refeições',
    description: 'Restrições alimentares e o prazo para as indicar.',
    anyOf: ['meals.read'],
    path: '/admin/refeicoes',
  },
  {
    id: 'event',
    label: 'No evento',
    description: 'Check-in, presenças, crachás e certificados.',
    anyOf: ['checkin.scan', 'attendance.read', 'badges.manage', 'certificates.manage'],
    path: null,
  },
  {
    id: 'content',
    label: 'Conteúdo do site',
    description: 'Os textos do site.',
    anyOf: ['content.site'],
    path: null,
  },
  {
    id: 'agenda',
    label: 'Agenda',
    description: 'O programa do evento, dia a dia.',
    anyOf: ['content.agenda'],
    path: '/admin/agenda',
  },
  {
    id: 'team',
    label: 'Equipa',
    description: 'As pessoas da página da equipa e a ordem dos departamentos.',
    anyOf: ['content.site'],
    path: '/admin/equipa',
  },
  {
    id: 'partners',
    label: 'Parceiros',
    description: 'Os patrocinadores e parceiros da página inicial.',
    anyOf: ['content.partners'],
    path: '/admin/parceiros',
  },
  {
    id: 'files',
    label: 'Ficheiros',
    description: 'Enviar e remover os PDFs públicos do site.',
    anyOf: ['content.files'],
    path: '/admin/ficheiros',
  },
  {
    id: 'communication',
    label: 'Comunicação',
    description: 'O apoio às pessoas e as campanhas de email.',
    anyOf: ['support.manage', 'campaigns.write', 'campaigns.approve'],
    path: null,
  },
  {
    id: 'system',
    label: 'Sistema',
    description: 'O estado do site e as definições.',
    anyOf: ['system.status'],
    path: null,
  },
  {
    id: 'access',
    label: 'Acessos',
    description: 'Quem tem acesso ao painel e a que departamento.',
    anyOf: ['access.manage'],
    path: '/admin/acessos',
  },
  {
    id: 'audit',
    label: 'Registo de ações',
    description: 'O que foi feito no painel, e por quem.',
    anyOf: ['audit.read'],
    path: '/admin/registo',
  },
];

/** As áreas a que a pessoa tem acesso (para o início). */
export const availableAreas = (can: (permission: Permission) => boolean) =>
  AREAS.filter((area) => area.anyOf.some(can));

/** As que também já têm página (para o menu). */
export const menuAreas = (can: (permission: Permission) => boolean) =>
  availableAreas(can).filter((area) => area.path !== null);
