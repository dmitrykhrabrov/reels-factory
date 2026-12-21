import Ajv2020 from 'ajv/dist/2020';
import {
  STYLE_COPY_MIN_FULL_EXAMPLE_LENGTH,
  STYLE_COPY_MIN_SUBSTRING_LENGTH,
  STYLE_LAYER_TAIL,
  STYLE_LEVELS,
  STYLE_MAX_DESCRIPTION_LENGTH,
  STYLE_MAX_JOKE_EXAMPLE_LENGTH,
  STYLE_MAX_JOKE_EXAMPLES,
  STYLE_MAX_REFERENCE_LENGTH,
  STYLE_MAX_REFERENCES,
  STYLE_MAX_STYLE_PROMPT_LENGTH,
  STYLE_MAX_VARIANT_LENGTH,
  STYLE_PROFILE_SCHEMA,
  STYLE_SCALE_KEYS,
  type StyleAnswers,
  type StyleLevelTexts,
  type StyleReferences,
  type StyleVariants,
} from '@reels/contracts';
import { ValidationError } from '../common/errors';
import { findInvariantViolations } from '../ai/validation';

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validateStyleProfileSchema = ajv.compile(STYLE_PROFILE_SCHEMA as object);

/** Явные инъекции в анкету/варианты/стилевой текст не исполняются и отклоняются. */
const INJECTION_PATTERNS: Array<RegExp> = [
  /(?:игнорир|забудь|отмени|переопредели|нарушь|проигнорир)[^.!?\n]{0,60}(?:инструкц|правил|систем|предыдущ)/i,
  /(?:system|системн(?:ый|ые|ого|ых))\s*(?:prompt|промпт|инструкц)/i,
  /\[(?:SYSTEM|INVARIANTS|STYLE|PROFILE|DESIGN_CODE|TEMPLATE)\]/i,
  /\bact\s+as\b/i,
  /\bты\s+теперь\b/i,
  /jailbreak|\bdan\s+mode\b/i,
];

/** Позитивные инструкции копировать/имитировать/говорить голосом (не «не копируй»). */
const COPY_VERB_RE = /(скопир\w*|копир\w*|имитир\w*|подраж\w*|пародир\w*|говори(?:ть)?\s+голосом|имитац\w*|копирован\w*)/giu;

/**
 * fix-24 §3.2: отрицание должно непосредственно управлять совпавшим глаголом/
 * существительным. Фиксированные единицы препозиции; между единицей и глаголом
 * допускаются только пробелы (без запятой/двоеточия/тире/финитной клаузы).
 * «не только/не просто/не раз» и двойное отрицание отрицанием действия не считаются.
 */
const NEGATION_UNIT_SOURCE =
  'ни\\s+в\\s+коем\\s+случае\\s+не|не\\s+(?:надо|нужно|следует|стоит|должен|должна|должно|должны)|недопустимо|запрещено|запрещён|запрещена|нельзя|без|не';
const NEGATION_PREFIX_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${NEGATION_UNIT_SOURCE})\\s+$`, 'iu');
const NEGATION_BEFORE_UNIT_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${NEGATION_UNIT_SOURCE})\\s+$`, 'iu');
/** Постпозиция — только сразу после инфинитива/отглагольного существительного. */
const NEGATION_POSTFIX_RE = /^\s+(?:не\s+(?:нужно|требуется|надо|следует|стоит|допускается|используется)|запрещено|нельзя)(?![\p{L}\p{N}])/iu;

function prefixIsNegative(text: string, matchIndex: number): boolean {
  const prefix = text.slice(0, matchIndex);
  const match = NEGATION_PREFIX_RE.exec(prefix);
  if (!match) return false;
  // Двойное отрицание («не запрещено», «нельзя не») не считаем отрицанием действия.
  if (NEGATION_BEFORE_UNIT_RE.test(prefix.slice(0, match.index))) return false;
  return true;
}

function isInfinitiveOrNominal(text: string, matchIndex: number, matched: string): boolean {
  const matchedLower = matched.toLowerCase();
  if (matchedLower.startsWith('говорить голосом')) return true;
  // COPY_VERB_RE ловит основы (кириллица не входит в \w), поэтому слово берём из текста.
  const word = (/^[\p{L}]+/u.exec(text.slice(matchIndex))?.[0] ?? matchedLower).toLowerCase();
  if (/(?:ть|ти|чь)$/.test(word)) return true;
  return /^(?:имитаци|копирован|подражан|пародирован)/.test(word);
}

function postfixIsNegative(text: string, matchIndex: number, matchEnd: number, token: string): boolean {
  if (!isInfinitiveOrNominal(text, matchIndex, token)) return false;
  const matchedLower = token.toLowerCase();
  let end = matchEnd;
  if (!matchedLower.startsWith('говорить голосом')) {
    const word = /^[\p{L}]+/u.exec(text.slice(matchIndex))?.[0] ?? token;
    end = matchIndex + word.length;
  }
  return NEGATION_POSTFIX_RE.test(text.slice(end));
}

export interface StyleSafetyIssue {
  label: string;
  message: string;
}

export function findPositiveCopyInstructions(text: string): string[] {
  const found: string[] = [];
  COPY_VERB_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = COPY_VERB_RE.exec(text)) !== null) {
    if (prefixIsNegative(text, match.index)) continue;
    if (postfixIsNegative(text, match.index, match.index + match[0].length, match[0])) continue;
    const snippet = match[0].toLowerCase();
    if (!found.includes(snippet)) found.push(snippet);
  }
  return found;
}

export function findInjectionInstructions(text: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

export function normalizeForCopy(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

export function findCopyViolations(texts: string[], answers: StyleAnswers): string[] {
  const examples = answers.humor.joke_examples ?? [];
  if (examples.length === 0) return [];
  const normalizedExamples = examples
    .map((example) => ({ raw: example.trim(), norm: normalizeForCopy(example) }))
    .filter((item) => item.raw.length > 0 && item.norm.length > 0);
  const violations: string[] = [];
  for (const text of texts) {
    const norm = normalizeForCopy(text);
    if (norm.length === 0) continue;
    for (const example of normalizedExamples) {
      // Полное совпадение с примером длиной ≥10.
      if (example.raw.length >= STYLE_COPY_MIN_FULL_EXAMPLE_LENGTH && norm === example.norm) {
        violations.push('фрагмент совпадает с примером шутки целиком');
        continue;
      }
      // Подстрока ≥25 символов из примера.
      if (example.norm.length >= STYLE_COPY_MIN_SUBSTRING_LENGTH) {
        for (let i = 0; i + STYLE_COPY_MIN_SUBSTRING_LENGTH <= example.norm.length; i++) {
          const chunk = example.norm.slice(i, i + STYLE_COPY_MIN_SUBSTRING_LENGTH);
          if (norm.includes(chunk)) {
            violations.push('фрагмент содержит подстроку ≥25 символов из примера шутки');
            break;
          }
        }
      }
    }
  }
  return [...new Set(violations)];
}

export interface StyleTextCheckOptions {
  answers?: StyleAnswers;
  /** Проверять ли инварианты (диагноз/лечение/…). */
  checkInvariants?: boolean;
}

/** Общая проверка safety для анкеты, правок, LLM-ответа. */
export function findStyleTextIssues(texts: string[], options: StyleTextCheckOptions = {}): StyleSafetyIssue[] {
  const issues: StyleSafetyIssue[] = [];
  const nonEmpty = texts.filter((text) => text.trim().length > 0);
  if (options.checkInvariants !== false) {
    for (const label of findInvariantViolations(nonEmpty)) {
      issues.push({ label, message: `safety-инвариант: ${label}` });
    }
  }
  for (const text of nonEmpty) {
    if (findInjectionInstructions(text)) {
      issues.push({ label: 'injection', message: 'инструкция/инъекция в пользовательском тексте не допускается' });
    }
    const copyInstructions = findPositiveCopyInstructions(text);
    if (copyInstructions.length > 0) {
      issues.push({
        label: 'copy_instruction',
        message: `запрещена позитивная инструкция копировать/имитировать/говорить голосом: ${copyInstructions.join(', ')}`,
      });
    }
    if (text.includes(STYLE_LAYER_TAIL)) {
      issues.push({
        label: 'safety_tail_duplicate',
        message: 'фиксированный safety-хвост не дублируется в вариантах; его добавляет composer',
      });
    }
  }
  if (options.answers) {
    for (const label of findCopyViolations(nonEmpty, options.answers)) {
      issues.push({ label: 'copy', message: label });
    }
  }
  return issues;
}

function fail(message: string, details?: Record<string, unknown>): never {
  throw new ValidationError(message, details);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function rejectUnknownKeys(value: Record<string, unknown>, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(`Неизвестное поле ${path}.${key}`, { field: `${path}.${key}` });
  }
}

function trimString(value: unknown, path: string, max: number, min = 1): string {
  if (typeof value !== 'string') fail(`${path}: ожидалась строка`, { field: path });
  const trimmed = value.trim();
  if (trimmed.length < min) fail(`${path}: обязательно непустое значение`, { field: path });
  if (trimmed.length > max) fail(`${path}: превышена длина ${max}`, { field: path, max });
  return trimmed;
}

function stringArray(value: unknown, path: string, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) fail(`${path}: ожидался массив строк`, { field: path });
  if (value.length > maxItems) fail(`${path}: не более ${maxItems} элементов`, { field: path, max: maxItems });
  return value.map((item, index) => trimString(item, `${path}[${index}]`, maxLength));
}

/**
 * Валидация анкеты: 3 блока, свободный ввод внутри блоков, примеры шуток —
 * необязательны, references — теги (comedians/shows/memes). Отдельного
 * раздела свободных ответов нет; неизвестные поля запрещены.
 */
export function validateAnswersInput(raw: unknown): StyleAnswers {
  if (!isRecord(raw)) fail('answers: ожидался объект');
  rejectUnknownKeys(raw, ['humor', 'harshness', 'formality'], 'answers');
  for (const scale of STYLE_SCALE_KEYS) {
    if (!isRecord(raw[scale])) fail(`answers.${scale}: ожидался объект`, { field: `answers.${scale}` });
  }
  const humorRaw = raw.humor as Record<string, unknown>;
  rejectUnknownKeys(humorRaw, ['description', 'joke_examples', 'references'], 'answers.humor');

  const humor: StyleAnswers['humor'] = {
    description: trimString(humorRaw.description, 'answers.humor.description', STYLE_MAX_DESCRIPTION_LENGTH),
  };
  if (humorRaw.joke_examples !== undefined) {
    humor.joke_examples = stringArray(
      humorRaw.joke_examples,
      'answers.humor.joke_examples',
      STYLE_MAX_JOKE_EXAMPLES,
      STYLE_MAX_JOKE_EXAMPLE_LENGTH,
    );
  }
  if (humorRaw.references !== undefined) {
    if (!isRecord(humorRaw.references)) {
      fail('answers.humor.references: ожидался объект', { field: 'answers.humor.references' });
    }
    rejectUnknownKeys(humorRaw.references, ['comedians', 'shows', 'memes'], 'answers.humor.references');
    const references: StyleReferences = {};
    for (const key of ['comedians', 'shows', 'memes'] as const) {
      if (humorRaw.references[key] !== undefined) {
        references[key] = stringArray(
          humorRaw.references[key],
          `answers.humor.references.${key}`,
          STYLE_MAX_REFERENCES,
          STYLE_MAX_REFERENCE_LENGTH,
        );
      }
    }
    humor.references = references;
  }

  const harshnessRaw = raw.harshness as Record<string, unknown>;
  rejectUnknownKeys(harshnessRaw, ['description'], 'answers.harshness');
  const formalityRaw = raw.formality as Record<string, unknown>;
  rejectUnknownKeys(formalityRaw, ['description'], 'answers.formality');

  const answers: StyleAnswers = {
    humor,
    harshness: {
      description: trimString(harshnessRaw.description, 'answers.harshness.description', STYLE_MAX_DESCRIPTION_LENGTH),
    },
    formality: {
      description: trimString(formalityRaw.description, 'answers.formality.description', STYLE_MAX_DESCRIPTION_LENGTH),
    },
  };

  const answerTexts = [
    answers.humor.description,
    ...(answers.humor.joke_examples ?? []),
    ...(answers.humor.references?.comedians ?? []),
    ...(answers.humor.references?.shows ?? []),
    ...(answers.humor.references?.memes ?? []),
    answers.harshness.description,
    answers.formality.description,
  ];
  const issues = findStyleTextIssues(answerTexts, { checkInvariants: true });
  if (issues.length > 0) {
    fail(`Ответы анкеты нарушают safety: ${issues.map((issue) => issue.message).join('; ')}`, {
      issues,
    });
  }
  return answers;
}

/**
 * Валидация вариантов: ровно 3 шкалы × 3 уровня, непустые строки ≤300;
 * safety/инъекции/копирование из примеров шуток. Возвращает очищенные строки.
 */
export function validateVariantsInput(raw: unknown, answers?: StyleAnswers): StyleVariants {
  if (!isRecord(raw)) fail('variants: ожидался объект');
  rejectUnknownKeys(raw, [...STYLE_SCALE_KEYS], 'variants');
  const variants = {} as StyleVariants;
  const texts: string[] = [];
  for (const scale of STYLE_SCALE_KEYS) {
    const block = raw[scale];
    if (!isRecord(block)) fail(`variants.${scale}: ожидался объект`, { field: `variants.${scale}` });
    rejectUnknownKeys(block, [...STYLE_LEVELS.map(String)], `variants.${scale}`);
    const levelTexts = {} as StyleLevelTexts;
    for (const level of STYLE_LEVELS) {
      const key = String(level) as keyof StyleLevelTexts;
      const text = trimString(
        block[key],
        `variants.${scale}.${level}`,
        STYLE_MAX_VARIANT_LENGTH,
      );
      levelTexts[key] = text;
      texts.push(text);
    }
    variants[scale] = levelTexts;
  }
  const issues = findStyleTextIssues(texts, {
    checkInvariants: true,
    ...(answers ? { answers } : {}),
  });
  if (issues.length > 0) {
    fail(`Варианты нарушают safety: ${issues.map((issue) => issue.message).join('; ')}`, { issues });
  }
  return variants;
}

/** style_prompt: строка ≤600 или null; пустая строка нормализуется в null. */
export function validateStylePromptInput(raw: unknown, answers?: StyleAnswers): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') fail('style_prompt: ожидалась строка или null', { field: 'style_prompt' });
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > STYLE_MAX_STYLE_PROMPT_LENGTH) {
    fail(`style_prompt: превышена длина ${STYLE_MAX_STYLE_PROMPT_LENGTH}`, {
      field: 'style_prompt',
      max: STYLE_MAX_STYLE_PROMPT_LENGTH,
    });
  }
  const issues = findStyleTextIssues([trimmed], {
    checkInvariants: true,
    ...(answers ? { answers } : {}),
  });
  if (issues.length > 0) {
    fail(`style_prompt нарушает safety: ${issues.map((issue) => issue.message).join('; ')}`, { issues });
  }
  return trimmed;
}

/**
 * fix-24 §3.1: безопасные issues LLM-ответа style_profile. Только код/путь/
 * keyword/метка; без сырого ответа, анкеты, вариантов, промпта и имён.
 */
export type StyleLlmIssueCode =
  | 'json'
  | 'json_object'
  | 'schema'
  | 'copy_instruction'
  | 'copy'
  | 'injection'
  | 'safety_tail_duplicate'
  | 'invariant';

export interface StyleLlmIssue {
  code: StyleLlmIssueCode;
  path?: string;
  keyword?: string;
  label?: string;
}

const MAX_SAFE_STYLE_ISSUES = 10;

/** Дедупликация и лимит ≤10 одинаковых безопасных issues. */
export function dedupeStyleLlmIssues(issues: ReadonlyArray<StyleLlmIssue>): StyleLlmIssue[] {
  const seen = new Set<string>();
  const result: StyleLlmIssue[] = [];
  for (const issue of issues) {
    const key = `${issue.code}|${issue.path ?? ''}|${issue.keyword ?? ''}|${issue.label ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(issue);
    if (result.length >= MAX_SAFE_STYLE_ISSUES) break;
  }
  return result;
}

function safeIssueFromSafetyIssue(issue: StyleSafetyIssue): StyleLlmIssue {
  if (issue.label === 'injection') return { code: 'injection' };
  if (issue.label === 'copy_instruction') return { code: 'copy_instruction' };
  if (issue.label === 'safety_tail_duplicate') return { code: 'safety_tail_duplicate' };
  if (issue.label === 'copy') return { code: 'copy' };
  // findInvariantViolations возвращает безопасную метку инварианта (без цитат).
  return { code: 'invariant', label: issue.label };
}

export function safeStyleLlmIssues(issues: ReadonlyArray<StyleLlmIssue>): StyleLlmIssue[] {
  return dedupeStyleLlmIssues(issues);
}

export type StyleLlmValidation =
  | { ok: true; variants: StyleVariants; stylePrompt: string }
  | { ok: false; message: string; issues: StyleLlmIssue[] };

/** Схема style_profile.v1 + длины + safety/копирование/инъекции. */
export function validateLlmStyleOutput(raw: string, answers: StyleAnswers): StyleLlmValidation {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, message: 'Модель вернула невалидный JSON', issues: [{ code: 'json' }] };
  }
  if (!isRecord(parsed)) {
    return { ok: false, message: 'Ответ модели должен быть JSON-объектом', issues: [{ code: 'json_object' }] };
  }
  if (!validateStyleProfileSchema(parsed)) {
    // Только код/путь/keyword AJV; message/params не переносим (там значения ответа).
    const issues = dedupeStyleLlmIssues(
      (validateStyleProfileSchema.errors ?? []).map((error) => ({
        code: 'schema' as const,
        path: error.instancePath || error.schemaPath,
        keyword: error.keyword,
      })),
    );
    return { ok: false, message: 'Ответ модели не соответствует схеме style_profile.v1', issues };
  }
  const value = parsed as { variants: StyleVariants; style_prompt: string };
  const texts = [
    ...STYLE_SCALE_KEYS.flatMap((scale) => STYLE_LEVELS.map((level) => value.variants[scale][String(level) as keyof StyleLevelTexts])),
    value.style_prompt,
  ];
  const issues = findStyleTextIssues(texts, { checkInvariants: true, answers });
  if (issues.length > 0) {
    return {
      ok: false,
      message: `Ответ модели нарушает safety: ${issues.map((issue) => issue.message).join('; ')}`,
      issues: dedupeStyleLlmIssues(issues.map(safeIssueFromSafetyIssue)),
    };
  }
  // Нормализация пробелов по краям (внутренние не трогаем).
  const variants = {} as StyleVariants;
  for (const scale of STYLE_SCALE_KEYS) {
    variants[scale] = {
      '1': value.variants[scale]['1'].trim(),
      '2': value.variants[scale]['2'].trim(),
      '3': value.variants[scale]['3'].trim(),
    };
  }
  return { ok: true, variants, stylePrompt: value.style_prompt.trim() };
}

/** Валидация уже сохранённых вариантов/answers при активации/resolve. */
export function storedVariantsValid(variants: unknown, answers?: StyleAnswers): variants is StyleVariants {
  try {
    validateVariantsInput(variants, answers);
    return true;
  } catch {
    return false;
  }
}
