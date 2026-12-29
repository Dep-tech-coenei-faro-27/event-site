import { adminApi } from '../adminApi';
import { InvalidResponseError, isObject, number, parseList, text } from '../parse';

export interface SizeCount {
  size: string;
  count: number;
}

/** Alguém com camisola que ainda não disse o tamanho. */
export interface ShirtMissing {
  userId: number;
  name: string;
  tier: string;
}

export interface Shirts {
  /** Todos os tamanhos, por ordem, mesmo os que ninguém escolheu. */
  sizes: SizeCount[];
  /** Por nome. */
  missing: ShirtMissing[];
}

const parseSize = (raw: unknown): SizeCount => {
  if (!isObject(raw)) throw new InvalidResponseError('size');
  return { size: text(raw.size, 'size'), count: number(raw.count, 'count') };
};

const parseMissing = (raw: unknown): ShirtMissing => {
  if (!isObject(raw)) throw new InvalidResponseError('person');
  return { userId: number(raw.user_id, 'user_id'), name: text(raw.name, 'name'), tier: text(raw.tier, 'tier') };
};

export async function getShirts(): Promise<Shirts> {
  const raw = await adminApi.get<unknown>('/shirts');
  if (!isObject(raw)) throw new InvalidResponseError('shirts');
  return { sizes: parseList(raw.sizes, parseSize, 'sizes'), missing: parseList(raw.missing, parseMissing, 'missing') };
}
