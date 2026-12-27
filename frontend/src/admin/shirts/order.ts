import type { Shirts } from './shirtsApi';

/** Quantas camisolas já têm tamanho, quantas faltam e quantas são ao todo. */
export function shirtTotals({ sizes, missing }: Shirts) {
  const chosen = sizes.reduce((sum, { count }) => sum + count, 0);
  return { chosen, missing: missing.length, total: chosen + missing.length };
}

/** A encomenda em texto, para enviar a quem faz as camisolas. */
export function orderText(shirts: Shirts): string {
  const { chosen, missing } = shirtTotals(shirts);
  return [
    'Camisolas ENEI 2027',
    '',
    ...shirts.sizes.map(({ size, count }) => `${size}: ${count}`),
    '',
    `Total: ${chosen}`,
    // Quem falta não vai na encomenda, mas quem a envia tem de o saber.
    ...(missing > 0 ? [`Ainda sem tamanho: ${missing}`] : []),
  ].join('\n');
}
