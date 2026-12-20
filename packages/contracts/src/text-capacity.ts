/**
 * D-13 / Q-S35-4=B, F-05/B2: справочная worst-case оценка текста для 4 типов.
 *
 * `pixelCap = floor(W * maxLines / (A_max * S_min * K))`, где:
 *  - W — ширина зоны роли (для подложки/медиа-фона за вычетом `2 * platePaddingPx`);
 *  - maxLines — `min(role.maxLines, slot.max_lines ?? role.maxLines)`;
 *  - A_max — максимальный advance в em среди разрешённых глифов шрифта/веса;
 *  - S_min — нижний предел шрифта роли (`fontSizeLowerBoundPx`);
 *  - K — `TEXT_WIDTH_SAFETY_FACTOR`.
 *
 * `design-code.v1` и safe zones не меняются: модуль только вычисляет оценку по
 * уже закреплённым значениям. `maxChars` — реалистичный бюджет версии шаблона;
 * требование `maxChars <= pixelCap` и эффективный лимит `min(maxChars, pixelCap)`
 * отменены (F-05/B2). Фактическая раскладка проверяется через `layoutText` и
 * `TEXT_OVERFLOW`, а не через этот worst-case предел.
 */
import {
  DESIGN_CODE_VERSION,
  DESIGN_CODE_V1,
  TEXT_WIDTH_SAFETY_FACTOR,
  getTextZoneSpec,
  type CompositionSlotRole,
  type CompositionType,
  type DesignCodeVersion,
} from './design-code';
import { FONT_ADVANCE_TABLES } from './font-advance';
import type { TemplateSpec } from './index';

const parsedAdvanceCache = new Map<string, number>();

/** Максимальный advance в em среди разрешённых глифов шрифта/веса. */
export function maxGlyphAdvanceEm(fontFamily: string, fontWeight: number): number {
  const family = FONT_ADVANCE_TABLES[fontFamily] ? fontFamily : 'DejaVu Sans';
  const bold = fontWeight >= 600;
  const cacheKey = `${family}:${bold ? 'bold' : 'regular'}`;
  const cached = parsedAdvanceCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const table = FONT_ADVANCE_TABLES[family];
  const encoded = table ? (bold ? table.bold : table.regular) : '1000';
  let maxUnits = 0;
  for (const part of encoded.split(',')) {
    const units = Number(part);
    if (Number.isFinite(units) && units > maxUnits) maxUnits = units;
  }
  const em = (maxUnits > 0 ? maxUnits : 1000) / 1000;
  parsedAdvanceCache.set(cacheKey, em);
  return em;
}

export interface PixelCapInput {
  role: CompositionSlotRole;
  fontFamily: string;
  fontWeight?: number;
  /** Не больше `maxLines` роли; по умолчанию — `maxLines` роли. */
  maxLines?: number;
  /** Текст на подложке/скриме (медиа-фон) — ширина минус внутренние отступы. */
  plate?: boolean;
  /** Версия дизайн-кода: v1 по умолчанию; v2 — для quote_card v6/list; v3 — F-18. */
  designCodeVersion?: DesignCodeVersion;
  /** F-18: тип композиции для резолвера зон design-code.v3. */
  compositionType?: CompositionType;
}

export function computePixelCap(input: PixelCapInput): number {
  const zone = getTextZoneSpec(input.role, input.designCodeVersion ?? DESIGN_CODE_VERSION, input.compositionType);
  if (!zone) throw new Error(`Роль ${input.role} недоступна в design-code`);
  const fontWeight = input.fontWeight ?? zone.fontWeight;
  const maxLines = Math.max(1, Math.min(zone.maxLines, input.maxLines ?? zone.maxLines));
  const width = zone.width - (input.plate === true ? 2 * DESIGN_CODE_V1.platePaddingPx : 0);
  const aMax = maxGlyphAdvanceEm(input.fontFamily, fontWeight);
  const sMin = zone.fontSizeLowerBoundPx;
  return Math.floor((width * maxLines) / (aMax * sMin * TEXT_WIDTH_SAFETY_FACTOR));
}

export interface SlotPixelCapacity {
  slotId: string;
  role: CompositionSlotRole;
  sceneOrdinal: number;
  pixelCap: number;
  maxLines: number;
  plate: boolean;
  /** `maxChars` слота из TemplateSpec, если задан. */
  maxChars: number | null;
}

/**
 * Справочные пиксельные ёмкости размещённых в композиции текстовых слотов.
 * Для слота в нескольких сценах берётся худший (минимальный) случай. Это
 * оценка, а не лимит: `maxChars` и фактическая раскладка проверяются отдельно.
 * Слоты вне композиции в карту не попадают — это отдельная ошибка валидации.
 */
export function compositionSlotCapacities(spec: TemplateSpec): Map<string, SlotPixelCapacity> {
  const result = new Map<string, SlotPixelCapacity>();
  if (!spec.composition || !Array.isArray(spec.composition.scenes)) return result;
  const fontFamily = spec.fonts?.[0] ?? 'DejaVu Sans';
  const version = spec.design_code_version ?? DESIGN_CODE_VERSION;
  const compositionType = spec.composition_type;
  const slotsById = new Map(spec.slots.map((slot) => [slot.id, slot]));
  for (const scene of spec.composition.scenes) {
    if (!scene || !Array.isArray(scene.text)) continue;
    const plate = scene.background?.type === 'media';
    for (const textSlot of scene.text) {
      if (!textSlot || typeof textSlot.slot_id !== 'string') continue;
      const zone = getTextZoneSpec(textSlot.role, version, compositionType);
      if (!zone) continue;
      const maxLines = Math.min(zone.maxLines, textSlot.max_lines ?? zone.maxLines);
      const pixelCap = computePixelCap({
        role: textSlot.role,
        fontFamily,
        maxLines,
        plate,
        designCodeVersion: version,
        ...(compositionType !== undefined ? { compositionType } : {}),
      });
      const specSlot = slotsById.get(textSlot.slot_id);
      const maxChars = specSlot?.kind === 'text' && typeof specSlot.maxChars === 'number' ? specSlot.maxChars : null;
      const previous = result.get(textSlot.slot_id);
      if (!previous) {
        result.set(textSlot.slot_id, {
          slotId: textSlot.slot_id,
          role: textSlot.role,
          sceneOrdinal: scene.ordinal,
          pixelCap,
          maxLines,
          plate,
          maxChars,
        });
        continue;
      }
      // Худший случай для слота в нескольких сценах (только справочный pixelCap).
      if (pixelCap < previous.pixelCap) {
        result.set(textSlot.slot_id, {
          ...previous,
          sceneOrdinal: scene.ordinal,
          pixelCap,
          maxLines: Math.min(previous.maxLines, maxLines),
          plate: previous.plate || plate,
          maxChars,
        });
      }
    }
  }
  return result;
}
