import {
  DESIGN_CODE_V1,
  TEXT_ZONE_SPECS,
  compositionTypeForCategory,
  layoutText,
  type CompositionSlotRole,
  type TextLayoutResult,
} from '@reels/contracts';

/**
 * S35-01 / B35-01: раскладка текста legacy RenderManifest v1 для ffmpeg-пути
 * уже созданных v1-версий. v1-манифест не содержит ролей слотов и layout,
 * поэтому роль выбирается детерминированно по legacy-категории шаблона:
 * `quote`/`quote_micro` → зона `quote`, остальные → `main`. Формулы переноса,
 * автоуменьшения, лимитов строк/высоты и safe zones — те же `design-code.v1`
 * (`layoutText`), что и для v2. Схема v1 при этом не меняется: layout
 * вычисляется при рендере, старые манифесты не переписываются.
 */
export type LegacyTextRole = Extract<CompositionSlotRole, 'main' | 'quote'>;

export function legacyTextRoleForCategory(category: string | undefined | null): LegacyTextRole {
  const compositionType = typeof category === 'string' ? compositionTypeForCategory(category) : null;
  return compositionType === 'quote_card' ? 'quote' : 'main';
}

export interface LegacySceneTextLayout extends TextLayoutResult {
  /** Дополнительный интервал между строками для ffmpeg drawtext (px). */
  lineSpacingPx: number;
  /** Верх текстового блока внутри зоны (px); для диагностики/тестов. */
  topPx: number;
  /** Подложка/скрим из design-code.v1. */
  plate: { color: string; opacity: number; paddingPx: number };
}

/**
 * Детерминированная раскладка текста сцены v1. Кириллица и длинные слова
 * переносятся по пиксельной ширине зоны, размер уменьшается шагом 4 px до
 * нижней границы роли; если не помещается — `fits=false` (`TEXT_OVERFLOW`
 * вызывающий код обязан превратить в явную ошибку, без обрезки).
 *
 * Метрики — `DejaVu Sans` (самый широкий из allowlist design-code.v1), а
 * ffmpeg-путь предпочитает тот же шрифт; это даёт запас по ширине и не
 * позволяет тексту выйти за safe zones.
 */
export function layoutLegacySceneText(input: {
  text: string;
  category?: string | null;
  fontFamily?: string;
}): LegacySceneTextLayout {
  const role = legacyTextRoleForCategory(input.category);
  const zone = TEXT_ZONE_SPECS[role];
  const fontFamily = input.fontFamily ?? 'DejaVu Sans';
  const layout = layoutText({
    text: input.text,
    role,
    fontFamily,
    plate: true,
  });
  const lineSpacingPx = Math.max(0, Math.round(layout.fontSizePx * (layout.lineHeight - 1)));
  const topPx = zone.y + Math.max(0, Math.round((zone.height - layout.blockHeightPx) / 2));
  return {
    ...layout,
    lineSpacingPx,
    topPx,
    plate: {
      color: DESIGN_CODE_V1.plate.color,
      opacity: DESIGN_CODE_V1.plate.opacity,
      paddingPx: DESIGN_CODE_V1.platePaddingPx,
    },
  };
}

function escapeFilterValue(value: string): string {
  return value.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

/**
 * Собирает фильтр drawtext для одной сцены v1 из уже проверенной раскладки:
 * готовые строки (перенос по пиксельной ширине) пишутся в textfile, размер и
 * интерлиньяж берутся из layout, y центрирует блок в зоне design-code, подложка
 * и её отступы — из design-code.v1 (контраст ≥4.5:1 на худшем фоне).
 */
export function buildLegacyDrawtextFilter(input: {
  layout: LegacySceneTextLayout;
  textFile: string;
  fontFile: string | null;
}): string {
  const zone = input.layout.role === 'list' ? undefined : TEXT_ZONE_SPECS[input.layout.role];
  if (!zone) throw new Error(`Legacy-раскладка не поддерживает роль ${input.layout.role}`);
  const fontArg = input.fontFile
    ? `fontfile='${escapeFilterValue(input.fontFile)}':`
    : 'font=Sans:';
  return [
    `drawtext=${fontArg}textfile='${escapeFilterValue(input.textFile)}'`,
    'expansion=none',
    'fontcolor=white',
    `fontsize=${input.layout.fontSizePx}`,
    `line_spacing=${input.layout.lineSpacingPx}`,
    'x=(w-text_w)/2',
    `y=${zone.y}+(${zone.height}-text_h)/2`,
    'box=1',
    `boxcolor=black@${input.layout.plate.opacity}`,
    `boxborderw=${input.layout.plate.paddingPx}`,
  ].join(':');
}
