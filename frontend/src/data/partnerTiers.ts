/** Os níveis, pela ordem em que o site e o painel os mostram. */
export const PARTNER_TIERS = [
  { key: 'diamond', label: 'Diamond' },
  { key: 'gold', label: 'Gold' },
  { key: 'silver', label: 'Silver' },
  { key: 'partner', label: 'Parceiros' },
] as const;
export type PartnerTier = (typeof PARTNER_TIERS)[number]['key'];
