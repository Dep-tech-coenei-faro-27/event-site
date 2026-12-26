import { adminApi } from './adminApi';
import { InvalidResponseError, date, isObject, text, type Raw } from './parse';

/** Uma data que se muda no painel (`/admin/settings/{key}`). */
export interface DateSetting<Key extends string = string> {
  key: Key;
  /** O que o site usa agora; `null`: por decidir. */
  value: Date | null;
  /** Foi alterada no painel (há o que repor). */
  changed: boolean;
  /** O que passa a valer ao repor. */
  fallback: Date | null;
  minimum: Date;
  maximum: Date;
  canWrite: boolean;
  updatedAt: Date | null;
}

const optionalDate = (value: unknown, what: string) => (value === null ? null : date(value, what));

export const parseDateSetting = <Key extends string>(raw: Raw, key: Key): DateSetting<Key> => ({
  key,
  value: optionalDate(raw.value, 'value'),
  changed: text(raw.source, 'source') === 'database',
  fallback: optionalDate(raw.fallback, 'fallback'),
  minimum: date(raw.minimum, 'minimum'),
  maximum: date(raw.maximum, 'maximum'),
  canWrite: raw.can_write === true,
  updatedAt: raw.updated_at == null ? null : date(raw.updated_at, 'updated_at'),
});

/** A resposta a um pedido sobre `key`: tem de ser dessa definição. */
export function parseSettingResponse(raw: unknown, key: string): Raw {
  if (!isObject(raw) || raw.key !== key) throw new InvalidResponseError(key);
  return raw;
}

export const getSetting = (key: string) => adminApi.get<unknown>(`/settings/${key}`).then((raw) => parseSettingResponse(raw, key));

/** `value` sai em UTC e ao segundo, como o servidor o guarda. */
export const saveDateValue = (key: string, value: Date) =>
  adminApi
    .put<unknown>(`/settings/${key}`, { value: value.toISOString().replace(/\.\d{3}Z$/, 'Z') })
    .then((raw) => parseSettingResponse(raw, key));

export const resetSettingValue = (key: string) =>
  adminApi.delete<unknown>(`/settings/${key}`).then((raw) => parseSettingResponse(raw, key));
