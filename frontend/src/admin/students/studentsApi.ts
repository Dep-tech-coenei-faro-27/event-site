import { adminApi } from '../adminApi';
import { InvalidResponseError, isObject, optionalText, parseList, text, date, type Raw } from '../parse';

export { InvalidResponseError };

/** As verificações automáticas: sim, não, ou `null` quando a leitura nem chegou lá. */
export type CheckValue = boolean | null;

export interface ProofChecks {
  signed: CheckValue;
  signatureIntact: CheckValue;
  qualifiedSeal: CheckValue;
  institutionKnown: CheckValue;
  nameFound: CheckValue;
  schoolYearCurrent: CheckValue;
  fileNotReused: CheckValue;
}

export interface StudentProof {
  id: number;
  submittedAt: Date;
  fileKind: string;
  /** O nome da conta: quem revê compara-o com o documento. */
  name: string;
  signerOrganization: string | null;
  suggestedInstitution: string | null;
  /** O NIPC do selo ainda não é conhecido: ao aprovar, diz-se a que instituição pertence. */
  newNipc: boolean;
  checks: ProofChecks;
  /** Códigos que este frontend traduz (`proofText`); um código novo vê-se como veio. */
  reasons: string[];
  fileAvailable: boolean;
  /** É o comprovativo de quem está a ver: nem se abre nem se decide. */
  own: boolean;
}

export interface Institution {
  key: string;
  name: string;
}

export interface ProofDecision {
  id: number;
  status: string;
}

const check = (raw: Raw, key: string): CheckValue => (typeof raw[key] === 'boolean' ? raw[key] : null);

export function parseProof(raw: unknown): StudentProof {
  if (!isObject(raw) || typeof raw.id !== 'number' || !isObject(raw.checks) || !Array.isArray(raw.reasons)) {
    throw new InvalidResponseError('proof');
  }
  const checks = raw.checks;
  return {
    id: raw.id,
    submittedAt: date(raw.submitted_at, 'submitted_at'),
    fileKind: text(raw.file_kind, 'file_kind'),
    name: text(raw.name, 'name'),
    signerOrganization: optionalText(raw.signer_organization, 'signer_organization'),
    suggestedInstitution: optionalText(raw.suggested_institution, 'suggested_institution'),
    newNipc: raw.new_nipc === true,
    checks: {
      signed: check(checks, 'signed'),
      signatureIntact: check(checks, 'signature_intact'),
      qualifiedSeal: check(checks, 'qualified_seal'),
      institutionKnown: check(checks, 'institution_known'),
      nameFound: check(checks, 'name_found'),
      schoolYearCurrent: check(checks, 'school_year_current'),
      fileNotReused: check(checks, 'file_not_reused'),
    },
    reasons: raw.reasons.filter((code): code is string => typeof code === 'string'),
    fileAvailable: raw.file_available === true,
    own: raw.own === true,
  };
}

function parseInstitution(raw: unknown): Institution {
  if (!isObject(raw)) throw new InvalidResponseError('institution');
  return { key: text(raw.key, 'key'), name: text(raw.name, 'name') };
}

export const listProofs = (signal?: AbortSignal) =>
  adminApi.get<unknown>('/students/proofs', { signal }).then((raw) => {
    if (!isObject(raw)) throw new InvalidResponseError('proof list');
    return parseList(raw.items, parseProof, 'proofs');
  });

export const listInstitutions = (signal?: AbortSignal) =>
  adminApi.get<unknown>('/students/institutions', { signal }).then((raw) => parseList(raw, parseInstitution, 'institutions'));

function parseDecision(raw: unknown): ProofDecision {
  if (!isObject(raw) || typeof raw.id !== 'number') throw new InvalidResponseError('decision');
  return { id: raw.id, status: text(raw.status, 'status') };
}

export const approveProof = (id: number, institution?: string) =>
  adminApi.post<unknown>(`/students/proofs/${id}/approve`, institution ? { institution } : {}).then(parseDecision);

export const rejectProof = (id: number, reasonCode: string, note?: string) =>
  adminApi.post<unknown>(`/students/proofs/${id}/reject`, { reason_code: reasonCode, note }).then(parseDecision);

/** O endereço do ficheiro: abre-se noutro separador (a sessão do painel segue no cookie). */
export const proofFileUrl = (id: number) => `/api/admin/students/proofs/${id}/file`;
