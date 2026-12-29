import { adminApi } from '../adminApi';
import { InvalidResponseError, isObject, parseList, type Raw } from '../parse';
import { getSetting, parseDateSetting, resetSettingValue, saveDateValue, type DateSetting } from '../settingsApi';

export { InvalidResponseError };

export const CFP_KEYS = [
  'cfp_opens_at',
  'cfp_closes_at',
  'cfp_notification_at',
  'cfp_camera_ready_at',
  'cfp_registration_at',
] as const;

export type CfpKey = (typeof CFP_KEYS)[number];

export type CfpSetting = DateSetting<CfpKey>;

export type CfpSettings = Record<CfpKey, CfpSetting>;

const isCfpKey = (key: unknown): key is CfpKey => (CFP_KEYS as readonly unknown[]).includes(key);
function parseSetting(raw: Raw, key: CfpKey): CfpSetting {
  const setting = parseDateSetting(raw, key);
  // A abertura e o prazo existem sempre.
  if ((key === 'cfp_opens_at' || key === 'cfp_closes_at') && (!setting.value || !setting.fallback)) {
    throw new InvalidResponseError(key);
  }
  return setting;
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
export const getCfpSetting = (key: CfpKey) => getSetting(key).then((raw) => parseSetting(raw, key));

export const saveCfpSetting = (key: CfpKey, value: Date) => saveDateValue(key, value).then((raw) => parseSetting(raw, key));

export const resetCfpSetting = (key: CfpKey) => resetSettingValue(key).then((raw) => parseSetting(raw, key));
