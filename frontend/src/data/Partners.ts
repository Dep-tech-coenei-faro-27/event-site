import fct from '../assets/partners/fct.webp';
import evolution from '../assets/partners/algarve-evolution.webp';
import neeec from '../assets/partners/neeec.webp';
import saoBras from '../assets/partners/sao-bras.webp';
import sas from '../assets/partners/sas.webp';
import tomas from '../assets/partners/tomas-cabreira.webp';
import cria from '../assets/partners/ualg-cria.webp';
import ualg from '../assets/partners/ualg.webp';
import { PARTNER_TIERS, type PartnerTier } from './partnerTiers';

export interface Partner {
  name: string;
  tier: PartnerTier;
  src: string;
  width: number;
  height: number;
}

const partner = (name: string, src: string, width: number, height: number): Partner => ({ name, tier: 'partner', src, width, height });

/**
 * A cópia que vai no site, para a secção nunca ficar vazia se a API falhar. A lista que vale é a do painel
 * (`GET /api/content/parceiros`).
 */
export const BUILT_IN_PARTNERS: readonly Partner[] = [
  partner('Universidade do Algarve', ualg, 600, 180),
  partner('Faculdade de Ciências e Tecnologia da Universidade do Algarve', fct, 590, 220),
  partner('Serviços de Ação Social da Universidade do Algarve', sas, 374, 135),
  partner('NEEEC', neeec, 600, 600),
  partner('Algarve Evolution', evolution, 590, 200),
  partner('UAlg Cria', cria, 550, 220),
  partner('Município de São Brás de Alportel', saoBras, 204, 68),
  partner('Agrupamento de Escolas Tomás Cabreira', tomas, 600, 300),
];

const isTier = (value: unknown): value is PartnerTier => PARTNER_TIERS.some((tier) => tier.key === value);

/** A resposta do servidor, ou `null` se não tem a forma combinada. */
export function parsePartners(raw: unknown): Partner[] | null {
  if (!Array.isArray(raw)) return null;
  const partners: Partner[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== 'object' || item === null) return null;
    const { name, tier, image_url: src, width, height } = item as Record<string, unknown>;
    if (typeof name !== 'string' || !isTier(tier) || typeof src !== 'string' || typeof width !== 'number' || typeof height !== 'number') {
      return null;
    }
    partners.push({ name, tier, src, width, height });
  }
  return partners;
}
