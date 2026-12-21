import {
  buildFallbackStyleSnapshot,
  styleLevelsFromSettings,
  type JobSettings,
  type JobStyleMetadata,
  type JobStyleSnapshot,
  type StylePromptLevels,
  type StyleVariants,
} from '@reels/contracts';

/**
 * F-16: снимок стиля для job. Новый job всегда имеет styleSnapshot (user или
 * fallback). Старый job (style_snapshot = null) не переписывается: fallback
 * строится в памяти из его settings, включая маппинг 0–5→1–3.
 */
export function resolveJobStyleSnapshot(job: {
  styleSnapshot: JobStyleSnapshot | null | undefined;
  settings: unknown;
}): JobStyleSnapshot {
  if (job.styleSnapshot) return job.styleSnapshot;
  return buildFallbackStyleSnapshot(job.settings);
}

/**
 * Безопасные metadata job detail. Тексты style_prompt/variant_texts добавляются
 * ТОЛЬКО при includeTexts=true (владелец job: job.createdBy === user.id).
 */
export function styleMetadataOf(
  snapshot: JobStyleSnapshot | null | undefined,
  includeTexts = false,
): JobStyleMetadata | null {
  if (!snapshot) return null;
  const metadata: JobStyleMetadata = {
    source: snapshot.source,
    version_id: snapshot.version_id,
    version: snapshot.version,
    levels: snapshot.levels,
  };
  if (includeTexts) {
    metadata.style_prompt = snapshot.style_prompt;
    metadata.variant_texts = snapshot.variant_texts;
  }
  return metadata;
}

/** Снимок из активной версии пользователя для уровней job. */
export function snapshotFromVersion(
  version: {
    id: string;
    version: number;
    variants: unknown;
    stylePrompt: string | null;
  },
  levels: StylePromptLevels,
): JobStyleSnapshot {
  const variants = version.variants as StyleVariants;
  return {
    source: 'user',
    version_id: version.id,
    version: version.version,
    levels,
    variant_texts: {
      humor: variants.humor[String(levels.humor) as '1' | '2' | '3'],
      harshness: variants.harshness[String(levels.harshness) as '1' | '2' | '3'],
      formality: variants.formality[String(levels.formality) as '1' | '2' | '3'],
    },
    style_prompt: version.stylePrompt,
  };
}

export type { JobSettings, JobStyleMetadata, StylePromptLevels, StyleVariants };
export { styleLevelsFromSettings };
