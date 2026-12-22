import { formatDateTime } from '../format';
import type { CfpKey, CfpSettings } from './cfpApi';

export const CFP_DATES: Record<CfpKey, { label: string; note: string }> = {
  cfp_opens_at: { label: 'Abertura das submissões', note: 'As submissões abrem nesta data' },
  cfp_closes_at: { label: 'Prazo das submissões', note: 'Inclui o minuto indicado' },
  cfp_notification_at: { label: 'Resposta aos autores', note: 'Aceitação ou recusa' },
  cfp_camera_ready_at: { label: 'Versão final (camera-ready)', note: 'Artigos aceites' },
  cfp_registration_at: { label: 'Inscrição dos autores', note: 'Prazo para os autores se inscreverem' },
};

export const CMT_WARNING = 'O prazo que conta é o do Microsoft CMT. Muda-o também lá.';

/** Os prazos: a página pública mostra só o dia, e quem a lê conta com o dia inteiro. */
export const DEADLINES: ReadonlySet<CfpKey> = new Set(['cfp_closes_at', 'cfp_camera_ready_at', 'cfp_registration_at']);
export const END_OF_DAY_WARNING = 'A página pública mostra só o dia. Para o dia contar inteiro, usa 23:59.';

export const showDate = (value: Date | null) => (value ? formatDateTime(value) : 'Por anunciar');

export interface Phase {
  badge: string;
  tone: 'b-warn' | 'b-ok' | 'b-bad';
  title: string;
}

/** O estado das submissões agora, com a mesma regra da página pública. */
export function phaseAt(now: Date, settings: CfpSettings): Phase {
  const opens = settings.cfp_opens_at.value!;
  const closes = settings.cfp_closes_at.value!;
  if (now < opens) return { badge: 'Por abrir', tone: 'b-warn', title: `As submissões abrem a ${showDate(opens)}` };
  if (now <= closes) return { badge: 'Abertas', tone: 'b-ok', title: `As submissões fecham a ${showDate(closes)}` };
  return { badge: 'Fechadas', tone: 'b-bad', title: `O prazo terminou a ${showDate(closes)}` };
}

/**
 * O que impede a abertura ou o prazo (`key`) de passar a ser `next`, dada a outra das duas (`other`); ou
 * `null`. O servidor também recusa (`dates_out_of_order`); aqui a frase diz qual é a outra data.
 */
export function orderProblem(key: 'cfp_opens_at' | 'cfp_closes_at', next: Date, other: Date): string | null {
  if (key === 'cfp_closes_at' && next <= other) return `O prazo tem de ser depois da abertura (${showDate(other)}).`;
  if (key === 'cfp_opens_at' && next >= other) return `A abertura tem de ser antes do prazo (${showDate(other)}).`;
  return null;
}
