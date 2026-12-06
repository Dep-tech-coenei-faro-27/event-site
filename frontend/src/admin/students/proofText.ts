import type { ProofChecks } from './studentsApi';

/** O que a leitura automática encontrou, em palavras (os códigos do `reasons` do servidor). */
const REASONS: Record<string, string> = {
  no_signature: 'O PDF não tem assinatura',
  not_a_pdf: 'É uma imagem: não tem assinatura',
  signature_not_intact: 'Assinatura inválida ou documento alterado',
  signature_not_trusted: 'Assinatura não confiável',
  not_a_qualified_seal: 'Assinatura que não é um selo qualificado',
  unreadable_pdf: 'PDF ilegível',
  unreadable_text: 'Texto do PDF ilegível',
  name_not_found: 'O nome da conta não está no documento',
  school_year_not_current: 'O ano letivo atual não está no documento',
  file_reused: 'O mesmo ficheiro foi usado por outra conta',
  new_nipc: 'NIPC novo (instituição por confirmar)',
  no_nipc_in_seal: 'O selo não traz NIPC',
};

export const reasonText = (code: string): string => REASONS[code] ?? code;

/** Os motivos de uma recusa (a lista fechada do servidor). Não se envia nada à pessoa. */
export const REJECT_REASONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'unreadable', label: 'Ilegível' },
  { value: 'name_differs', label: 'O nome é diferente do da conta' },
  { value: 'not_current_year', label: 'Não é do ano letivo atual' },
  { value: 'not_a_proof_of_enrolment', label: 'Não é um comprovativo de matrícula' },
  { value: 'looks_altered', label: 'Parece alterado' },
  { value: 'other', label: 'Outro motivo' },
];

export const rejectReasonLabel = (code: string): string =>
  REJECT_REASONS.find((reason) => reason.value === code)?.label ?? code;

const CHECK_LABELS: ReadonlyArray<{ key: keyof ProofChecks; label: string }> = [
  { key: 'signatureIntact', label: 'Assinatura íntegra' },
  { key: 'qualifiedSeal', label: 'Selo qualificado' },
  { key: 'institutionKnown', label: 'Instituição conhecida' },
  { key: 'nameFound', label: 'Nome da conta no documento' },
  { key: 'schoolYearCurrent', label: 'Ano letivo atual' },
  { key: 'fileNotReused', label: 'Ficheiro não usado antes' },
];

export interface CheckLine {
  label: string;
  /** `true` passou, `false` falhou, `null` a leitura nem chegou a esta verificação. */
  ok: boolean | null;
}

export const checkLines = (checks: ProofChecks): CheckLine[] =>
  CHECK_LABELS.map(({ key, label }) => ({ label, ok: checks[key] }));
