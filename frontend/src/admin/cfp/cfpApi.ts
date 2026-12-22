import { adminApi } from '../adminApi';
import { InvalidResponseError, date, isObject, parseList, text, type Raw } from '../parse';

export { InvalidResponseError };

export const CFP_KEYS = [
  'cfp_opens_at',
  'cfp_closes_at',
  'cfp_notification_at',
  'cfp_camera_ready_at',
  'cfp_registration_at',
] as const;

export type CfpKey = (typeof CFP_KEYS)[number];

export interface CfpSetting {
  key: CfpKey;
  /** O que o site usa agora; `null`: por anunciar. */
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

export type CfpSettings = Record<CfpKey, CfpSetting>;

const isCfpKey = (key: unknown): key is CfpKey => (CFP_KEYS as readonly unknown[]).includes(key);
const optionalDate = (value: unknown, what: string) => (value === null ? null : date(value, what));

function parseSetting(raw: Raw, key: CfpKey): CfpSetting {
  const setting: CfpSetting = {
    key,
    value: optionalDate(raw.value, 'value'),
    changed: text(raw.source, 'source') === 'database',
    fallback: optionalDate(raw.fallback, 'fallback'),
    minimum: date(raw.minimum, 'minimum'),
    maximum: date(raw.maximum, 'maximum'),
    canWrite: raw.can_write === true,
    updatedAt: raw.updated_at == null ? null : date(raw.updated_at, 'updated_at'),
  };
  // A abertura e o prazo existem sempre.
  if ((key === 'cfp_opens_at' || key === 'cfp_closes_at') && (!setting.value || !setting.fallback)) {
    throw new InvalidResponseError(key);
  }
  return setting;
}

function parseOne(raw: unknown, key: CfpKey): CfpSetting {
  if (!isObject(raw) || raw.key !== key) throw new InvalidResponseError(key);
  return parseSetting(raw, key);
}

/** As definições do Call for Papers, tiradas da lista de definições que a pessoa pode ler. */
export async function listCfpSettings(signal?: AbortSignal): Promise<CfpSettings> {
  const raw = await adminApi.get<unknown>('/settings', { signal });
  const items = parseList(
    raw,
    (item) => {
      if (!isObject(item)) throw new InvalidResponseError('setting');
      return item;
    },
    'settings',
  );
  const found: Partial<CfpSettings> = {};
  for (const item of items) if (isCfpKey(item.key)) found[item.key] = parseSetting(item, item.key);
  if (CFP_KEYS.some((key) => !found[key])) throw new InvalidResponseError('cfp settings');
  return found as CfpSettings;
}

/** Uma só data. Quem perdeu a permissão recebe um erro (a lista viria apenas vazia). */
export const getCfpSetting = (key: CfpKey) => adminApi.get<unknown>(`/settings/${key}`).then((raw) => parseOne(raw, key));

/** `value` sai em UTC e ao segundo, como o servidor o guarda. */
export const saveCfpSetting = (key: CfpKey, value: Date) =>
  adminApi
    .put<unknown>(`/settings/${key}`, { value: value.toISOString().replace(/\.\d{3}Z$/, 'Z') })
    .then((raw) => parseOne(raw, key));

export const resetCfpSetting = (key: CfpKey) =>
  adminApi.delete<unknown>(`/settings/${key}`).then((raw) => parseOne(raw, key));
