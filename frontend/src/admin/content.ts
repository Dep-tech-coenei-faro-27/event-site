// O que os ecrãs do conteúdo do site (parceiros, equipa) têm em comum fora do que se vê.
import { number, type Raw } from './parse';

export const NAME_MAX_LENGTH = 120;

export interface ImageLimits {
  maxBytes: number;
  maxSide: number;
}

export const parseImageLimits = (raw: Raw): ImageLimits => ({
  maxBytes: number(raw.max_bytes, 'max_bytes'),
  maxSide: number(raw.max_side, 'max_side'),
});

/**
 * O que o servidor de certeza recusa, para nem se enviar; o conteúdo é ele que confirma.
 * `subject`: «O logótipo», «A fotografia».
 */
export function imageProblem(file: File, subject: string, { maxBytes }: ImageLimits): string | null {
  if (file.type !== 'image/webp') return `${subject} tem de ser WebP.`;
  if (file.size > maxBytes) return `${subject} não pode passar ${Math.floor(maxBytes / 1024)} KB.`;
  return null;
}
