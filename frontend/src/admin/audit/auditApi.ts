import { adminApi } from '../adminApi';
import { InvalidResponseError, date, isObject, optionalText, parseList, text, type Raw } from '../parse';

export interface AuditEntry {
  id: number;
  at: Date;
  /** `null` num comando da VPS (não há conta). */
  actorUserId: number | null;
  actorName: string | null;
  /** `user:<id>` ou `cli:<utilizador do servidor>`. */
  actorLabel: string;
  /** Um código que este frontend ainda não conhece vê-se como veio. */
  action: string;
  targetType: string | null;
  targetId: string | null;
  /** O nome da pessoa, quando a entrada é sobre uma conta. */
  targetName: string | null;
  detail: Raw;
}

export interface AuditPage {
  items: AuditEntry[];
  /** Pedir com `beforeId` para a página mais antiga; `null` na última. */
  nextBeforeId: number | null;
}

export interface AuditFilters {
  action?: string;
  actorUserId?: number;
  /** O que se escreveu na pesquisa (um nome, uma palavra, uma data): vai no corpo de um POST, nunca no URL. */
  query?: string;
}

const optionalId = (value: unknown, what: string): number | null => {
  if (value == null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new InvalidResponseError(what);
  return value;
};

export function parseAuditEntry(raw: unknown): AuditEntry {
  if (!isObject(raw) || typeof raw.id !== 'number' || !isObject(raw.detail)) throw new InvalidResponseError('audit entry');
  return {
    id: raw.id,
    at: date(raw.at, 'at'),
    actorUserId: optionalId(raw.actor_user_id, 'actor_user_id'),
    actorName: optionalText(raw.actor_name, 'actor_name'),
    actorLabel: text(raw.actor_label, 'actor_label'),
    action: text(raw.action, 'action'),
    targetType: optionalText(raw.target_type, 'target_type'),
    targetId: optionalText(raw.target_id, 'target_id'),
    targetName: optionalText(raw.target_name, 'target_name'),
    detail: raw.detail,
  };
}

export function parseAuditPage(raw: unknown): AuditPage {
  if (!isObject(raw)) throw new InvalidResponseError('audit page');
  return {
    items: parseList(raw.items, parseAuditEntry, 'audit items'),
    nextBeforeId: optionalId(raw.next_before_id, 'next_before_id'),
  };
}

export interface AuditFilterOptions {
  /** Os nomes das ações que têm entradas no registo. */
  actions: string[];
  /** As pessoas que fizeram alguma coisa (só id e nome). */
  actors: { id: number; name: string }[];
}

export function parseAuditFilterOptions(raw: unknown): AuditFilterOptions {
  if (!isObject(raw)) throw new InvalidResponseError('audit filters');
  return {
    actions: parseList(raw.actions, (action) => text(action, 'action'), 'audit actions'),
    actors: parseList(
      raw.actors,
      (actor) => {
        if (!isObject(actor) || typeof actor.id !== 'number') throw new InvalidResponseError('audit actor');
        return { id: actor.id, name: text(actor.name, 'actor name') };
      },
      'audit actors',
    ),
  };
}

/** As ações e as pessoas que os filtros podem oferecer, do registo inteiro e não só das páginas já vistas. */
export const fetchAuditFilterOptions = (signal?: AbortSignal) =>
  adminApi.get<unknown>('/audit/filters', { signal }).then(parseAuditFilterOptions);

const PAGE_SIZE = 50;

/**
 * Uma página do registo, da mais recente para a mais antiga. Sem pesquisa, os filtros são ids e nomes de
 * ações num GET. Com pesquisa, é um POST (o texto escrito vai no corpo e não num URL que os logs guardam).
 */
export function fetchAudit(options: { filters?: AuditFilters; beforeId?: number | null; signal?: AbortSignal } = {}) {
  const { action, actorUserId, query: text } = options.filters ?? {};
  if (text) {
    const body: Record<string, unknown> = { q: text, limit: PAGE_SIZE };
    if (options.beforeId) body.before_id = options.beforeId;
    if (action) body.action = action;
    if (actorUserId) body.actor_user_id = actorUserId;
    return adminApi.post<unknown>('/audit/search', body, { signal: options.signal }).then(parseAuditPage);
  }
  const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (options.beforeId) query.set('before_id', String(options.beforeId));
  if (action) query.set('action', action);
  if (actorUserId) query.set('actor_user_id', String(actorUserId));
  return adminApi.get<unknown>(`/audit?${query}`, { signal: options.signal }).then(parseAuditPage);
}
