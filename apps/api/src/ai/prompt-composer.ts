import {
  AI_SCHEMA_VERSIONS,
  AI_SCHEMAS,
  FORBIDDEN_CTA_WORD_FORMS,
  PROMPT_LAYER_ORDER,
  type AiSchemaName,
  type AiStage,
  type JobInput,
  type JobSettings,
  type PromptKind,
  type PromptLayerKind,
  type PromptVersionRef,
  type ScriptV1,
  type ScriptVariantContent,
  type TemplateDto,
  type TemplateSpec,
  type JobIdea,
} from '@reels/contracts';

export interface PromptSource extends PromptVersionRef {
  content: string;
}

export interface PromptBlock {
  kind: PromptLayerKind;
  ref: string;
  version: string;
  content: string;
}

export interface LlmMessage {
  role: 'system' | 'user';
  content: string;
}

export interface ComposedPrompt {
  stage: AiStage;
  blocks: PromptBlock[];
  messages: LlmMessage[];
  temperature: number;
  schemaName: AiSchemaName;
}

/** F-18/A: проблемный слот в repair-промпте (без полного промпта/сырого ответа в событиях). */
export interface ScriptRepairPromptTarget {
  variant_ordinal: number;
  slot_id: string;
  role: string;
  maxChars?: number;
  content: string;
  issues: Array<{ code?: string; message: string }>;
}

/** F-18/A: состояние адресного repair-раунда стадии script. */
export interface ScriptRepairPromptState {
  revision: boolean;
  round: number;
  variants: ScriptVariantContent[];
  targets: ScriptRepairPromptTarget[];
}

export interface ComposePromptInput {
  stage: AiStage;
  prompts: PromptSource[];
  template: TemplateDto;
  input: JobInput;
  settings: JobSettings;
  idea?: JobIdea;
  script?: ScriptV1;
  /** F-08: ревизия промптом — базовая версия slot-ready-варианта и промпт пользователя. */
  revision?: { prompt: string; base: ScriptVariantContent };
  /** Замороженный снимок версии шаблона: эффективные лимиты и композиция. */
  spec?: TemplateSpec;
  /** F-18/A: адресный repair только проблемных слотов стадии script. */
  repair?: ScriptRepairPromptState;
}

const SECTION_HEADERS: Record<PromptLayerKind, string> = {
  system: '[SYSTEM]',
  invariants: '[INVARIANTS]',
  profile: '[PROFILE]',
  design_code: '[DESIGN_CODE]',
  template: '[TEMPLATE]',
  mode: '[MODE]',
  request: '[REQUEST]',
  output: '[OUTPUT]',
};

function valueOrNotSet(value: string | null | undefined): string {
  return value === null || value === undefined || value.trim() === '' ? 'не задано' : value;
}

function promptOf(prompts: PromptSource[], kind: PromptKind): PromptSource {
  const found = prompts.find((p) => p.kind === kind);
  if (!found) throw new Error(`Не найден активный промпт вида ${kind}`);
  return found;
}

/**
 * Шкалы, кроме temperature, превращаются в текстовые правила.
 * Temperature в текст не попадает и передаётся параметром модели.
 */
export function scaleRules(settings: JobSettings): string[] {
  const toneMap: Record<number, string> = {
    1: 'тёплый, поддерживающий',
    2: 'нейтральный',
    3: 'строгий и прямой',
    4: 'разговорный, как в живой беседе',
  };
  const humorMap: Record<number, string> = {
    0: 'без юмора',
    1: 'лёгкая ирония',
    2: 'умеренный юмор',
    3: 'заметный юмор',
    4: 'много юмора, но без насмешек',
    5: 'максимум юмора без обесценивания',
  };
  const harshnessMap: Record<number, string> = {
    0: 'максимально мягко',
    1: 'мягко',
    2: 'умеренно прямо',
    3: 'прямо',
    4: 'жёстко, но без грубости',
    5: 'максимально жёстко, без грубости и обвинений',
  };
  const seriousnessMap: Record<number, string> = {
    0: 'лёгкий тон',
    1: 'скорее лёгкий тон',
    2: 'умеренная серьёзность',
    3: 'серьёзный тон',
    4: 'очень серьёзный тон',
    5: 'максимально серьёзный тон',
  };
  const formalityMap: Record<number, string> = {
    1: 'низкая (разговорно)',
    2: 'средняя',
    3: 'высокая (официально)',
  };
  const lengthMap: Record<string, string> = {
    short: 'коротко: минимум слов, только суть',
    medium: 'средне: достаточно для понимания, без воды',
    long: 'подробно: раскрой мысль, но не выходи за лимиты шаблона',
  };
  const generic = (map: Record<number, string>, value: number): string =>
    map[value] ?? `${value} (пользовательское значение в допустимом диапазоне)`;

  return [
    `Тон: ${settings.tone} — ${generic(toneMap, settings.tone)}.`,
    `Юмор: ${settings.humor} из 5 — ${generic(humorMap, settings.humor)}.`,
    `Жёсткость: ${settings.harshness} из 5 — ${generic(harshnessMap, settings.harshness)}.`,
    `Серьёзность: ${settings.seriousness} из 5 — ${generic(seriousnessMap, settings.seriousness)}.`,
    `Формальность: ${settings.formality} — ${generic(formalityMap, settings.formality)}.`,
    `Длина: ${settings.length} — ${lengthMap[settings.length] ?? settings.length}.`,
    'Температура задаётся параметром вызова модели и не заменяет системные правила; шкалы не отменяют инварианты и safety.',
  ];
}

function templateContractText(template: TemplateDto, spec?: TemplateSpec): string {
  const specSlots = new Map((spec?.slots ?? []).map((slot) => [slot.id, slot]));
  const slots = template.slots
    .map((s) => {
      // F-05/B2: модели передаётся maxChars из замороженной версии шаблона;
      // в снимке версии maxChars необязателен, тогда берём значение TemplateDto.
      const maxChars = specSlots.get(s.id)?.maxChars ?? s.maxChars;
      const limitText = maxChars !== undefined ? `maxChars ${maxChars} символов` : 'лимит по ТЗ';
      return `- ${s.id} (${s.kind}, ${s.required ? 'обязательный' : 'необязательный'}, ${limitText}): ${s.description}`;
    })
    .join('\n');
  return [
    `Шаблон: ${template.title} (${template.id}), версия ${template.version}.`,
    `Категория: ${template.category}; стиль: ${template.style}.`,
    `Формат: ${template.aspect_ratio}, ${template.resolution}, ${template.fps} fps.`,
    `Длительность: не более ${template.duration_sec} секунд; сцен: ровно ${template.scene_count}.`,
    'Слоты текста (медиа и структуру сцен задаёт шаблон, не модель):',
    slots,
    'maxChars — реалистичный бюджет слота из версии шаблона; не превышай его. Фактическая раскладка (layoutText) проверяется отдельно; при переполнении ответ отклоняется с retry.',
    'Промпт не придумывает структуру за шаблон; число сцен и слоты обязательны.',
  ].join('\n');
}

/**
 * F-18: per-slot maxChars — единственный символьный бюджет слота. В
 * model-facing JSON-схеме script.* общего maxLength для content нет, а рядом
 * со схемой (в output-правиле) перечислены бюджеты конкретных слотов, чтобы
 * модель не принимала технический лимит схемы за бюджет слота.
 */
function slotBudgetText(template: TemplateDto, spec?: TemplateSpec): string {
  const specSlots = new Map((spec?.slots ?? []).map((slot) => [slot.id, slot]));
  const budgets = template.slots
    .map((slot) => {
      const maxChars = specSlots.get(slot.id)?.maxChars ?? slot.maxChars;
      return `${slot.id}: ${maxChars !== undefined ? `${maxChars} символов` : 'лимит по ТЗ'}`;
    })
    .join('; ');
  return (
    `Бюджеты слотов для этой генерации — maxChars из замороженного шаблона (лимит длины content каждого слота): ${budgets}. ` +
    'В JSON-схеме нет общего maxLength для content: длину задаёт maxChars слота, а не общий лимит схемы; фактическая раскладка проверяется отдельно, при переполнении ответ отклоняется с retry.'
  );
}

function requestText(args: ComposePromptInput): string {
  const { input, settings, stage } = args;
  const lines = [
    `Тема: ${valueOrNotSet(input.topic)}`,
    `Аудитория: ${valueOrNotSet(input.audience)}`,
    `Ссылка: ${valueOrNotSet(input.link)} (не скачивается, источник не подменяет)`,
    `Свой текст (только для этого видео): ${valueOrNotSet(input.own_text)}`,
  ];
  if (stage === 'idea') {
    lines.push('', 'Задача стадии idea: предложить 1–3 идеи вертикального видео.', 'Правила шкал:', ...scaleRules(settings));
    lines.push(
      'source_refs: массив пустой или содержит только ссылку из поля «Ссылка». Выдуманные источники и цитаты запрещены; RAG отсутствует.',
    );
  } else if (stage === 'script') {
    lines.push('', 'Выбранная идея (её выбрал человек):', JSON.stringify(args.idea ?? null, null, 2));
    if (args.repair) {
      lines.push(
        '',
        `Задача стадии script (адресный repair, раунд ${args.repair.round}): переписать только проблемные слоты под замороженный шаблон. ` +
          'Верни patch только для перечисленных слотов (variant_ordinal, slot_id, content); валидные слоты, порядок и число вариантов не меняй. ' +
          'Сохрани тему, контекст, вводный хук (F-06), ключевой тезис, инварианты и CTA-бан. ' +
          'Не обрезай текст, не ставь многоточие и не уменьшай шрифт ниже минимума — перепиши формулировку под maxChars и фактическую ёмкость зоны.',
      );
      if (args.revision) {
        lines.push('', `Промпт пользователя на ревизию: ${args.revision.prompt}`);
      }
      lines.push('', 'Проблемные слоты:');
      for (const target of args.repair.targets) {
        const issues = target.issues
          .map((issue) => `${issue.code ? `[${issue.code}] ` : ''}${issue.message}`)
          .join('; ');
        lines.push(
          `- вариант ${target.variant_ordinal}, слот ${target.slot_id} (role ${target.role}, maxChars ${target.maxChars ?? 'по ТЗ'}): ` +
            `текущий текст: ${JSON.stringify(target.content)}; issues: ${issues}`,
        );
      }
    } else if (args.revision) {
      lines.push('', 'Базовый вариант сценария (slot-ready):', JSON.stringify(args.revision.base, null, 2));
      lines.push('', `Промпт пользователя на ревизию: ${args.revision.prompt}`);
      lines.push(
        '',
        'Задача стадии script (ревизия): создать новую версию этого slot-ready-варианта с учётом промпта пользователя. ' +
          'Верни один вариант (slots). Сохрани тему, контекст, вводный хук и ключевой тезис; не меняй шаблон/слоты/design-code и не возвращай сцены/тайминги/визуал/медиа — их строит backend.',
      );
    } else {
      lines.push(
        '',
        'Задача стадии script (script-first, F-08): сгенерировать 2 slot-ready-варианта сценария по выбранной идее и замороженному шаблону. ' +
          'Сценарий сразу ориентирован на слоты шаблона: верни только тексты слотов (slot_id/content), без сцен/таймингов/визуала/медиа/переходов — их строит backend.',
      );
    }
    lines.push('Правила шкал:', ...scaleRules(settings));
  } else {
    lines.push('', 'Выбранная идея:', JSON.stringify(args.idea ?? null, null, 2));
    lines.push('', 'Сценарий (script.v1):', JSON.stringify(args.script ?? null, null, 2));
    lines.push('', 'Задача стадии storyboard: заполнить только текстовые слоты замороженного шаблона; сцены, тайминги, фон и медиа строит backend.', 'Правила шкал:', ...scaleRules(settings));
  }
  return lines.join('\n');
}

/**
 * D-14 / F-02: единое CTA-правило для всех стадий, где валидатор проверяет
 * запрещённые словоформы (idea/script/storyboard). Список берётся из
 * FORBIDDEN_CTA_WORD_FORMS — единого источника cta-policy; в коде строки
 * словоформ не дублируются. Storyboard-специфика (заполнение cta-слота)
 * остаётся в storyboardRules.
 */
function ctaBanRuleText(): string {
  return (
    'CTA-бан (единое правило для стадий idea/script/storyboard): в проверяемых текстовых полях запрещены словоформы ' +
    `${FORBIDDEN_CTA_WORD_FORMS.join(', ')} (регистронезависимо, по границам слов). ` +
    'Область проверки: idea — title, hook, angle, summary; script — content каждого слота slots ' +
    '(и legacy scene.text, scene.visual_note); storyboard — content каждого слота slots, включая cta. ' +
    'Запрет действует в любом контексте этих полей, а не только в CTA-слоте; валидатор отклонит ответ с любой из перечисленных форм. ' +
    'Инфинитивы «сохранить» и «поделиться» в список не входят и допустимы, если это не призыв. ' +
    'Короткий негативный пример: плохо — любая форма из списка выше; хорошо — нейтральный финал без призыва, например «Пусть поддержка будет рядом».'
  );
}

/**
 * F-06 (fix-03a): тема/контекст и вводный хук видны в hook/quote, а не только
 * в idea/script. Правило контентное: design-code, шаблон и набор слотов не
 * меняются; maxChars/layout B2 остаются обязательными.
 */
function topicContextRuleText(): string {
  return (
    'Тема и контекст (единое правило для стадий idea/script/storyboard): ' +
    'в hook/quote-формулировках назови тему ролика и контекст, к чему относится фраза; ' +
    'вводный хук должен быть понятен зрителю без сценария. ' +
    'Область: idea — title/hook/angle/summary; script — content слотов slots; storyboard — слоты hook/quote и их аналоги по смыслу шаблона. ' +
    'Не заменяй тему общей фразой; storyboard сохраняет тему/контекст/вводный хук выбранной идеи и сценария. ' +
    'Не теряй тему, аудиторию и ключевой тезис (смысл) идеи/сценария; storyboard сохраняет и ключевой тезис. ' +
    'Не выдумывай факты, исследования, цитаты и источники. ' +
    'Правило не добавляет новый слот и не меняет design-code/шаблон; лимиты maxChars и проверка layoutText (B2) остаются обязательными.'
  );
}

function outputText(
  stage: AiStage,
  schemaName: AiSchemaName,
  revision: boolean,
  template: TemplateDto,
  spec?: TemplateSpec,
  repair?: ScriptRepairPromptState,
): string {
  const schema = AI_SCHEMAS[schemaName];
  const storyboardRules =
    'Заполни только текстовые слоты шаблона: массив slots из {slot_id, content}. ' +
    'Сцены, тайминги, visual_kind/visual_note, переходы, фон и медиа не возвращай — их строит backend из замороженного шаблона. ' +
    'Каждый content строго не длиннее maxChars из контракта шаблона (если maxChars задан; иначе — по ТЗ); фактическая раскладка также проверяется, при переполнении ответ отклоняется с retry. ' +
    'Обязательный слот cta заполни по смыслу; запрещены призывы сохранять или делиться роликом, валидатор отклонит такую формулировку.';
  const scriptSlotRules =
    'Сценарий slot-ready: верни только тексты слотов замороженного шаблона (slot_id/content). ' +
    'Сцены, тайминги, visual_kind/visual_note, переходы, фон и медиа не возвращай — их строит backend из замороженного шаблона. ' +
    'Заполни все обязательные слоты шаблона, неизвестные слоты и дубли запрещены. ' +
    'Каждый content строго не длиннее maxChars из контракта шаблона (если maxChars задан; иначе — по ТЗ); фактическая раскладка также проверяется, при переполнении ответ отклоняется с retry. ' +
    'Обязательный слот cta заполни по смыслу; запрещены призывы сохранять или делиться роликом, валидатор отклонит такую формулировку.';
  const scriptRules = revision
    ? 'Верни ровно один обновлённый вариант: {slots: [{slot_id, content}, ...]}. Не переписывай шаблон и набор слотов. ' +
      scriptSlotRules
    : 'Верни ровно 2 варианта сценария: {variants: [{slots: [...]}, {slots: [...]}]}. Варианты должны отличаться подходом/формулировками, но оба — по выбранной идее. ' +
      scriptSlotRules;
  const scriptBudgetRule = stage === 'script' ? slotBudgetText(template, spec) : null;
  const repairRules = repair
    ? 'Это адресный repair стадии script: верни {repairs:[{variant_ordinal, slot_id, content}]} только для перечисленных проблемных слотов. ' +
      'Валидные слоты, порядок, число вариантов и шаблон не меняй; сцены/тайминги/медиа/код/URL/фильтры не возвращай. ' +
      (repair.revision
        ? 'Для ревизии variant_ordinal = 1 или опущен. '
        : 'Для генерации двух вариантов variant_ordinal обязателен (1 или 2). ') +
      'Неизвестные/лишние слоты, пустой content, дубли и неполное покрытие проблемных слотов отклоняют раунд без частичного применения. ' +
      'Не обрезай текст, не ставь многоточие и не уменьшай шрифт ниже минимума: переформулируй под maxChars и фактическую ёмкость зоны.'
    : null;
  return [
    `Верни строго один JSON-объект по схеме ${schemaName}.`,
    'Никакого текста, markdown и комментариев вне JSON. Неизвестные поля запрещены.',
    'Модель не задаёт idea_id, стоимость, статус job и другие серверные поля.',
    stage === 'storyboard'
      ? storyboardRules
      : stage === 'script'
        ? (repairRules ?? scriptRules)
        : 'Верни от 1 до 3 идей; все строки непустые.',
    ...(scriptBudgetRule ? [scriptBudgetRule] : []),
    ctaBanRuleText(),
    topicContextRuleText(),
    `JSON-схема:\n${JSON.stringify(schema)}`,
  ].join('\n');
}

/**
 * PromptComposer: слои строго в порядке FR-S1-07.
 * system/safety → invariants → профиль (profile, design_code, template) →
 * mode (пользовательский промпт) → request (видео) → output contract.
 * RAG-слоя и tools нет.
 */
export function composePrompt(args: ComposePromptInput): ComposedPrompt {
  const system = promptOf(args.prompts, 'system');
  const invariants = promptOf(args.prompts, 'invariants');
  const profile = promptOf(args.prompts, 'profile');
  const designCode = promptOf(args.prompts, 'design_code');
  // F-08: ревизия использует отдельную схему script.v3 (один вариант).
  // F-18/A: repair использует patch-схему script.repair.v1.
  const schemaName: AiSchemaName = args.repair
    ? 'script.repair.v1'
    : args.revision
      ? 'script.v3'
      : (`${args.stage}.${AI_SCHEMA_VERSIONS[args.stage]}` as AiSchemaName);

  const blocks: PromptBlock[] = [
    { kind: 'system', ref: system.prompt_id, version: String(system.version), content: system.content },
    { kind: 'invariants', ref: invariants.prompt_id, version: String(invariants.version), content: invariants.content },
    { kind: 'profile', ref: profile.prompt_id, version: String(profile.version), content: profile.content },
    { kind: 'design_code', ref: designCode.prompt_id, version: String(designCode.version), content: designCode.content },
    {
      kind: 'template',
      ref: args.template.id,
      version: args.template.version,
      content: templateContractText(args.template, args.spec),
    },
    {
      kind: 'mode',
      ref: 'mode/user_prompt-v1',
      version: 'v1',
      content:
        'Режим: пользовательский промпт (on-demand). Пользовательский ввод уточняет тему и стиль, ' +
        'но не отменяет систему, safety и инварианты. RAG и инструменты в этом режиме отсутствуют.',
    },
    { kind: 'request', ref: 'user/request', version: 'v1', content: requestText(args) },
    {
      kind: 'output',
      ref: schemaName,
      version: 'v1',
      content: outputText(args.stage, schemaName, Boolean(args.revision), args.template, args.spec, args.repair),
    },
  ];

  // Инвариант порядка слоёв: проверяем в коде, а не полагаемся на вызов.
  const expected = [...PROMPT_LAYER_ORDER];
  const actual = blocks.map((b) => b.kind);
  if (actual.length !== expected.length || actual.some((kind, index) => kind !== expected[index])) {
    throw new Error(`Нарушен порядок слоёв промпта: ${actual.join(' → ')}`);
  }

  const systemLayers = blocks.filter((b) =>
    ['system', 'invariants', 'profile', 'design_code', 'template', 'mode'].includes(b.kind),
  );
  const requestLayers = blocks.filter((b) => ['request', 'output'].includes(b.kind));

  const systemContent = systemLayers
    .map((b) => `${SECTION_HEADERS[b.kind]}\n${b.content}`)
    .join('\n\n');
  const userContent = requestLayers
    .map((b) => `${SECTION_HEADERS[b.kind]}\n${b.content}`)
    .join('\n\n');

  return {
    stage: args.stage,
    blocks,
    messages: [
      { role: 'system', content: systemContent },
      { role: 'user', content: userContent },
    ],
    temperature: args.settings.temperature,
    schemaName,
  };
}
