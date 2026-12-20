import Ajv2020, { type ErrorObject } from 'ajv/dist/2020';
import {
  AI_SCHEMAS,
  findForbiddenCtaWordForms,
  type IdeaV1,
  type JobInput,
  type ScriptRevisionModelV3,
  type ScriptV1,
  type ScriptVariantContent,
  type ScriptVariantsModelV2,
  type StoryboardModelV2,
  type StoryboardV1,
  type TemplateDto,
  type TemplateSpec,
} from '@reels/contracts';
import { buildStoryboard } from '../media/storyboard';
import { checkTemplateCompatibility } from '../media/template-spec';

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: 'AI_INVALID_OUTPUT'; message: string; issues: ValidationIssue[] };

const ajv = new Ajv2020({ allErrors: true, strict: false });
for (const schema of Object.values(AI_SCHEMAS)) {
  ajv.addSchema(schema as object);
}

function ajvIssues(errors: ErrorObject[] | null | undefined): ValidationIssue[] {
  return (errors ?? []).map((e) => ({
    path: e.instancePath || e.schemaPath,
    message: e.message ?? 'нарушение JSON-схемы',
  }));
}

function schemaIssues(schemaId: string, value: unknown): ValidationIssue[] {
  const validate = ajv.getSchema(schemaId);
  if (!validate) return [{ path: schemaId, message: 'JSON-схема не найдена' }];
  const ok = validate(value);
  return ok ? [] : ajvIssues(validate.errors);
}

function parseJsonObject(raw: string): { ok: true; value: unknown } | { ok: false; issues: ValidationIssue[] } {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, issues: [{ path: '$', message: 'ожидался JSON-объект' }] };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, issues: [{ path: '$', message: 'ответ не является валидным JSON' }] };
  }
}

/**
 * Инварианты психологии и продукта: без диагноза, лечения, медицинских обещаний.
 * Это не полноценная смысловая проверка; окончательное решение — за человеком.
 */
const FORBIDDEN_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /диагноз/i, label: 'упоминание диагноза' },
  { pattern: /у\s+вас\s+(депрессия|травма|расстройство|тревожн|пограничн)/i, label: 'диагноз в форме утверждения' },
  { pattern: /леч(ит|ат|у|ишь|им|ите|ение|ения|ению|ебн|ится|ился|илась|или)/i, label: 'лечение/медицинское обещание' },
  { pattern: /вылеч/i, label: 'обещание излечения' },
  { pattern: /таблетк/i, label: 'назначение таблеток' },
  { pattern: /препарат/i, label: 'назначение препаратов' },
  { pattern: /схем[а-яё]*\s+терап/i, label: 'схема терапии' },
  { pattern: /гарантир[а-яё]*\s+(результат|эффект|излечен|выздоровлен)/i, label: 'гарантия результата' },
  { pattern: /медицинск[а-яё]*\s+(обещан|гарант)/i, label: 'медицинское обещание' },
];

export function findInvariantViolations(texts: Array<string | null | undefined>): string[] {
  const found: string[] = [];
  for (const text of texts) {
    if (!text) continue;
    for (const { pattern, label } of FORBIDDEN_PATTERNS) {
      if (pattern.test(text) && !found.includes(label)) found.push(label);
    }
  }
  return found;
}

function invariantIssues(texts: Array<string | null | undefined>): ValidationIssue[] {
  return findInvariantViolations(texts).map((label) => ({ path: 'invariants', message: label }));
}

/**
 * D-14: запрещённые призывы «сохрани/поделись» (формализованный список
 * словоформ). Инфинитивы `сохранить`/`поделиться` не входят в список и не
 * блокируются. Проверяются idea/script/storyboard/CTA.
 */
function ctaBanIssues(texts: Array<{ text: string | null | undefined; path: string; label?: string }>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const item of texts) {
    if (!item.text) continue;
    const forms = findForbiddenCtaWordForms(item.text);
    if (forms.length > 0) {
      issues.push({
        path: item.path,
        message: `${item.label ? `${item.label}: ` : ''}запрещённый призыв «сохрани/поделись» (${forms.join(', ')})`,
      });
    }
  }
  return issues;
}

function fail(issues: ValidationIssue[], message = 'Ответ модели не прошёл проверку'): ValidationResult<never> {
  return { ok: false, code: 'AI_INVALID_OUTPUT', message, issues };
}

export function validateIdeaOutput(raw: string, input: JobInput): ValidationResult<IdeaV1> {
  const parsed = parseJsonObject(raw);
  if (!parsed.ok) return fail(parsed.issues, 'Модель вернула невалидный JSON');
  const issues = schemaIssues('idea.v1', parsed.value);
  if (issues.length > 0) return fail(issues, 'Ответ идеи не соответствует схеме idea.v1');

  const value = parsed.value as IdeaV1;
  const extra: ValidationIssue[] = [];
  const link = input.link?.trim() ?? '';
  value.ideas.forEach((idea, index) => {
    for (const ref of idea.source_refs) {
      if (!link) {
        extra.push({ path: `/ideas/${index}/source_refs`, message: 'источник указан, хотя ссылка в запросе не задана' });
      } else if (ref !== link) {
        extra.push({ path: `/ideas/${index}/source_refs`, message: 'источник не совпадает со ссылкой из запроса' });
      }
    }
    const texts = [idea.title, idea.hook, idea.angle, idea.summary];
    for (const issue of invariantIssues(texts)) {
      extra.push({ ...issue, path: `/ideas/${index}${issue.path === 'invariants' ? '' : `/${issue.path}`}` });
    }
    for (const issue of ctaBanIssues([
      { text: idea.title, path: `/ideas/${index}/title` },
      { text: idea.hook, path: `/ideas/${index}/hook` },
      { text: idea.angle, path: `/ideas/${index}/angle` },
      { text: idea.summary, path: `/ideas/${index}/summary` },
    ])) {
      extra.push(issue);
    }
  });
  if (extra.length > 0) return fail(extra, 'Идеи нарушают правила источников или инварианты');
  return { ok: true, value };
}

export function validateScriptOutput(raw: string, template: TemplateDto): ValidationResult<ScriptV1> {
  const parsed = parseJsonObject(raw);
  if (!parsed.ok) return fail(parsed.issues, 'Модель вернула невалидный JSON');
  const issues = schemaIssues('script.v1', parsed.value);
  if (issues.length > 0) return fail(issues, 'Ответ сценария не соответствует схеме script.v1');

  const value = parsed.value as ScriptV1;
  const extra: ValidationIssue[] = [];
  if (value.scenes.length !== template.scene_count) {
    extra.push({
      path: '/scenes',
      message: `число сцен ${value.scenes.length} не равно scene_count шаблона (${template.scene_count})`,
    });
  }
  value.scenes.forEach((scene, index) => {
    if (scene.ordinal !== index + 1) {
      extra.push({ path: `/scenes/${index}/ordinal`, message: 'сцены должны быть пронумерованы подряд с 1' });
    }
    for (const issue of invariantIssues([scene.text, scene.visual_note])) {
      extra.push({ ...issue, path: `/scenes/${index}` });
    }
    for (const issue of ctaBanIssues([
      { text: scene.text, path: `/scenes/${index}/text` },
      { text: scene.visual_note, path: `/scenes/${index}/visual_note` },
    ])) {
      extra.push(issue);
    }
  });
  const total = value.scenes.reduce((sum, scene) => sum + scene.duration_sec, 0);
  if (total > template.duration_sec + 1e-6) {
    extra.push({
      path: '/scenes',
      message: `суммарная длительность ${total} превышает длительность шаблона ${template.duration_sec}`,
    });
  }
  if (total > 30 + 1e-6) {
    extra.push({ path: '/scenes', message: 'суммарная длительность превышает 30 секунд' });
  }
  if (extra.length > 0) return fail(extra, 'Сценарий нарушает контракт шаблона или инварианты');
  return { ok: true, value };
}

/**
 * D-15/F-08: единая проверка текстовых слотов (slot_id/content) против
 * замороженного шаблона и его снимка: неизвестные/дубли/обязательные слоты,
 * инварианты, CTA-бан, maxChars и фактическая раскладка (B2), права/активность,
 * привязка к сценам композиции. Возвращает собранную backend-раскадровку —
 * сцены/тайминги/фон/медиа берутся из шаблона, а не из ответа модели.
 */
function validateSlotSet(
  template: TemplateDto,
  script: ScriptV1 | null,
  spec: TemplateSpec | undefined,
  slots: ReadonlyArray<{ slot_id: string; content: string }>,
  pathPrefix: string,
): { issues: ValidationIssue[]; storyboard: StoryboardV1 } {
  const issues: ValidationIssue[] = [];
  const templateSlots = new Map(template.slots.map((slot) => [slot.id, slot]));
  const seen = new Set<string>();
  for (const [index, slot] of slots.entries()) {
    if (!templateSlots.has(slot.slot_id)) {
      issues.push({
        path: `${pathPrefix}/slots/${index}/slot_id`,
        message: `неизвестный слот шаблона: ${slot.slot_id}`,
      });
    }
    if (seen.has(slot.slot_id)) {
      issues.push({
        path: `${pathPrefix}/slots/${index}/slot_id`,
        message: `слот ${slot.slot_id} заполнен более одного раза`,
      });
    }
    seen.add(slot.slot_id);
    for (const issue of invariantIssues([slot.content])) {
      issues.push({ ...issue, path: `${pathPrefix}/slots/${index}/content` });
    }
    for (const issue of ctaBanIssues([
      { text: slot.content, path: `${pathPrefix}/slots/${index}/content`, label: `слот ${slot.slot_id}` },
    ])) {
      issues.push(issue);
    }
  }
  for (const slot of template.slots) {
    if (slot.required && !seen.has(slot.id)) {
      issues.push({ path: `${pathPrefix}/slots`, message: `не заполнен обязательный слот ${slot.id}` });
    }
  }
  if (issues.length > 0) {
    // Собираем раскадровку только для возврата/совместимости пути; ошибки уже есть.
    return { issues, storyboard: buildStoryboard(template, script, spec, slots) };
  }

  const storyboard = buildStoryboard(template, script, spec, slots);
  if (spec) {
    const scriptDurationSec = script?.scenes.reduce((sum, scene) => sum + Number(scene.duration_sec || 0), 0);
    const compatible = checkTemplateCompatibility(spec, storyboard, {
      templateId: template.id,
      templateVersion: template.version,
      scriptDurationSec,
      requireTemplateMatch: true,
    });
    if (!compatible.ok) {
      for (const error of compatible.errors) {
        const scenePath =
          error.slot_id !== undefined
            ? `${pathPrefix}/slots/${Math.max(0, storyboard.slots.findIndex((slot) => slot.slot_id === error.slot_id))}/content`
            : error.scene_ordinal !== undefined
              ? `${pathPrefix}/scenes/${Math.max(0, error.scene_ordinal - 1)}`
              : `${pathPrefix}/slots`;
        issues.push({
          path: scenePath,
          message: `${error.code}: ${error.message}${error.scene_ordinal !== undefined ? ` (сцена ${error.scene_ordinal})` : ''}${
            error.slot_id !== undefined ? ` (слот ${error.slot_id})` : ''
          }`,
        });
      }
    }
  } else {
    // Фолбэк без снимка TemplateSpec (legacy-совместимость не требуется, но
    // базовые проверки контракта шаблона сохраняем).
    for (const [index, slot] of slots.entries()) {
      const definition = templateSlots.get(slot.slot_id);
      if (definition && slot.content.length > definition.maxChars) {
        issues.push({
          path: `${pathPrefix}/slots/${index}/content`,
          message: `текст слота ${slot.slot_id} длиннее ${definition.maxChars} символов`,
        });
      }
    }
    if (storyboard.scenes.length !== template.scene_count) {
      issues.push({
        path: `${pathPrefix}/scenes`,
        message: `число сцен ${storyboard.scenes.length} не равно scene_count шаблона (${template.scene_count})`,
      });
    }
  }
  return { issues, storyboard };
}

/**
 * D-15: модель на storyboard для 4 типов возвращает только текстовые слоты
 * (`storyboard.v2`). Сцены/тайминги/фон/медиа backend собирает из замороженной
 * версии шаблона. D-13/F-05/B2: переполнение по maxChars или фактической
 * раскладке — ошибка слот/сцена и retry (ValidationResult); worst-case pixelCap
 * в проверке не участвует. Возвращается готовая раскадровка.
 *
 * F-08: отдельная LLM-стадия storyboard больше не вызывается; функция остаётся
 * backend-контрактом слотов (используется unit-тестами/совместимостью).
 */
export function validateStoryboardOutput(
  raw: string,
  template: TemplateDto,
  script: ScriptV1 | null,
  spec?: TemplateSpec,
): ValidationResult<StoryboardV1> {
  const parsed = parseJsonObject(raw);
  if (!parsed.ok) return fail(parsed.issues, 'Модель вернула невалидный JSON');
  const issues = schemaIssues('storyboard.v2', parsed.value);
  if (issues.length > 0) return fail(issues, 'Ответ раскадровки не соответствует схеме storyboard.v2');

  const value = parsed.value as StoryboardModelV2;
  const checked = validateSlotSet(template, script, spec, value.slots, '');
  if (checked.issues.length > 0) {
    return fail(checked.issues, 'Раскадровка нарушает контракт шаблона или инварианты');
  }
  return { ok: true, value: checked.storyboard };
}

/**
 * F-08: script.v2 — 2 slot-ready-варианта сценария. Каждый вариант проверяется
 * тем же контрактом слотов/лимитов/раскладки, что и storyboard.v2; сцены и
 * тайминги не возвращаются моделью. Ошибки — с путём `/variants/{i}` и слотом.
 */
export function validateScriptVariantsOutput(
  raw: string,
  template: TemplateDto,
  spec?: TemplateSpec,
): ValidationResult<ScriptVariantContent[]> {
  const parsed = parseJsonObject(raw);
  if (!parsed.ok) return fail(parsed.issues, 'Модель вернула невалидный JSON');
  const schemaErrors = schemaIssues('script.v2', parsed.value);
  if (schemaErrors.length > 0) return fail(schemaErrors, 'Ответ сценария не соответствует схеме script.v2');

  const value = parsed.value as ScriptVariantsModelV2;
  const issues: ValidationIssue[] = [];
  for (const [index, variant] of value.variants.entries()) {
    const checked = validateSlotSet(template, null, spec, variant.slots, `/variants/${index}`);
    issues.push(...checked.issues);
  }
  if (issues.length > 0) return fail(issues, 'Варианты сценария нарушают контракт шаблона или инварианты');
  return { ok: true, value: value.variants.map((variant) => ({ slots: variant.slots })) };
}

/**
 * F-08: script.v3 — новая версия одного slot-ready-варианта (ревизия промптом).
 */
export function validateScriptRevisionOutput(
  raw: string,
  template: TemplateDto,
  spec?: TemplateSpec,
): ValidationResult<ScriptVariantContent> {
  const parsed = parseJsonObject(raw);
  if (!parsed.ok) return fail(parsed.issues, 'Модель вернула невалидный JSON');
  const schemaErrors = schemaIssues('script.v3', parsed.value);
  if (schemaErrors.length > 0) return fail(schemaErrors, 'Ответ ревизии сценария не соответствует схеме script.v3');

  const value = parsed.value as ScriptRevisionModelV3;
  const checked = validateSlotSet(template, null, spec, value.slots, '');
  if (checked.issues.length > 0) return fail(checked.issues, 'Ревизия сценария нарушает контракт шаблона или инварианты');
  return { ok: true, value: { slots: value.slots } };
}

/**
 * F-08: backend mapping выбранного slot-ready-варианта в storyboard.v2 без
 * LLM-storyboard. Проверяет слоты/maxChars/layout и возвращает раскадровку.
 */
export function validateScriptVariantSlots(
  slots: ReadonlyArray<{ slot_id: string; content: string }>,
  template: TemplateDto,
  spec?: TemplateSpec,
): ValidationResult<StoryboardV1> {
  const checked = validateSlotSet(template, null, spec, slots, '');
  if (checked.issues.length > 0) {
    return fail(checked.issues, 'Выбранный вариант сценария нарушает контракт шаблона или инварианты');
  }
  return { ok: true, value: checked.storyboard };
}
