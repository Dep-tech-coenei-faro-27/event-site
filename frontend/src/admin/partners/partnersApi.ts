import { adminApi } from '../adminApi';
import { PARTNER_TIERS as TIERS, type PartnerTier } from '../../data/partnerTiers';
import { InvalidResponseError, date, isObject, number, parseList, text } from '../parse';

export { TIERS };
export type Tier = PartnerTier;

export const NAME_MAX_LENGTH = 120;

export const tierLabel = (tier: string): string => TIERS.find((item) => item.key === tier)?.label ?? tier;

export interface Partner {
  id: number;
  name: string;
  tier: Tier;
  imageUrl: string;
  width: number;
  height: number;
  updatedAt: Date;
}

export interface PartnerList {
  partners: Partner[];
  maxBytes: number;
  maxSide: number;
}

const parsePartner = (raw: unknown): Partner => {
  if (!isObject(raw)) throw new InvalidResponseError('partner');
  const tier = TIERS.find((item) => item.key === raw.tier)?.key;
  if (!tier) throw new InvalidResponseError('tier');
  return {
    id: number(raw.id, 'id'),
    name: text(raw.name, 'name'),
    tier,
    imageUrl: text(raw.image_url, 'image_url'),
    width: number(raw.width, 'width'),
    height: number(raw.height, 'height'),
    updatedAt: date(raw.updated_at, 'updated_at'),
  };
};

export async function listPartners(): Promise<PartnerList> {
  const raw = await adminApi.get<unknown>('/content/partners');
  if (!isObject(raw)) throw new InvalidResponseError('partners');
  return {
    partners: parseList(raw.items, parsePartner, 'partners'),
    maxBytes: number(raw.max_bytes, 'max_bytes'),
    maxSide: number(raw.max_side, 'max_side'),
  };
}

export interface PartnerDraft {
  name: string;
  tier: Tier;
  /** Obrigatório numa empresa nova; numa que já existe, só quando se troca o logótipo. */
  logo: File | null;
}

const form = ({ name, tier, logo }: PartnerDraft): FormData => {
  const body = new FormData();
  body.append('name', name);
  body.append('tier', tier);
  if (logo) body.append('logo', logo);
  return body;
};

export async function addPartner(draft: PartnerDraft): Promise<void> {
  await adminApi.post('/content/partners', form(draft));
}

export async function updatePartner(id: number, draft: PartnerDraft): Promise<void> {
  await adminApi.put(`/content/partners/${id}`, form(draft));
}

export async function removePartner(id: number): Promise<void> {
  await adminApi.delete(`/content/partners/${id}`);
}

/** A ordem nova de um nível: tem de trazer exatamente as empresas que lá estão. */
export async function reorderTier(tier: Tier, ids: number[]): Promise<void> {
  await adminApi.put('/content/partners/order', { tier, ids });
}
