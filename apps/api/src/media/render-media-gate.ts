import type { TemplateMediaKind, TemplateMediaStatus } from '@reels/contracts';
import { templateMediaRightsSatisfied, type TemplateMediaRightsFacts } from './composition';

/**
 * F-20: повторная проверка медиа-ссылок RenderManifest v2 перед рендером.
 * Чистая функция без БД/ввода-вывода — общая для render-пути и unit-тестов.
 * Права: rights_confirmed ИЛИ owner_risk (как media-gate F-11/v1.5); owner_risk
 * не подменяет rights_confirmed. Остальные проверки (наличие, kind, active,
 * checksum, mute) не ослабляются.
 */
export interface RenderMediaAsset extends TemplateMediaRightsFacts {
  id: string;
  kind: TemplateMediaKind;
  status: TemplateMediaStatus;
  checksum: string;
}

export interface RenderMediaRef {
  asset_id: string;
  kind: TemplateMediaKind;
  checksum: string;
  mute: boolean;
}

export interface RenderMediaIssue {
  code: string;
  message: string;
}

export function validateRenderMediaAssets(
  manifest: { scenes: ReadonlyArray<{ ordinal: number; media: ReadonlyArray<RenderMediaRef> }> },
  assetsById: ReadonlyMap<string, RenderMediaAsset>,
): RenderMediaIssue[] {
  const issues: RenderMediaIssue[] = [];
  for (const scene of manifest.scenes) {
    for (const ref of scene.media) {
      const asset = assetsById.get(ref.asset_id);
      const context = `сцена ${scene.ordinal}, ассет ${ref.asset_id}`;
      if (!asset) {
        issues.push({ code: 'TEMPLATE_MEDIA_UNAVAILABLE', message: `Медиа недоступно: ${context}` });
        continue;
      }
      if (asset.kind !== ref.kind) {
        issues.push({ code: 'TEMPLATE_MEDIA_UNSUPPORTED', message: `kind медиа не совпадает с манифестом: ${context}` });
        continue;
      }
      if (asset.status !== 'active') {
        issues.push({ code: 'TEMPLATE_MEDIA_UNAVAILABLE', message: `Медиа архивировано: ${context}` });
        continue;
      }
      if (!templateMediaRightsSatisfied(asset)) {
        issues.push({ code: 'TEMPLATE_MEDIA_RIGHTS_REQUIRED', message: `Не подтверждены права на медиа: ${context}` });
        continue;
      }
      if (asset.checksum !== ref.checksum) {
        issues.push({
          code: 'TEMPLATE_MEDIA_CHECKSUM_MISMATCH',
          message: `checksum медиа не совпадает с манифестом: ${context}`,
        });
        continue;
      }
      if (ref.mute !== true) {
        issues.push({ code: 'TEMPLATE_AUDIO_UNSUPPORTED', message: `Звук фиксированных медиа запрещён: ${context}` });
      }
    }
  }
  return issues;
}
