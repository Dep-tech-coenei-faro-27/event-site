import { departmentLabel } from '../departments';
import { formatDateTime } from '../format';
import { CANCEL_REASONS } from '../payments/cancelTicketApi';
import { formatSize } from '../files/filesApi';
import { formatEuros } from '../people/peopleText';
import { formatDay, partialRefundReasonLabel, paymentStatusLabel, refundReasonLabel } from '../payments/paymentsText';
import { rejectReasonLabel } from '../students/proofText';
import type { AuditEntry } from './auditApi';

/** As ações que este frontend conhece, com o nome que aparece no filtro. */
export const ACTION_LABELS: Record<string, string> = {
  'access.grant': 'Acesso dado',
  'access.revoke': 'Acesso retirado',
  'settings.update': 'Definição alterada',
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
    case 'settings.update':
      return {
        ...base,
        what:
          detail.reset === true
            ? `Repôs a definição «${settingKey}» ao valor por omissão (era ${formatValue(detail.old)})`
            : `Mudou a definição «${settingKey}» de ${formatValue(detail.old)} para ${formatValue(detail.new)}`,
        note: null,
      };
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
        note: reason ? `Motivo: ${rejectReasonLabel(reason)}` : null,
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
        note: label ? `Motivo: ${label}` : null,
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
        reason ? `Motivo: ${refundReasonLabel(reason)}` : null,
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
        reason ? `Motivo: ${partialRefundReasonLabel(reason)}` : null,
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
