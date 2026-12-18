import type { CompositionType } from '@reels/contracts';

/**
 * Remotion composition id допускает только a-z, A-Z, 0-9, CJK и '-' (без '_').
 * `composition_type` манифеста остаётся закрытым списком с подчёркиваниями;
 * для регистрации/selectComposition используется отдельный валидный id.
 */
export const REMOTION_COMPOSITION_IDS: Record<CompositionType, string> = {
  photo_slideshow: 'photo-slideshow',
  meme_caption: 'meme-caption',
  author_intro_memes: 'author-intro-memes',
  quote_card: 'quote-card',
};

/** Ограничение Remotion на id композиции (кириллица/CJK в allowlist не нужна). */
export const REMOTION_COMPOSITION_ID_PATTERN = /^[A-Za-z0-9-]+$/;

export function remotionCompositionId(compositionType: CompositionType): string {
  return REMOTION_COMPOSITION_IDS[compositionType];
}
