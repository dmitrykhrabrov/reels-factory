import {
  COMPOSITION_TYPE_MEDIA_RULES,
  COMPOSITION_TRANSITIONS,
  DESIGN_CODE_V1,
  DESIGN_CODE_V2_VERSION,
  DESIGN_CODE_VERSION,
  KEN_BURNS_LIMITS,
  compositionRoleAllowlistFor,
  compositionTypeForLegacy,
  getTextZoneSpec,
  isAllowedFont,
  isCompositionType,
  isDesignCodeVersion,
  isTransitionDurationValid,
  isValidHexColor,
  resolveMediaTextColor,
  resolveTextColor,
  type CompositionSlotRole,
  type CompositionTransition,
  type CompositionType,
  type DesignCodeVersion,
  type TemplateMediaKind,
  type TemplateMediaStatus,
  type TemplateSpec,
} from '@reels/contracts';

/**
 * Валидация композиционного конфига версии шаблона (TZ §3.6) и использования
 * фиксированных медиа (TZ §4.3). Чистые функции без БД/ввода-вывода: медиа
 * передаются картой метаданных; ошибки — с кодом, сценой/слотом/ассетом.
 * Модуль общий для создания версии (API) и повторной проверки перед рендером.
 */
export interface CompositionIssue {
  code: string;
  message: string;
  scene_ordinal?: number;
  slot_id?: string;
  asset_id?: string;
  path?: string;
}

export interface CompositionAssetMeta {
  kind: TemplateMediaKind;
  status: TemplateMediaStatus;
  rightsConfirmed: boolean;
  /** F-11/v1.5: owner_risk — общее исключение из проверки прав (флаг/основание/кто/когда). */
  ownerRisk?: boolean;
  checksum: string;
  durationSec: number | null;
}

export type CompositionAssetMap = ReadonlyMap<string, CompositionAssetMeta>;

/**
 * F-11/v1.5: факты прав фиксированного медиа-ассета для общего правила
 * «rights_confirmed ИЛИ owner_risk». owner_risk — явное исключение из проверок
 * прав, но не подмена rights_confirmed: оба основания учитываются только с
 * доказательствами (права + основание / флаг + основание + кто + когда).
 */
export interface TemplateMediaRightsFacts {
  rightsConfirmed: boolean;
  rights: string;
  rightsBasis: string;
  ownerRisk: boolean;
  ownerRiskBasis: string;
  ownerRiskBy: string | null;
  ownerRiskAt: Date | null;
}

/** Права подтверждены: флаг + заполненные права и основание. */
export function templateMediaRightsConfirmed(facts: TemplateMediaRightsFacts): boolean {
  return facts.rightsConfirmed && facts.rights.trim().length > 0 && facts.rightsBasis.trim().length > 0;
}

/** owner_risk — явное исключение: флаг + основание + кто + когда. */
export function templateMediaOwnerRisk(facts: TemplateMediaRightsFacts): boolean {
  return (
    facts.ownerRisk &&
    facts.ownerRiskBasis.trim().length > 0 &&
    facts.ownerRiskBy !== null &&
    facts.ownerRiskAt !== null
  );
}

/** Единое media-gate правило: rights_confirmed ИЛИ owner_risk. */
export function templateMediaRightsSatisfied(facts: TemplateMediaRightsFacts): boolean {
  return templateMediaRightsConfirmed(facts) || templateMediaOwnerRisk(facts);
}

type PlainObject = Record<string, unknown>;

const SCENE_KEYS = new Set(['ordinal', 'duration_sec', 'transition', 'transition_duration_sec', 'background', 'media', 'text', 'ken_burns']);
const MEDIA_KEYS = new Set(['asset_id', 'checksum', 'order', 'in_sec', 'out_sec', 'mute', 'fit', 'position']);
const TEXT_KEYS = new Set(['slot_id', 'role', 'max_lines']);
const BACKGROUND_KEYS = new Set(['type', 'color']);
const KEN_BURNS_KEYS = new Set(['scale_from', 'scale_to', 'pan_x', 'pan_y']);
const COMPOSITION_KEYS = new Set(['timing_source', 'scenes']);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_RE = /^[0-9a-f]{64}$/;

function isRecord(value: unknown): value is PlainObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unknownKeys(value: PlainObject, allowed: Set<string>): string[] {
  return Object.keys(value).filter((key) => !allowed.has(key));
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function issue(
  code: string,
  message: string,
  context: Partial<Omit<CompositionIssue, 'code' | 'message'>> = {},
): CompositionIssue {
  return { code, message, ...context };
}

function sceneRef(scene: unknown, index: number): number | undefined {
  if (isRecord(scene) && typeof scene.ordinal === 'number' && Number.isInteger(scene.ordinal)) return scene.ordinal;
  return index + 1;
}

function mediaKindAllowed(type: CompositionType, kind: TemplateMediaKind): boolean {
  return COMPOSITION_TYPE_MEDIA_RULES[type].allowedKinds.includes(kind);
}

/**
 * Структурная проверка версии шаблона 4 типов: тип/дизайн-код, category↔type,
 * сцены/длительности/переходы, слоты/роли, фон, медиа-ссылки, ken_burns, палитра,
 * шрифты и контраст. Не проверяет состояние ассетов в БД (см. validateCompositionAssets).
 */
export function validateCompositionStructure(spec: TemplateSpec): CompositionIssue[] {
  const issues: CompositionIssue[] = [];
  const hasAnyS35Field =
    spec.composition_type !== undefined ||
    spec.design_code_version !== undefined ||
    spec.composition !== undefined;
  if (!hasAnyS35Field) return issues;

  const rawType = spec.composition_type;
  if (rawType === undefined) {
    issues.push(issue('TEMPLATE_INVALID', 'composition_type обязателен вместе с composition'));
    return issues;
  }
  if (!isCompositionType(rawType)) {
    issues.push(issue('COMPOSITION_UNSUPPORTED', `Неизвестный тип композиции: ${String(rawType)}`));
    return issues;
  }
  const compositionType: CompositionType = rawType;

  if (spec.design_code_version === undefined) {
    issues.push(issue('TEMPLATE_INVALID', 'design_code_version обязателен'));
  } else if (!isDesignCodeVersion(spec.design_code_version)) {
    issues.push(issue('COMPOSITION_UNSUPPORTED', `Неподдерживаемая версия дизайн-кода: ${String(spec.design_code_version)}`));
  } else if (spec.design_code_version === DESIGN_CODE_V2_VERSION && compositionType !== 'quote_card') {
    issues.push(
      issue(
        'COMPOSITION_UNSUPPORTED',
        `design-code.v2 — только для quote_card (получено ${compositionType}); остальные типы используют design-code.v1/design-code.v3/design-code.v4`,
      ),
    );
  }
  const designCodeVersion: DesignCodeVersion = isDesignCodeVersion(spec.design_code_version)
    ? spec.design_code_version
    : DESIGN_CODE_VERSION;

  // Маппинг legacy: category/style должны однозначно соответствовать типу.
  const mapped = compositionTypeForLegacy(spec.category, spec.visualStyle);
  if (mapped === null) {
    issues.push(
      issue('TEMPLATE_INVALID', `Категория/стиль ${spec.category}/${spec.visualStyle} не переводятся в поддерживаемый тип композиции`),
    );
  } else if (mapped !== compositionType) {
    issues.push(
      issue(
        'TEMPLATE_INVALID',
        `composition_type ${compositionType} не согласован с category/style (${spec.category}/${spec.visualStyle} → ${mapped})`,
      ),
    );
  }

  if (spec.composition === undefined) {
    issues.push(issue('TEMPLATE_INVALID', 'composition обязателен вместе с composition_type'));
    return issues;
  }

  // Все слоты новых версий 4 типов — текстовые.
  const slotById = new Map(spec.slots.map((slot) => [slot.id, slot]));
  for (const slot of spec.slots) {
    if (slot.kind !== 'text') {
      issues.push(
        issue('TEMPLATE_INVALID', `Слот ${slot.id} имеет не-текстовый kind=${slot.kind}; в версиях 4 типов допустимы только текстовые слоты`, {
          slot_id: slot.id,
        }),
      );
    }
  }

  // Шрифты/палитра по дизайн-коду.
  if (spec.fonts.length < 1 || spec.fonts.length > DESIGN_CODE_V1.maxFontsPerVideo) {
    issues.push(issue('TEMPLATE_INVALID', `fonts: 1–${DESIGN_CODE_V1.maxFontsPerVideo} шрифта`));
  }
  for (const font of spec.fonts) {
    if (!isAllowedFont(font)) {
      issues.push(issue('TEMPLATE_INVALID', `Шрифт ${font} не входит в allowlist дизайн-кода`, { path: 'fonts' }));
    }
  }
  if (spec.colorPalette.length < DESIGN_CODE_V1.paletteMinColors || spec.colorPalette.length > DESIGN_CODE_V1.paletteMaxColors) {
    issues.push(
      issue(
        'TEMPLATE_INVALID',
        `colorPalette: ${DESIGN_CODE_V1.paletteMinColors}–${DESIGN_CODE_V1.paletteMaxColors} цвета (2 основных + 1 акцент)`,
      ),
    );
  }
  for (const color of spec.colorPalette) {
    if (!isValidHexColor(color)) {
      issues.push(issue('TEMPLATE_INVALID', `Некорректный цвет палитры: ${color}`, { path: 'colorPalette' }));
    }
  }

  if (!isRecord(spec.composition)) {
    issues.push(issue('TEMPLATE_INVALID', 'composition: ожидается объект'));
    return issues;
  }
  const composition = spec.composition;
  for (const key of unknownKeys(composition, COMPOSITION_KEYS)) {
    issues.push(issue('TEMPLATE_INVALID', `composition: неизвестное поле ${key}`, { path: `composition.${key}` }));
  }
  if (composition.timing_source !== 'template') {
    issues.push(issue('TEMPLATE_INVALID', 'composition.timing_source: только "template"'));
  }
  if (!Array.isArray(composition.scenes)) {
    issues.push(issue('TEMPLATE_INVALID', 'composition.scenes: ожидается массив'));
    return issues;
  }
  const scenes = composition.scenes as unknown[];
  if (scenes.length < DESIGN_CODE_V1.minScenes || scenes.length > DESIGN_CODE_V1.maxScenes) {
    issues.push(
      issue('TEMPLATE_INVALID', `composition.scenes: ${DESIGN_CODE_V1.minScenes}–${DESIGN_CODE_V1.maxScenes} сцен (сейчас ${scenes.length})`),
    );
  }
  if (scenes.length !== spec.sceneCount) {
    issues.push(issue('TEMPLATE_INVALID', `sceneCount=${spec.sceneCount} не равен числу сцен конфига (${scenes.length})`));
  }

  const allowedRoles = new Set<CompositionSlotRole>(compositionRoleAllowlistFor(compositionType, designCodeVersion));
  const referencedSlots = new Set<string>();
  const uniqueAssetIds = new Set<string>();
  let totalDuration = 0;
  let hasCta = false;

  for (const [index, rawScene] of scenes.entries()) {
    const ordinal = sceneRef(rawScene, index);
    const ctx = { scene_ordinal: ordinal };
    if (!isRecord(rawScene)) {
      issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: ожидается объект`, ctx));
      continue;
    }
    for (const key of unknownKeys(rawScene, SCENE_KEYS)) {
      issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: неизвестное поле ${key}`, { ...ctx, path: `scenes[${index}].${key}` }));
    }
    if (rawScene.ordinal !== index + 1) {
      issues.push(issue('TEMPLATE_INVALID', `Сцена ${index + 1}: ordinal должен идти подряд 1..N (сейчас ${String(rawScene.ordinal)})`, ctx));
    }
    const duration = rawScene.duration_sec;
    if (!finiteNumber(duration) || duration <= 0) {
      issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: duration_sec должен быть > 0`, ctx));
    } else {
      totalDuration += duration;
    }

    const transition = rawScene.transition;
    if (typeof transition !== 'string' || !(COMPOSITION_TRANSITIONS as readonly string[]).includes(transition)) {
      issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: недопустимый transition ${String(transition)}`, ctx));
    } else if (!isTransitionDurationValid(transition as CompositionTransition, Number(rawScene.transition_duration_sec))) {
      issues.push(
        issue('TEMPLATE_INVALID', `Сцена ${ordinal}: недопустимая длительность перехода ${String(rawScene.transition_duration_sec)} для ${transition}`, ctx),
      );
    }

    // Фон.
    const background = rawScene.background;
    let backgroundIsMedia = false;
    if (!isRecord(background)) {
      issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: background обязателен`, ctx));
    } else {
      for (const key of unknownKeys(background, BACKGROUND_KEYS)) {
        issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: неизвестное поле background.${key}`, { ...ctx, path: `scenes[${index}].background.${key}` }));
      }
      if (background.type === 'color') {
        if (!isValidHexColor(background.color)) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: background.color должен быть #RRGGBB`, ctx));
        }
      } else if (background.type === 'media') {
        backgroundIsMedia = true;
        if (background.color !== undefined) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: background media не содержит color`, ctx));
        }
      } else {
        issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: background.type только color|media`, ctx));
      }
    }

    // Текст.
    const rawText = rawScene.text;
    if (!Array.isArray(rawText) || rawText.length < 1) {
      issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: text должен содержать 1..n текстовых слотов`, ctx));
    } else {
      for (const [textIndex, rawTextSlot] of rawText.entries()) {
        if (!isRecord(rawTextSlot)) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: text[${textIndex}] ожидается объект`, ctx));
          continue;
        }
        for (const key of unknownKeys(rawTextSlot, TEXT_KEYS)) {
          issues.push(
            issue('TEMPLATE_INVALID', `Сцена ${ordinal}: неизвестное поле text.${key}`, {
              ...ctx,
              path: `scenes[${index}].text[${textIndex}].${key}`,
            }),
          );
        }
        const slotId = typeof rawTextSlot.slot_id === 'string' ? rawTextSlot.slot_id : '';
        if (!slotId) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: text[${textIndex}].slot_id обязателен`, ctx));
          continue;
        }
        const specSlot = slotById.get(slotId);
        if (!specSlot) {
          issues.push(
            issue('TEMPLATE_INVALID', `Сцена ${ordinal}: слот ${slotId} не существует в TemplateSpec.slots`, {
              ...ctx,
              slot_id: slotId,
            }),
          );
        } else if (specSlot.kind !== 'text') {
          issues.push(
            issue('TEMPLATE_INVALID', `Сцена ${ordinal}: слот ${slotId} должен быть kind=text`, {
              ...ctx,
              slot_id: slotId,
            }),
          );
        }
        if (referencedSlots.has(slotId)) {
          issues.push(issue('TEMPLATE_INVALID', `Слот ${slotId} указан в композиции более одного раза`, { ...ctx, slot_id: slotId }));
        }
        referencedSlots.add(slotId);
        const role = rawTextSlot.role;
        if (typeof role !== 'string' || !(allowedRoles as Set<string>).has(role)) {
          issues.push(
            issue('TEMPLATE_INVALID', `Сцена ${ordinal}, слот ${slotId}: роль ${String(role)} недопустима для ${compositionType}`, {
              ...ctx,
              slot_id: slotId,
            }),
          );
        } else {
          if (role === 'cta') hasCta = true;
          const zone = getTextZoneSpec(role as CompositionSlotRole, designCodeVersion, compositionType);
          if (!zone) {
            issues.push(
              issue('TEMPLATE_INVALID', `Сцена ${ordinal}, слот ${slotId}: роль ${String(role)} недоступна в ${designCodeVersion}`, {
                ...ctx,
                slot_id: slotId,
              }),
            );
          } else if (rawTextSlot.max_lines !== undefined) {
            const maxLines = rawTextSlot.max_lines;
            if (!Number.isInteger(maxLines) || (maxLines as number) < 1 || (maxLines as number) > zone.maxLines) {
              issues.push(
                issue('TEMPLATE_INVALID', `Сцена ${ordinal}, слот ${slotId}: max_lines должно быть 1–${zone.maxLines}`, {
                  ...ctx,
                  slot_id: slotId,
                }),
              );
            }
          }
        }
      }
    }

    // Медиа-ссылки.
    const rawMedia = rawScene.media;
    const mediaCount = Array.isArray(rawMedia) ? rawMedia.length : 0;
    if (rawMedia !== undefined && !Array.isArray(rawMedia)) {
      issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: media должен быть массивом`, ctx));
    }
    if (Array.isArray(rawMedia)) {
      const orders = new Set<number>();
      for (const [mediaIndex, rawMediaRef] of rawMedia.entries()) {
        if (!isRecord(rawMediaRef)) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: media[${mediaIndex}] ожидается объект`, ctx));
          continue;
        }
        for (const key of unknownKeys(rawMediaRef, MEDIA_KEYS)) {
          issues.push(
            issue('TEMPLATE_INVALID', `Сцена ${ordinal}: неизвестное поле media.${key}`, {
              ...ctx,
              path: `scenes[${index}].media[${mediaIndex}].${key}`,
            }),
          );
        }
        const assetId = rawMediaRef.asset_id;
        if (typeof assetId !== 'string' || !UUID_RE.test(assetId)) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: media.asset_id должен быть UUID`, ctx));
        } else {
          uniqueAssetIds.add(assetId);
        }
        if (typeof rawMediaRef.checksum !== 'string' || !SHA256_RE.test(rawMediaRef.checksum)) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: media.checksum должен быть SHA-256 hex`, ctx));
        }
        const order = rawMediaRef.order;
        if (!Number.isInteger(order) || (order as number) < 1) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: media.order должен быть целым ≥ 1`, ctx));
        } else if (orders.has(order as number)) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: дубль media.order ${String(order)}`, ctx));
        } else {
          orders.add(order as number);
        }
        const inSec = rawMediaRef.in_sec;
        const outSec = rawMediaRef.out_sec;
        if (inSec !== undefined && (!finiteNumber(inSec) || inSec < 0)) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: media.in_sec должен быть ≥ 0`, ctx));
        }
        if (outSec !== undefined && (!finiteNumber(outSec) || outSec < 0)) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: media.out_sec должен быть ≥ 0`, ctx));
        }
        if (finiteNumber(inSec) && finiteNumber(outSec) && outSec <= inSec) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: media.out_sec должен быть больше in_sec`, ctx));
        }
        if (rawMediaRef.mute !== true) {
          issues.push(
            issue('TEMPLATE_AUDIO_UNSUPPORTED', `Сцена ${ordinal}: звук фиксированных медиа запрещён, mute должен быть true`, ctx),
          );
        }
        if (rawMediaRef.fit !== 'cover' && rawMediaRef.fit !== 'contain') {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: media.fit только cover|contain`, ctx));
        }
        if (rawMediaRef.position !== 'center' && rawMediaRef.position !== 'top' && rawMediaRef.position !== 'bottom') {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: media.position только center|top|bottom`, ctx));
        }
      }
    }

    if (backgroundIsMedia && mediaCount === 0) {
      issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: background=media требует медиа сцены`, ctx));
    }
    if (mediaCount === 0) {
      if (compositionType !== 'quote_card') {
        const sceneText = Array.isArray(rawText) ? rawText : [];
        const hasCtaRole = sceneText.some(
          (t) => isRecord(t) && t.role === 'cta',
        );
        if (!hasCtaRole) {
          issues.push(
            issue('TEMPLATE_MEDIA_REQUIRED', `Сцена ${ordinal}: для ${compositionType} нужен медиа-ассет (допустим цветной фон только у CTA-сцены)`, ctx),
          );
        }
      }
    }

    // Ken Burns — в пределах дизайн-кода.
    if (rawScene.ken_burns !== undefined) {
      if (!isRecord(rawScene.ken_burns)) {
        issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: ken_burns ожидается объект`, ctx));
      } else {
        for (const key of unknownKeys(rawScene.ken_burns, KEN_BURNS_KEYS)) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: неизвестное поле ken_burns.${key}`, ctx));
        }
        const { scale_from: scaleFrom, scale_to: scaleTo, pan_x: panX, pan_y: panY } = rawScene.ken_burns;
        if (
          !finiteNumber(scaleFrom) ||
          !finiteNumber(scaleTo) ||
          scaleFrom < KEN_BURNS_LIMITS.minScale ||
          scaleTo > KEN_BURNS_LIMITS.maxScale ||
          scaleFrom > scaleTo
        ) {
          issues.push(
            issue(
              'TEMPLATE_INVALID',
              `Сцена ${ordinal}: ken_burns.scale должен быть ${KEN_BURNS_LIMITS.minScale}–${KEN_BURNS_LIMITS.maxScale} и не убывать`,
              ctx,
            ),
          );
        }
        if (panX !== undefined && (!finiteNumber(panX) || Math.abs(panX) > KEN_BURNS_LIMITS.maxPan)) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: ken_burns.pan_x вне ±${KEN_BURNS_LIMITS.maxPan}`, ctx));
        }
        if (panY !== undefined && (!finiteNumber(panY) || Math.abs(panY) > KEN_BURNS_LIMITS.maxPan)) {
          issues.push(issue('TEMPLATE_INVALID', `Сцена ${ordinal}: ken_burns.pan_y вне ±${KEN_BURNS_LIMITS.maxPan}`, ctx));
        }
      }
    }
  }

  if (scenes.length >= DESIGN_CODE_V1.minScenes) {
    if (Math.abs(totalDuration - spec.durationSec) > 0.001) {
      issues.push(
        issue(
          'TEMPLATE_INVALID',
          `Сумма длительностей сцен (${Math.round(totalDuration * 1000) / 1000}с) не равна durationSec шаблона (${spec.durationSec}с)`,
        ),
      );
    }
    if (totalDuration > DESIGN_CODE_V1.maxDurationSec + 0.001) {
      issues.push(issue('TEMPLATE_INVALID', `Сумма длительностей сцен превышает ${DESIGN_CODE_V1.maxDurationSec}с`));
    }
  }
  if (!hasCta) {
    issues.push(issue('TEMPLATE_INVALID', 'В композиции нет CTA-слота (role=cta)'));
  }
  if (designCodeVersion === DESIGN_CODE_V2_VERSION && compositionType === 'quote_card') {
    // F-09/F-12 / TZ §2.1.1, §3.5: quote_card v6 — 4 сцены
    // (hook → quote|list → source+caption одной сценой B → CTA).
    if (scenes.length !== 4) {
      issues.push(
        issue('TEMPLATE_INVALID', 'quote_card v6/design-code.v2: нужно 4 сцены (hook → quote → source/caption → CTA)'),
      );
    }
    const sceneRoles = new Map<number, CompositionSlotRole[]>();
    for (const [index, rawScene] of scenes.entries()) {
      if (!isRecord(rawScene) || !Array.isArray(rawScene.text)) continue;
      const ordinal = sceneRef(rawScene, index) ?? index + 1;
      const roles: CompositionSlotRole[] = [];
      for (const rawTextSlot of rawScene.text) {
        if (isRecord(rawTextSlot) && typeof rawTextSlot.role === 'string') {
          roles.push(rawTextSlot.role as CompositionSlotRole);
        }
      }
      sceneRoles.set(ordinal, roles);
    }
    const rolesOf = (ordinal: number): CompositionSlotRole[] => sceneRoles.get(ordinal) ?? [];
    const listOnly = (ordinal: number): boolean => {
      const roles = rolesOf(ordinal);
      return roles.length === 1 && (roles[0] === 'quote' || roles[0] === 'list');
    };
    if (!(rolesOf(1).length === 1 && rolesOf(1)[0] === 'hook')) {
      issues.push(issue('TEMPLATE_INVALID', 'quote_card v6/design-code.v2: сцена 1 должна содержать только hook', { scene_ordinal: 1 }));
    }
    if (!listOnly(2)) {
      issues.push(issue('TEMPLATE_INVALID', 'quote_card v6/design-code.v2: сцена 2 должна содержать quote или list', { scene_ordinal: 2 }));
    }
    const third = [...rolesOf(3)].sort();
    if (!(third.length === 2 && third[0] === 'caption' && third[1] === 'source')) {
      issues.push(
        issue(
          'TEMPLATE_INVALID',
          'quote_card v6/design-code.v2: сцена 3 содержит две зоны в одной сцене (B) — source и caption',
          { scene_ordinal: 3 },
        ),
      );
    }
    if (!(rolesOf(4).length === 1 && rolesOf(4)[0] === 'cta')) {
      issues.push(issue('TEMPLATE_INVALID', 'quote_card v6/design-code.v2: сцена 4 должна содержать только CTA', { scene_ordinal: 4 }));
    }
  }
  // F-05/B2: maxChars — реалистичный бюджет версии; pixelCap — справочная
  // оценка. Требование maxChars <= pixelCap отменено, шаблон с большим
  // maxChars не отклоняется из-за worst-case оценки.
  // Все текстовые слоты версии должны быть размещены в сценах: иначе слот
  // заполняется моделью, но молча не отрисовывается (запрещено TZ §2.2/§3.1).
  for (const slot of spec.slots) {
    if (!referencedSlots.has(slot.id)) {
      issues.push(
        issue('TEMPLATE_INVALID', `Слот ${slot.id} не размещён ни в одной сцене композиции`, { slot_id: slot.id }),
      );
    }
  }

  // Количество уникальных ассетов по типу.
  const rule = COMPOSITION_TYPE_MEDIA_RULES[compositionType];
  if (uniqueAssetIds.size < rule.minUniqueAssets || uniqueAssetIds.size > rule.maxUniqueAssets) {
    issues.push(
      issue(
        'TEMPLATE_INVALID',
        `Для ${compositionType} нужно ${rule.minUniqueAssets}–${rule.maxUniqueAssets} фиксированных медиа (сейчас ${uniqueAssetIds.size})`,
      ),
    );
  }

  // Контраст: для цветного фона нужен цвет палитры ≥4.5:1; для фото/видео — подложка.
  if (Array.isArray(composition.scenes)) {
    for (const [index, rawScene] of composition.scenes.entries()) {
      if (!isRecord(rawScene)) continue;
      const ordinal = sceneRef(rawScene, index);
      const background = rawScene.background;
      const rawText = rawScene.text;
      if (!isRecord(background) || !Array.isArray(rawText) || rawText.length === 0) continue;
      if (background.type === 'color' && isValidHexColor(background.color)) {
        if (resolveTextColor(background.color, spec.colorPalette) === null) {
          issues.push(
            issue(
              'TEMPLATE_INVALID',
              `Сцена ${ordinal}: ни один цвет палитры не даёт контраст ≥${DESIGN_CODE_V1.contrastMin}:1 к фону ${background.color}`,
              { scene_ordinal: ordinal },
            ),
          );
        }
      } else if (background.type === 'media') {
        if (resolveMediaTextColor(spec.colorPalette) === null) {
          issues.push(
            issue(
              'TEMPLATE_INVALID',
              `Сцена ${ordinal}: палитра/подложка не дают контраст ≥${DESIGN_CODE_V1.contrastMin}:1 для текста на медиа`,
              { scene_ordinal: ordinal },
            ),
          );
        }
      }
    }
  }

  return issues;
}

/**
 * Проверка ссылок композиции на фиксированные медиа: существование/активность/
 * права/checksum/kind/лимит длительности. Карта `assets` — активные и архивные
 * записи своего профиля; отсутствующий id — TEMPLATE_MEDIA_UNAVAILABLE.
 */
export function validateCompositionAssets(spec: TemplateSpec, assets: CompositionAssetMap): CompositionIssue[] {
  const issues: CompositionIssue[] = [];
  if (!isCompositionType(spec.composition_type) || !isRecord(spec.composition)) return issues;
  const compositionType = spec.composition_type;
  const scenes = spec.composition.scenes;
  if (!Array.isArray(scenes)) return issues;
  const rule = COMPOSITION_TYPE_MEDIA_RULES[compositionType];
  const uniqueAssets = new Map<string, CompositionAssetMeta>();
  const sceneTransitions = new Map<number, string>();
  const sceneAssetKinds = new Map<number, Set<TemplateMediaKind>>();

  for (const [index, rawScene] of scenes.entries()) {
    if (!isRecord(rawScene) || !Array.isArray(rawScene.media)) continue;
    const ordinal = sceneRef(rawScene, index) ?? index + 1;
    sceneTransitions.set(ordinal, typeof rawScene.transition === 'string' ? rawScene.transition : '');
    for (const rawRef of rawScene.media) {
      if (!isRecord(rawRef) || typeof rawRef.asset_id !== 'string') continue;
      const assetId = rawRef.asset_id;
      const asset = assets.get(assetId);
      const ctx = { scene_ordinal: ordinal, asset_id: assetId };
      if (!asset) {
        issues.push(issue('TEMPLATE_MEDIA_UNAVAILABLE', `Сцена ${ordinal}: медиа-ассет ${assetId} не найден`, ctx));
        continue;
      }
      uniqueAssets.set(assetId, asset);
      const sceneKinds = sceneAssetKinds.get(ordinal) ?? new Set<TemplateMediaKind>();
      sceneKinds.add(asset.kind);
      sceneAssetKinds.set(ordinal, sceneKinds);
      if (asset.status !== 'active') {
        issues.push(issue('TEMPLATE_MEDIA_UNAVAILABLE', `Сцена ${ordinal}: медиа-ассет ${assetId} архивирован`, ctx));
      }
      if (!asset.rightsConfirmed && asset.ownerRisk !== true) {
        issues.push(issue('TEMPLATE_MEDIA_RIGHTS_REQUIRED', `Сцена ${ordinal}: у медиа-ассета ${assetId} не подтверждены права`, ctx));
      }
      if (typeof rawRef.checksum === 'string' && asset.checksum !== rawRef.checksum) {
        issues.push(
          issue('TEMPLATE_MEDIA_CHECKSUM_MISMATCH', `Сцена ${ordinal}: checksum медиа-ассета ${assetId} не совпадает с версией`, ctx),
        );
      }
      if (!mediaKindAllowed(compositionType, asset.kind)) {
        issues.push(
          issue(
            'TEMPLATE_MEDIA_UNSUPPORTED',
            `Сцена ${ordinal}: kind=${asset.kind} недопустим для ${compositionType}`,
            ctx,
          ),
        );
      }
      if (
        asset.durationSec !== null &&
        finiteNumber(rawRef.out_sec) &&
        rawRef.out_sec > asset.durationSec + 0.001
      ) {
        issues.push(
          issue('TEMPLATE_INVALID', `Сцена ${ordinal}: out_sec медиа ${assetId} больше длительности ассета`, ctx),
        );
      }
    }
  }

  const uniqueKinds = new Set([...uniqueAssets.values()].map((asset) => asset.kind));
  if (rule.requiresAuthorVideo && !uniqueKinds.has('author_video')) {
    issues.push(issue('TEMPLATE_MEDIA_REQUIRED', `Для ${compositionType} нужно авторское видео (author_video)`));
  }
  if (rule.requiresMeme && !uniqueKinds.has('meme')) {
    issues.push(issue('TEMPLATE_MEDIA_REQUIRED', `Для ${compositionType} нужен хотя бы один мем (meme)`));
  }

  if (compositionType === 'author_intro_memes') {
    // F-11/v1.5: ровно один author_video + ровно один meme — два разных asset_id,
    // без склейки и без двух авторских видео.
    const authorIds = [...uniqueAssets.entries()].filter(([, asset]) => asset.kind === 'author_video').map(([id]) => id);
    const memeIds = [...uniqueAssets.entries()].filter(([, asset]) => asset.kind === 'meme').map(([id]) => id);
    if (authorIds.length !== 1) {
      issues.push(
        issue(
          'TEMPLATE_MEDIA_UNSUPPORTED',
          `author_intro_memes: нужен ровно один author_video (два разных клипа), сейчас ${authorIds.length}`,
        ),
      );
    }
    if (memeIds.length !== 1) {
      issues.push(
        issue(
          'TEMPLATE_MEDIA_UNSUPPORTED',
          `author_intro_memes: нужен ровно один meme (два разных клипа), сейчас ${memeIds.length}`,
        ),
      );
    }
    // Переход между авторским видео и мемом — только cut (TZ §3.4/F-11).
    const ordinals = [...sceneAssetKinds.keys()].sort((a, b) => a - b);
    for (let i = 1; i < ordinals.length; i += 1) {
      const current = ordinals[i]!;
      const prev = sceneAssetKinds.get(ordinals[i - 1]!) ?? new Set<TemplateMediaKind>();
      const cur = sceneAssetKinds.get(current) ?? new Set<TemplateMediaKind>();
      const authorToMeme = prev.has('author_video') && cur.has('meme');
      const memeToAuthor = prev.has('meme') && cur.has('author_video');
      if ((authorToMeme || memeToAuthor) && sceneTransitions.get(current) !== 'cut') {
        issues.push(
          issue(
            'TEMPLATE_INVALID',
            `author_intro_memes: переход между author_video и meme в сцене ${current} должен быть cut`,
            { scene_ordinal: current },
          ),
        );
      }
    }
  }
  return issues;
}

/** Структурная + ассетная проверка версии. */
export function validateCompositionVersion(spec: TemplateSpec, assets: CompositionAssetMap): CompositionIssue[] {
  const structural = validateCompositionStructure(spec);
  // Принципиальные ошибки структуры (неизвестный тип/сцены) не маскируем ассетными.
  if (structural.some((item) => item.code === 'COMPOSITION_UNSUPPORTED')) return structural;
  return [...structural, ...validateCompositionAssets(spec, assets)];
}

/** Собирает уникальные asset_id из композиции (для загрузки метаданных). */
export function compositionAssetIds(composition: unknown): string[] {
  const ids = new Set<string>();
  if (!isRecord(composition) || !Array.isArray(composition.scenes)) return [];
  for (const scene of composition.scenes) {
    if (!isRecord(scene) || !Array.isArray(scene.media)) continue;
    for (const ref of scene.media) {
      if (isRecord(ref) && typeof ref.asset_id === 'string') ids.add(ref.asset_id);
    }
  }
  return [...ids].sort();
}

export function firstCompositionIssue(issues: CompositionIssue[]): CompositionIssue | null {
  return issues[0] ?? null;
}
