import type { CfpKey } from '../cfp/cfpApi';
import { CFP_DATES } from '../cfp/cfpText';
import { groupLabel } from '../cfp/committeeApi';
import { levelText, permissionLine } from '../access/permissionCatalog';
import { departmentLabel } from '../departments';
import { AGENDA_DAYS } from '../../content/agenda';
import { teamDepartmentLabel } from '../../data/teamDepartments';
import { formatDateTime } from '../format';
import { CANCEL_REASONS } from '../payments/cancelTicketApi';
import { formatSize } from '../files/filesApi';
import { formatEuros } from '../people/peopleText';
import { formatDay, partialRefundReasonLabel, paymentStatusLabel, refundReasonLabel } from '../payments/paymentsText';
import { rejectReasonLabel } from '../students/proofText';
import type { AuditEntry } from './auditApi';
import { tierLabel } from '../partners/partnersApi';

/** As ações que este frontend conhece, com o nome que aparece no filtro. */
export const ACTION_LABELS: Record<string, string> = {
  'access.grant': 'Acesso dado',
  'access.revoke': 'Acesso retirado',
  'access.permissions': 'Permissões alteradas',
  'settings.update': 'Definição alterada',
  'cfp.committee_add': 'Pessoa adicionada à comissão',
  'cfp.committee_update': 'Pessoa da comissão alterada',
  'cfp.committee_remove': 'Pessoa retirada da comissão',
  'content.partner_add': 'Empresa adicionada',
  'content.partner_update': 'Empresa alterada',
  'content.partner_remove': 'Empresa removida',
  'content.partner_reorder': 'Ordem das empresas alterada',
  'content.member_add': 'Pessoa adicionada à equipa',
  'content.member_update': 'Pessoa da equipa alterada',
  'content.member_remove': 'Pessoa removida da equipa',
  'content.member_reorder': 'Ordem das pessoas alterada',
  'content.team_order': 'Ordem dos departamentos alterada',
  'content.agenda_add': 'Atividade adicionada à agenda',
  'content.agenda_update': 'Atividade da agenda alterada',
  'content.agenda_remove': 'Atividade removida da agenda',
  'students.proof_approve': 'Comprovativo aprovado',
  'students.proof_reject': 'Comprovativo recusado',
  'people.fix_name': 'Nome corrigido',
  'people.resend_email': 'Email reenviado',
  'billing.export': 'Pagamentos exportados',
  'tickets.cancel': 'Bilhete retirado',
  'payments.reconcile': 'Conferência com o Stripe',
  'payments.sync': 'Pagamento sincronizado com o Stripe',
  'payments.refund': 'Pagamento reembolsado',
  'payments.refund_failed': 'Reembolso falhado',
  'payments.partial_refund': 'Pagamento reembolsado em parte',
  'payments.partial_refund_failed': 'Reembolso parcial falhado',
  'files.upload': 'Ficheiro enviado',
  'files.replace': 'Ficheiro substituído',
  'files.rename': 'Ficheiro renomeado',
  'files.delete': 'Ficheiro apagado',
  'session.login': 'Entrada no painel',
  'session.login_failed': 'Palavra-passe errada à entrada',
  'session.login_denied': 'Entrada sem acesso',
  'session.reauth_failed': 'Palavra-passe errada ao confirmar',
  'data.sensitive_read': 'Dados sensíveis abertos',
};

export const actionLabel = (action: string): string => ACTION_LABELS[action] ?? action;

const FIELD_LABELS: Record<string, string> = {
  nif: 'NIF',
  student_proof_file: 'ficheiro do comprovativo',
  billing_nif: 'NIF de faturação',
  billing_address: 'morada de faturação',
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;
const MAX_VALUE = 80;

/** Um valor de uma definição, em palavras: «sim», «não», uma data de Lisboa, um número ou texto curto. */
function formatValue(value: unknown): string {
  if (value === null || value === undefined) return 'nada';
  if (typeof value === 'boolean') return value ? 'sim' : 'não';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') {
    if (ISO_DATE.test(value)) return formatDateTime(value);
    return value.length > MAX_VALUE ? `${value.slice(0, MAX_VALUE)}…` : value;
  }
  return '(valor)'; // listas e objetos não aparecem em bruto
}

/** As datas do Call for Papers aparecem pelo nome que o ecrã delas lhes dá, não pela chave. */
const cfpDateName = (key: string): string | null =>
  Object.prototype.hasOwnProperty.call(CFP_DATES, key) ? CFP_DATES[key as CfpKey].label : null;

function describeSetting(key: string, detail: AuditEntry['detail']): string {
  const date = cfpDateName(key);
  const name = date
    ? `a data «${date}» do Call for Papers`
    : key === 'dietary_closes_at'
      ? 'a data limite das restrições alimentares'
      : `a definição «${key}»`;
  const show = (value: unknown) => (date && value === null ? 'por anunciar' : formatValue(value));
  return detail.reset === true
    ? `Repôs ${name} ao valor por omissão (era ${show(detail.old)})`
    : `Mudou ${name} de ${show(detail.old)} para ${show(detail.new)}`;
}

const MEMBER_FIELDS: Record<string, string> = {
  name: 'nome',
  affiliation: 'instituição',
  role: 'função',
  section: 'grupo',
};

/** Uma entrada da comissão: diz o grupo e o número do registo, nunca o nome (o registo não o guarda). */
function describeMember(entry: AuditEntry, verb: string, preposition: string): string {
  const group = typeof entry.detail.section === 'string' ? groupLabel(entry.detail.section) : null;
  return `${verb} uma pessoa ${preposition} ${group ?? 'comissão'} do Call for Papers (registo n.º ${entry.targetId ?? '?'})`;
}

const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

export interface EntryText {
  /** Quem fez: o nome, ou «Comando da VPS». */
  who: string;
  /** Uma linha pequena por baixo do nome (só nos comandos da VPS). */
  whoHint: string | null;
  /** O que foi feito, numa frase. */
  what: string;
  /** Uma linha por baixo da frase (o motivo de um acesso retirado). */
  note: string | null;
}

function who(entry: AuditEntry): Pick<EntryText, 'who' | 'whoHint'> {
  if (entry.actorName) return { who: entry.actorName, whoHint: null };
  if (entry.actorUserId !== null) return { who: `Conta n.º ${entry.actorUserId}`, whoHint: null };
  if (entry.actorLabel.startsWith('cli:')) {
    const operator = str(entry.detail.operator);
    return { who: 'Comando da VPS', whoHint: operator ? `Por ${operator}` : 'Sem nome de pessoa' };
  }
  return { who: 'Desconhecido', whoHint: null };
}

function targetPerson(entry: AuditEntry): string {
  if (entry.targetName) return entry.targetName;
  return entry.targetId ? `«conta n.º ${entry.targetId}»` : '«conta desconhecida»';
}

const PARTNER_FIELDS: Record<string, string> = { name: 'o nome', tier: 'o nível', image: 'o logótipo' };
const PERSON_FIELDS: Record<string, string> = { name: 'o nome', role: 'o cargo', department: 'o departamento', image: 'a fotografia' };

const ACTIVITY_FIELDS: Record<string, string> = {
  day: 'o dia',
  start: 'o início',
  end: 'o fim',
  title: 'o título',
  kind: 'o tipo',
  category: 'o cartão',
  icon: 'o ícone',
  location: 'o local',
  speaker: 'o orador',
  company: 'a organização',
  announce: 'o texto do orador',
  paid: 'o pagamento',
  hidden: 'a visibilidade',
  image: 'a imagem',
};

/** «Mudou: …», com os campos pelo nome; `null` se a entrada não os traz. */
function changedNote(changed: unknown, labels: Record<string, string>): string | null {
  const fields = Array.isArray(changed)
    ? changed.filter((f): f is string => typeof f === 'string').map((f) => labels[f] ?? f)
    : [];
  return fields.length > 0 ? `Mudou: ${fields.join(', ')}` : null;
}

/** «Agenda: sem acesso → alterar · …»; `null` se a entrada não os traz. */
function permissionsNote(changes: unknown): string | null {
  if (typeof changes !== 'object' || changes === null || Array.isArray(changes)) return null;
  const parts = Object.entries(changes).flatMap(([item, pair]) => {
    if (!Array.isArray(pair) || typeof pair[0] !== 'number' || typeof pair[1] !== 'number') return [];
    const line = permissionLine(item);
    // Uma linha que este frontend já não conhece vê-se pelo id e pelo número de caixas.
    return [line ? `${line.name}: ${levelText(line, pair[0])} → ${levelText(line, pair[1])}` : `${item}: ${pair[0]} → ${pair[1]}`];
  });
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** Cada ação numa frase em português. Nunca JSON cru; uma ação nova aparece pelo nome técnico. */
export function describeEntry(entry: AuditEntry): EntryText {
  const { detail } = entry;
  const base = who(entry);
  const department = str(detail.department);
  const person = targetPerson(entry);
  const settingKey = str(detail.key) ?? entry.targetId ?? '?';

  switch (entry.action) {
    case 'access.grant':
      return {
        ...base,
        what: department ? `Deu o departamento ${departmentLabel(department)} a ${person}` : `Deu acesso a ${person}`,
        note: null,
      };
    case 'access.revoke': {
      const reason = str(detail.reason);
      return {
        ...base,
        what: department ? `Tirou o departamento ${departmentLabel(department)} a ${person}` : `Tirou um acesso a ${person}`,
        note: reason ? `Motivo: ${reason}` : null,
      };
    }
    case 'access.permissions':
      return {
        ...base,
        what: department ? `Mudou as permissões do departamento ${departmentLabel(department)}` : 'Mudou permissões',
        note: permissionsNote(detail.changes),
      };
    case 'settings.update':
      return {
        ...base,
        what: describeSetting(settingKey, detail),
        note: null,
      };
    case 'cfp.committee_add':
      return { ...base, what: describeMember(entry, 'Adicionou', 'à'), note: null };
    case 'cfp.committee_update': {
      const changed = Array.isArray(detail.changed)
        ? detail.changed.filter((f): f is string => typeof f === 'string').map((f) => MEMBER_FIELDS[f] ?? f)
        : [];
      return {
        ...base,
        what: describeMember(entry, 'Alterou', 'da'),
        note: changed.length > 0 ? `Mudou: ${changed.join(', ')}` : null,
      };
    }
    case 'cfp.committee_remove':
      return { ...base, what: describeMember(entry, 'Retirou', 'da'), note: null };
    case 'content.partner_add':
    case 'content.partner_update':
    case 'content.partner_remove': {
      const name = str(detail.name) ?? `n.º ${entry.targetId ?? '?'}`;
      const level = str(detail.tier);
      const verb =
        entry.action === 'content.partner_add' ? 'Adicionou' : entry.action === 'content.partner_update' ? 'Alterou' : 'Removeu';
      return {
        ...base,
        what: `${verb} a empresa ${name}${level ? ` (${tierLabel(level)})` : ''}`,
        note: changedNote(detail.changed, PARTNER_FIELDS),
      };
    }
    case 'content.partner_reorder': {
      const level = str(detail.tier) ?? entry.targetId ?? '?';
      return { ...base, what: `Mudou a ordem das empresas de ${tierLabel(level)}`, note: null };
    }
    case 'content.agenda_add':
    case 'content.agenda_update':
    case 'content.agenda_remove': {
      const title = str(detail.title);
      const day = AGENDA_DAYS.find((d) => d.key === detail.day)?.label.split(',')[0];
      const when = [day, str(detail.start)].filter(Boolean).join(', ');
      const verb =
        entry.action === 'content.agenda_add' ? 'Adicionou' : entry.action === 'content.agenda_update' ? 'Alterou' : 'Removeu';
      return {
        ...base,
        what: `${verb} ${title ? `«${title}»` : 'uma atividade'} na agenda${when ? ` (${when})` : ''}`,
        note: changedNote(detail.changed, ACTIVITY_FIELDS),
      };
    }
    case 'content.member_add':
    case 'content.member_update':
    case 'content.member_remove': {
      // O registo nunca leva o nome de uma pessoa: só o departamento.
      const verb =
        entry.action === 'content.member_add' ? 'Adicionou' : entry.action === 'content.member_update' ? 'Alterou' : 'Removeu';
      return {
        ...base,
        what: `${verb} uma pessoa da equipa${department ? ` (${teamDepartmentLabel(department)})` : ''}`,
        note: changedNote(detail.changed, PERSON_FIELDS),
      };
    }
    case 'content.member_reorder':
      return {
        ...base,
        what: `Mudou a ordem das pessoas de ${teamDepartmentLabel(department ?? entry.targetId ?? '?')}`,
        note: null,
      };
    case 'content.team_order':
      return { ...base, what: 'Mudou a ordem dos departamentos da equipa', note: null };
    case 'students.proof_approve': {
      const institution = str(detail.institution);
      return {
        ...base,
        what: `Aprovou o comprovativo de estudante n.º ${entry.targetId ?? '?'}`,
        note: institution ? `NIPC novo registado para ${institution}` : null,
      };
    }
    case 'students.proof_reject': {
      const reason = str(detail.reason_code);
      return {
        ...base,
        what: `Recusou o comprovativo de estudante n.º ${entry.targetId ?? '?'}`,
        note: reason ? `Motivo: ${str(detail.note) ?? rejectReasonLabel(reason)}` : null,
      };
    }
    case 'people.fix_name':
      return { ...base, what: `Corrigiu o nome de ${person}`, note: null };
    case 'people.resend_email':
      return {
        ...base,
        what: detail.kind === 'ticket' ? `Reenviou o email do bilhete a ${person}` : `Reenviou o email de verificação a ${person}`,
        note: null,
      };
    case 'billing.export': {
      const rows = typeof detail.rows === 'number' ? detail.rows : null;
      return {
        ...base,
        what: `Exportou os pagamentos de ${str(detail.from) ?? '?'} a ${str(detail.to) ?? '?'}, com nome, contactos e NIF`,
        note: rows === null ? null : `${rows} ${rows === 1 ? 'pagamento' : 'pagamentos'}`,
      };
    }
    case 'tickets.cancel': {
      const reason = str(detail.reason);
      const label = CANCEL_REASONS.find((r) => r.value === reason)?.label ?? reason;
      return {
        ...base,
        what: `Retirou o bilhete do pagamento ${entry.targetId ?? '?'}, sem devolver dinheiro`,
        note: label ? `Motivo: ${str(detail.note) ?? label}` : null,
      };
    }
    case 'payments.reconcile': {
      const problems = typeof detail.problems === 'number' ? detail.problems : null;
      return {
        ...base,
        what: 'Conferiu os pagamentos com o Stripe',
        note: problems === null ? null : problems === 0 ? 'Tudo bateu' : problems === 1 ? '1 pagamento não bate' : `${problems} pagamentos não batem`,
      };
    }
    case 'payments.sync': {
      const from = str(detail.from_status);
      const amount = typeof detail.amount_cents === 'number' ? ` (${formatEuros(detail.amount_cents)})` : '';
      return {
        ...base,
        what: `Sincronizou o pagamento ${entry.targetId ?? '?'}${amount} com o Stripe`,
        note: from ? `Estava «${paymentStatusLabel(from)}»` : null,
      };
    }
    case 'payments.refund':
    case 'payments.refund_failed': {
      const reason = str(detail.reason);
      const amount = typeof detail.amount_cents === 'number' ? ` (${formatEuros(detail.amount_cents)})` : '';
      const failed = entry.action === 'payments.refund_failed';
      const parts = [
        reason ? `Motivo: ${str(detail.note) ?? refundReasonLabel(reason)}` : null,
        !failed && detail.ticket_cancelled === true ? 'O bilhete ficou cancelado' : null,
      ].filter((part): part is string => part !== null);
      return {
        ...base,
        what: failed
          ? `Tentou reembolsar o pagamento ${entry.targetId ?? '?'}${amount}, mas o Stripe falhou`
          : `Reembolsou o pagamento ${entry.targetId ?? '?'}${amount}`,
        note: parts.length > 0 ? parts.join(' · ') : null,
      };
    }
    case 'payments.partial_refund':
    case 'payments.partial_refund_failed': {
      const reason = str(detail.reason);
      const amount = typeof detail.amount_cents === 'number' ? ` (${formatEuros(detail.amount_cents)})` : '';
      const failed = entry.action === 'payments.partial_refund_failed';
      const asked = str(detail.requested_on);
      const parts = [
        reason ? `Motivo: ${str(detail.note) ?? partialRefundReasonLabel(reason)}` : null,
        asked ? `Pedido a ${formatDay(asked)}` : null,
        !failed && detail.ticket_cancelled === true ? 'O bilhete ficou retirado' : null,
      ].filter((part): part is string => part !== null);
      return {
        ...base,
        what: failed
          ? `Tentou reembolsar em parte o pagamento ${entry.targetId ?? '?'}${amount}, mas o Stripe falhou`
          : `Reembolsou em parte o pagamento ${entry.targetId ?? '?'}${amount}`,
        note: parts.length > 0 ? parts.join(' · ') : null,
      };
    }
    case 'files.upload':
    case 'files.replace':
    case 'files.rename':
    case 'files.delete': {
      const name = str(detail.name) ?? entry.targetId ?? '?';
      const size = typeof detail.size_bytes === 'number' ? ` (${formatSize(detail.size_bytes)})` : '';
      if (entry.action === 'files.rename') {
        const before = str(detail.previous_name);
        return { ...base, what: before ? `Mudou o nome do ficheiro ${before}.pdf para ${name}.pdf` : `Mudou o nome do ficheiro para ${name}.pdf`, note: null };
      }
      const verb =
        entry.action === 'files.upload' ? 'Enviou o ficheiro' : entry.action === 'files.replace' ? 'Substituiu o ficheiro' : 'Apagou o ficheiro';
      return { ...base, what: `${verb} ${name}.pdf${size}`, note: null };
    }
    case 'session.login':
      return { ...base, what: 'Entrou no painel', note: null };
    case 'session.login_failed':
      return { ...base, what: 'Errou a palavra-passe ao entrar no painel', note: null };
    case 'session.login_denied':
      return { ...base, what: 'Tentou entrar no painel sem ter acesso', note: null };
    case 'session.reauth_failed':
      return { ...base, what: 'Errou a palavra-passe ao confirmar uma ação', note: null };
    case 'data.sensitive_read': {
      const fields = Array.isArray(detail.fields)
        ? detail.fields.filter((f): f is string => typeof f === 'string').map((f) => FIELD_LABELS[f] ?? f)
        : [];
      const what = fields.length > 0 ? `dados sensíveis (${fields.join(', ')})` : 'dados sensíveis';
      if (entry.targetType === 'student_proof') {
        return { ...base, what: `Abriu o ficheiro do comprovativo de estudante n.º ${entry.targetId ?? '?'}`, note: null };
      }
      return { ...base, what: entry.targetType === 'user' ? `Abriu ${what} de ${person}` : `Abriu ${what}`, note: null };
    }
    default:
      return { ...base, what: `Ação «${entry.action}»`, note: null };
  }
}
