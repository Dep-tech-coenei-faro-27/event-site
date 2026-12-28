// As linhas do ecrã «Permissões». Os ids, o número de caixas e o que é fixo são os do backend
// (`EDITABLE` e `FIXED` em `permissions.py`); um teste do backend compara os dois, por isso cada
// linha da lista fica escrita numa só linha. Aqui só estão os nomes que se mostram: o que cada
// caixa permite é o servidor que sabe.

export interface PermissionLine {
  id: string;
  name: string;
  /** Uma caixa inclui as anteriores: «Alterar» inclui «Ver». */
  boxes: readonly string[];
  /** A página ainda não existe. */
  soon?: boolean;
  /** Vem do código: mostra-se, mas não se muda aqui. */
  fixed?: boolean;
  /** O que passa a ficar à vista quando se dá pela primeira vez. */
  warn?: string;
}

export const PERMISSION_CATEGORIES: readonly { title: string; lines: readonly PermissionLine[] }[] = [
  {
    title: 'Pessoas e bilhetes',
    lines: [
      { id: 'people', name: 'Pessoas e contactos', boxes: ['Ver', 'Alterar'], warn: 'Passa a ver nomes, emails e telemóveis.' },
      { id: 'students', name: 'Comprovativos de matrícula', boxes: ['Aprovar'], warn: 'Passa a abrir os documentos dos estudantes.' },
      { id: 'tickets', name: 'Lista de bilhetes', boxes: ['Ver'], soon: true },
      { id: 'courtesy', name: 'Bilhetes de cortesia', boxes: ['Emitir'], soon: true },
    ],
  },
  {
    title: 'Vendas e pagamentos',
    lines: [
      { id: 'stats', name: 'Estatísticas de vendas', boxes: ['Ver'], soon: true },
      { id: 'seats', name: 'Lugares vendidos e livres', boxes: ['Ver'], soon: true },
      { id: 'pricing', name: 'Preços e Early Bird', boxes: ['Ver'], soon: true },
      { id: 'codes', name: 'Códigos de desconto', boxes: ['Ver', 'Alterar'], soon: true },
      { id: 'payments', name: 'Pagamentos e reembolsos', boxes: ['Ver', 'Alterar'], fixed: true },
      { id: 'billing', name: 'NIF e morada', boxes: ['Ver'], fixed: true },
    ],
  },
  {
    title: 'Logística',
    lines: [
      { id: 'shirts', name: 'Camisolas', boxes: ['Ver', 'Alterar'] },
      { id: 'meals', name: 'Refeições e restrições', boxes: ['Ver', 'Alterar'], fixed: true },
      { id: 'participants', name: 'Lista de participantes', boxes: ['Ver'], soon: true },
      { id: 'lodging', name: 'Alojamento', boxes: ['Ver'], soon: true },
      { id: 'export', name: 'Listas', boxes: ['Exportar'], soon: true },
    ],
  },
  {
    title: 'No evento',
    lines: [
      { id: 'checkin', name: 'Check-in', boxes: ['Fazer'], soon: true },
      { id: 'attendance', name: 'Presenças', boxes: ['Ver'], soon: true },
      { id: 'badges', name: 'Crachás', boxes: ['Gerir'], soon: true },
      { id: 'certificates', name: 'Certificados', boxes: ['Emitir'], soon: true },
    ],
  },
  {
    title: 'Conteúdo do site',
    lines: [
      { id: 'agenda', name: 'Agenda', boxes: ['Alterar'] },
      { id: 'team', name: 'Equipa e textos', boxes: ['Alterar'] },
      { id: 'partners', name: 'Parceiros', boxes: ['Alterar'] },
      { id: 'files', name: 'Ficheiros', boxes: ['Alterar'] },
      { id: 'cfp', name: 'Call for Papers', boxes: ['Alterar'] },
    ],
  },
  {
    title: 'Comunicação',
    lines: [
      { id: 'support', name: 'Pedidos de apoio', boxes: ['Responder'], soon: true },
      { id: 'emails', name: 'Emails à lista', boxes: ['Escrever'], soon: true },
    ],
  },
];

export const PERMISSION_LINES: readonly PermissionLine[] = PERMISSION_CATEGORIES.flatMap(({ lines }) => lines);

export const permissionLine = (id: string): PermissionLine | undefined => PERMISSION_LINES.find((line) => line.id === id);

/** «sem acesso», «ver», «ver e alterar». */
export const levelText = (line: PermissionLine, level: number): string =>
  level <= 0 ? 'sem acesso' : line.boxes.slice(0, level).join(' e ').toLowerCase();
