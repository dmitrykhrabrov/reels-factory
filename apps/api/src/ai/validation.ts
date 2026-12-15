import Ajv2020, { type ErrorObject } from 'ajv/dist/2020';
import {
  AI_SCHEMAS,
  type IdeaV1,
  type JobInput,
  type ScriptV1,
  type StoryboardV1,
  type TemplateDto,
} from '@reels/contracts';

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

export function validateStoryboardOutput(
  raw: string,
  template: TemplateDto,
  script: ScriptV1,
): ValidationResult<StoryboardV1> {
  const parsed = parseJsonObject(raw);
  if (!parsed.ok) return fail(parsed.issues, 'Модель вернула невалидный JSON');
  const issues = schemaIssues('storyboard.v1', parsed.value);
  if (issues.length > 0) return fail(issues, 'Ответ раскадровки не соответствует схеме storyboard.v1');

  const value = parsed.value as StoryboardV1;
  const extra: ValidationIssue[] = [];
  if (value.template_id !== template.id) {
    extra.push({ path: '/template_id', message: 'template_id не совпадает с шаблоном job' });
  }
  if (value.template_version !== template.version) {
    extra.push({ path: '/template_version', message: 'template_version не совпадает с версией шаблона job' });
  }
  if (value.scenes.length !== template.scene_count) {
    extra.push({
      path: '/scenes',
      message: `число сцен ${value.scenes.length} не равно scene_count шаблона (${template.scene_count})`,
    });
  }
  let expectedStart = 0;
  let total = 0;
  value.scenes.forEach((scene, index) => {
    if (scene.ordinal !== index + 1) {
      extra.push({ path: `/scenes/${index}/ordinal`, message: 'сцены должны быть пронумерованы подряд с 1' });
    }
    if (Math.abs(scene.start_sec - expectedStart) > 1e-6) {
      extra.push({
        path: `/scenes/${index}/start_sec`,
        message: `тайминг сцены должен начинаться с ${expectedStart}, получено ${scene.start_sec}`,
      });
    }
    expectedStart += scene.duration_sec;
    total += scene.duration_sec;
    const scriptScene = script.scenes.find((s) => s.ordinal === scene.ordinal);
    if (scriptScene && Math.abs(scriptScene.duration_sec - scene.duration_sec) > 1e-6) {
      extra.push({
        path: `/scenes/${index}/duration_sec`,
        message: 'длительность сцены раскадровки не совпадает со сценарием',
      });
    }
    for (const issue of invariantIssues([scene.visual_note])) {
      extra.push({ ...issue, path: `/scenes/${index}` });
    }
  });
  if (total > template.duration_sec + 1e-6) {
    extra.push({
      path: '/scenes',
      message: `суммарная длительность ${total} превышает длительность шаблона ${template.duration_sec}`,
    });
  }
  if (total > 30 + 1e-6) {
    extra.push({ path: '/scenes', message: 'суммарная длительность превышает 30 секунд' });
  }

  const templateSlots = new Map(template.slots.map((slot) => [slot.id, slot]));
  const seen = new Set<string>();
  for (const [index, slot] of value.slots.entries()) {
    const definition = templateSlots.get(slot.slot_id);
    if (!definition) {
      extra.push({ path: `/slots/${index}/slot_id`, message: `неизвестный слот шаблона: ${slot.slot_id}` });
      continue;
    }
    if (seen.has(slot.slot_id)) {
      extra.push({ path: `/slots/${index}/slot_id`, message: `слот ${slot.slot_id} заполнен более одного раза` });
    }
    seen.add(slot.slot_id);
    if (slot.content.length > definition.maxChars) {
      extra.push({
        path: `/slots/${index}/content`,
        message: `текст слота ${slot.slot_id} длиннее ${definition.maxChars} символов`,
      });
    }
    if (slot.scene_ordinal < 1 || slot.scene_ordinal > template.scene_count) {
      extra.push({
        path: `/slots/${index}/scene_ordinal`,
        message: `слот ${slot.slot_id} ссылается на несуществующую сцену`,
      });
    }
    for (const issue of invariantIssues([slot.content])) {
      extra.push({ ...issue, path: `/slots/${index}` });
    }
  }
  for (const slot of template.slots) {
    if (slot.required && !seen.has(slot.id)) {
      extra.push({ path: '/slots', message: `не заполнен обязательный слот ${slot.id}` });
    }
  }
  if (extra.length > 0) return fail(extra, 'Раскадровка нарушает контракт шаблона или инварианты');
  return { ok: true, value };
}
