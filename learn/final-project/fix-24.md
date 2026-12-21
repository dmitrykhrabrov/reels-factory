# fix-24: style-profile — безопасные issues, ложные срабатывания safety, fallback flash→pro, диагностика и UI промпта

Дата: 2026-12-21.
Статус: `согласовано: да` (основание: владелец делегировал согласование
2026-12-21 01:55; гейты закрывает диспетчер, пользователь — только при явных
противоречиях). Оценка: **3–5 ч** (уточнено по ревью). Следующий шаг: старший →
разработчик → тестировщик → deploy. fix-25 (idea «диагноз») не входит.

Основание: `review.md`, раздел «Ревью fix-23 + fix-24» (НЕ OK, B-F24-1…5);
`handoff.md` 2026-12-21 08:32, 08:40, 08:45, 08:55, 11:50; ручной тест
PUT `/v1/me/style-profile` с `references.comedians/shows` («Стендап», «Илья
Соболев, Нурлан Сабуров», «Что было дальше»), trace
`b14b9bc5-17ff-4138-9322-8eb6fa5d3289`; `style-profile.service.ts` (preview 362–549,
activate 553–640, `activeVersionValid` 644–654, `resolveSnapshotForNewJob` 675–686,
`getAssistantStyleSnapshot` 692–701, `buildStyleLlmMessages` 295–324,
`appendCallEvent` 326–360); `style-validation.ts` (`COPY_VERB_RE` 38,
`prefixIsNegative` 40–44, `findPositiveCopyInstructions` 51–61,
`findCopyViolations` 73–102, `findStyleTextIssues` 111–143,
`validateLlmStyleOutput` 313–352); `style-snapshot.ts`; `packages/contracts/src/style.ts`
(`buildStyleLayerText` 235–248, `JobStyleSnapshot` 82–97); `StylePanel.tsx`,
`JobScreen.tsx`; `requirements.md` §14.6/§16/§17; `tz-sprint-3.5.md` §20.2.

## 1. Разбор

- Факт: PUT анкеты с именами комиков/шоу → 3 попытки, 422 `AI_INVALID_OUTPUT`
  «Не удалось получить валидные варианты стиля». Без `comedians/shows` — успех.
- VPS-события по trace: 3 × `style_profile.llm.call`, `model=deepseek-chat`
  (на момент теста production ещё до Day 34), prompt 1272, completion 632/524/466,
  стоимость 0.00103864/0.00091984/0.00085604, latency 3380/3252/2785 мс,
  status=invalid, error_code=AI_INVALID_OUTPUT; payload только
  `user_id/profile_id/version_id/llm_call`, **issues нет**.
- Цепочка: `preview` вызывает LLM с `jsonResponse:true` (Day 34 — route `cheap`,
  `style_profile.service.ts:437–446`), затем `validateLlmStyleOutput` (481). При
  ошибке `appendCallEvent` пишет событие без issues (326–360), а после лимита
  попыток `AppError('AI_INVALID_OUTPUT', 422, ...)` содержит только
  `scope`/`attempts` (495–501).
- `validateLlmStyleOutput` (`style-validation.ts:313–352`) проверяет JSON, схему
  `style_profile.v1`, длины, safety/инъекции/копирование и `findCopyViolations` по
  `joke_examples`. `findStyleTextIssues` (111–143) считает позитивной инструкцией
  любой `COPY_VERB_RE` (имитир…/копир…/пародир…/говори голосом…), кроме случая,
  когда `prefixIsNegative` (40–44) видит отрицание только в 40 символах перед
  глаголом и только формы «не/без/нельзя/запрещено/не надо» с 0–2 словами.
- Рабочая гипотеза: модель с именами пишет в вариантах/style_prompt формы
  «не имитируй X», «без имитации», «нельзя копировать…» или иные мета-формулировки;
  валидатор считает их позитивной инструкцией (`copy_instruction`) или ловит
  `findCopyViolations`. Точная причина **неизвестна**, пока issues не видны ни в
  ответе, ни в событиях: возможны также JSON/схема/лишние поля. Корреляция
  «с именами — 3 отказа, без имён — успех» указывает на safety/копирование, но
  проверять после fix-24 по безопасным issues.
- После активации «ничего не изменилось»: `activeVersionValid` (644–654) при
  любом исключении молча возвращает false; `resolveSnapshotForNewJob` (675–686)
  тогда строит fallback. Причины fallback не пишутся ни в события, ни в job detail;
  `JobScreen` (375–380) показывает только source/version/уровни, а `StylePanel` не
  показывает фактический `[STYLE]`. При этом `activate` проверяет
  `storedVariantsValid` + `style_prompt`, а `activeVersionValid` дополнительно
  `validateAnswersInput` — возможное расхождение проверок; также возможны
  «job создан до активации»/иные уровни/старый снимок. Нужна диагностика и
  видимый фактический снимок.
- `[STYLE]` отсутствует в storyboard.v3 с tool-поиском: `StoryboardToolsService`
  строит system только из `system`/`invariants`/`profile`/`design_code`
  (`storyboard-tools.service.ts:144–161`), style snapshot не передаётся;
  composer со `[STYLE]` используется только для idea/script
  (`job.pipeline.ts:552–560,659–666`). Assistant style уже получает. Поэтому после
  активации стиль может не дойти до storyboard; нужна передача
  `resolveJobStyleSnapshot(job)` и `buildStyleLayerText` в storyboard system.

## 2. Причина (рабочая)

Safety-валидация F-16 в `style-validation.ts` не отличает отрицание/мета-формулировку
от позитивной инструкции копировать/имитировать: окно `prefixIsNegative` узкое,
учитываются не все формы и только позиция до глагола. Имена в анкете передаются
модели как стилевые ориентиры (`buildStyleLlmMessages`, 295–324), и модель
формулирует варианты через «не имитируй X». Валидатор отклоняет корректный ответ,
три повтора дают 422. Отсутствие issues в ответе/событиях не позволяет подтвердить
причину и мешает отличить safety от JSON/схемы. F-16 safety при этом не нарушен:
реальный запрет копировать чужие шутки и имитировать людей должен сохраниться.

## 3. Предлагаемое решение

### 3.1 Безопасные issues в ответе и событиях

- В `validateLlmStyleOutput` (или отдельным маппером) формировать **безопасный**
  список issues без сырого ответа/анкеты/вариантов/промпта:
  - `{code:'json'}` — не JSON;
  - `{code:'json_object'}` — не объект;
  - `{code:'schema', path:'/variants/humor/1', keyword:'required'|'additionalProperties'|...}`
    — только код/путь/`keyword` ошибки AJV; **не** переносить `params`/`message`
    (там могут быть имена свойств/значения из ответа модели) и не сериализовать
    сырой ответ;
  - `{code:'copy_instruction'}`, `{code:'copy'}`, `{code:'injection'}`,
    `{code:'safety_tail_duplicate'}`, `{code:'invariant', label:'...'}` — только
    код/метка, без цитаты из ответа.
  - не более 10 issues; одинаковые схлопывать; сырой текст/сниппет не включать.
  - Unit прямо проверяет отсутствие сырого текста/анкеты/имён в `details.issues`
    и payload события.
- На финальной 422 `AI_INVALID_OUTPUT` в `details` добавлять
  `{ scope:'style_profile', attempts, issues: <safe> }` (issues последней попытки).
  Сообщение пользователю остаётся «Не удалось получить валидные варианты стиля».
- В `style_profile.llm.call` (payload) при `status='invalid'` добавлять
  `issues: <safe>`; на успешных/провайдерных попытках — как сейчас. Без сырого
  ответа/анкеты/имён/текстов. Это позволяет по trace отличить safety от JSON/схемы.
- Не менять схему `style_profile.v1`, критерии safety и формат успешного ответа;
  это аддитивные безопасные поля ошибки/события.

### 3.2 Убрать ложные срабатывания на отрицаниях/мета-формулировках (B-F24-4)

- В `style-validation.ts` оставить `findStyleTextIssues` как общую проверку и
  `findCopyViolations` без ослабления. Переработать только `prefixIsNegative`/
  `findPositiveCopyInstructions` по строгому правилу: **отрицание должно
  непосредственно управлять совпавшим глаголом/существительным**, а не находиться
  где-то в окне.
  - Отрицание не пересекает запятую, двоеточие, тире/дефис, точку с запятой,
    границу предложения и финитную клаузу; «большое окно» и произвольные
    промежуточные слова **не** используются.
  - **Препозиция** (для всех форм, в т.ч. императивов и финитных): отрицание
    должно стоять непосредственно перед совпадением фиксированной единицей:
    «не», «без», «нельзя», «запрещено/запрещён/запрещена», «не надо», «не нужно»,
    «не следует», «не стоит», «не должен/должна/должно/должны», «недопустимо»,
    «ни в коем случае» (без произвольных вставок между единицей и глаголом).
  - **Постпозиция** — только для инфинитивов/отглагольных существительных и только
    непосредственно после совпадения фиксированной формой «не нужно/не требуется/
    не надо/не следует/не стоит/не допускается/не используется» или
    «запрещено/нельзя», без запятой/двоеточия/тире/финитной клаузы. Для императивов
    («имитируй/копируй/пародируй/говори голосом») и финитных форм — только
    препозиция.
  - Исключить из отрицаний «не только», «не просто», «не раз» (и аналогичные
    ограничители); двойное отрицание («не запрещено», «нельзя не…») не считать
    отрицанием целевого действия.
  - Остаются `copy_instruction` (adversarial-кейсы): «не переживай из-за критики,
    имитируй Соболева», «это не запрещено, имитируй Ивана», «не нужно быть
    скучным — копируй шутки X», «не только копируй шутки X», «не просто имитируй
    Ивана», «имитируй X», «копируй стиль/шутки X», «пародируй X», «говори голосом
    X», «имитация голоса X».
  - Остаются безопасными: «не имитируй X», «не копируй», «не пародируй», «не
    говори голосом X», «без имитации», «нельзя копировать», «не надо имитировать»,
    «имитация не требуется», «копирование запрещено».
- Инварианты (`findInvariantViolations`), инъекции, дубль safety-хвоста и
  `findCopyViolations` (полное совпадение с примером шутки ≥10 и подстрока ≥25)
  **не ослаблять**. Это F-16 safety; правка только про ложные срабатывания на
  отрицаниях/мета-формулировках.
- Добавить unit-матрицу: указанные adversarial-кейсы → `copy_instruction`;
  безопасные отрицания (с именами и без) → нет issues; копирование примера шутки →
  `copy`; инъекция/инвариант — как раньше.

### 3.3 System-промпт style-profile: имена — только ориентир

В `buildStyleLlmMessages` (295–324) к существующему правилу о стилевых ориентирах
добавить явно:
- имена комиков, шоу, мемов и других людей из анкеты — только стилевой ориентир;
- не упоминать их в `variants`/`style_prompt`, даже в отрицании («не имитируй X»);
- не писать «имитируй/копируй/пародируй X», «говори голосом X», обещаний
  голоса/личности;
- использовать только общие признаки стиля (ирония, жёсткость, формальность, темп
  и т.п.).
Существующие правила и JSON-схема `style_profile.v1` сохраняются; новые провайдеры/
ключи/переменные не вводятся.

### 3.4 Fallback flash→pro в preview при AI_INVALID_OUTPUT

- День 34: preview идёт route `cheap` (`LLM_CHEAP_MODEL`, иначе `LLM_MODEL`).
  Оставить первую попытку на `cheap`; при `AI_INVALID_OUTPUT` (невалидный ответ,
  не provider error/timeout) и наличии попыток в пределах `AI_MAX_ATTEMPTS`
  следующую попытку выполнять на route `primary` (`LLM_MODEL`); последующие
  повторы — на `primary`.
- Провайдерные ошибки/таймауты — по текущей логике (без нового fallback);
  `AI_PROVIDER_ERROR`/`AI_TIMEOUT`/`BUDGET_EXCEEDED` не маскировать.
- **Cache hit (B-F24-5):** при `result.cacheHit === true` стоимость = 0
  (`costUsd=0`), событие `style_profile.llm.call` пишется с cost 0 и фактической
  моделью; дневной бюджет не растёт (он суммирует события). Кэш не перезаписывать.
  Это устраняет завышение бюджета при повторном preview/fallback; тест повторного
  preview (первый — miss, второй — hit, cost 0, бюджет без роста).
- **Фактическая модель (B-F24-5):** использовать существующий
  `LLM_MODEL_RESOLVER` (DI Day 34); успех — `result.model ?? resolveModel(route)`;
  ошибка провайдера/таймаут в catch — `modelResolver.resolveModel(route)` для
  фактического route попытки, **не** `this.llm.model`. События
  `style_profile.llm.call` — фактические model/attempt/status/usage/cost; кэш —
  только по валидному ответу и ключу фактической модели. Бюджет/семафор/лимит
  запросов — как сейчас, проверка до каждой попытки.
- Если `LLM_CHEAP_MODEL` пуст или совпадает с `LLM_MODEL`, fallback фактически не
  меняет модель; это не ошибка. Настройка production env (Day 34) — вне пакета;
  `.env` не читать/не печатать.

### 3.5 Диагностика молчаливого fallback

- Заменить/дополнить `activeVersionValid` проверкой с причиной (без потери
  текущих критериев): `no_active`, `version_not_found`/`version_not_active`,
  `answers_invalid`, `variants_invalid`, `style_prompt_invalid`. Причина — код,
  без текстов/анкеты.
- `resolveSnapshotForNewJob` и `getAssistantStyleSnapshot` возвращают
  `{ snapshot, reason }` (reason — safe-код или null); сами в `job_events` не
  пишут (B-F24-2).
- **Job:** `prepareNewJob` сохраняет reason в `PreparedNewJob`; событие
  `style_profile.fallback` писать **атомарно в транзакции вставки нового job**
  (`insertJobInTransaction`) с реальными `job_id`/`trace_id`, scope `job`, payload
  `{user_id, profile_id, version_id, reason, scope:'job'}`. Если вставка/подготовка
  падает, событие откатывается вместе с job — «фантомных» событий нет.
- **Assistant:** передать traceId turn'а в резолвер/вызывающий код и писать
  `style_profile.fallback` с `job_id=null`, `trace_id`, scope `assistant`.
- Нормальное отсутствие `active_version_id` (онбординг) событием не считать;
  событие только при заданной active и невалидной/отсутствующей версии.
- Добавить имя события в `JOB_EVENT_NAMES` (аддитивно); в дневной бюджет не
  включать (LLM-вызова нет). Схему `jobs.style_snapshot` не менять.
- **Выровнять `activate` с `activeVersionValid`:** при активации проверять
  `validateAnswersInput(version.answers)`, `storedVariantsValid` и `style_prompt`
  (как в `activeVersionValid`), чтобы активированная версия не уходила сразу в
  fallback; при ошибке — 422 без текстов. Диагностика всё равно сохраняет reason
  для повреждённых/старых данных.
- Тест: валидная active → job/trace; событие fallback находится по job/trace;
  отсутствие active — события нет; assistant — `job_id=null`, trace и scope
  `assistant`; повреждённая active → fallback + reason; job detail
  `source='fallback'`.

### 3.6 `[STYLE]` в storyboard.v3 с tool-поиском (B-F24-3)

- Передать `resolveJobStyleSnapshot(job)` в `StoryboardToolsService` (в
  `StoryboardToolInput`/вызов из `job.pipeline.ts:824–835`; style snapshot уже есть
  у job).
- В `baseMessages` добавить `buildStyleLayerText(styleSnapshot)` в system в порядке
  `system → invariants → style → profile → design_code`; style layer — как данные,
  после блока рендера. Не менять маркер `[STORYBOARD_V3_TOOLS]`, контекст
  `encodeStoryboardV3Context`, 4 существующих промпта/`PROMPT_KINDS` (style не
  становится версией промпта) и порядок остальных слоёв.
- Idea/script уже получают `[STYLE]` через composer; assistant — через
  style snapshot; RAG-цитаты style layer не получают. Проверка: в `ai_exchanges`
  idea/script/storyboard/assistant system содержит `[STYLE]` с активным
  `style_prompt`/variant_texts выбранных уровней; у fallback — fallback-тексты.

### 3.7 UI: видимый пользовательский промпт

**StylePanel** (`apps/web/src/components/StylePanel.tsx`):
- Добавить скрытый/раскрываемый (по умолчанию свёрнут) read-only блок
  «Текущий промпт пользователя» для активной версии.
- Показать `style_prompt` (или «не задан»), 9 `variant_texts` по шкалам/уровням
  (humor/harshness/formality × 1/2/3) и собранный текст `[STYLE]` через
  `buildStyleLayerText` из `@reels/contracts` для активной версии.
- Для сборки `[STYLE]` использовать уровни по умолчанию профиля
  (`profile.defaults`, существующий `GET /v1/me/profile`; можно передать `profile`
  из `App`) либо 2/2/2 при отсутствии; явно подписать «пример для уровней по
  умолчанию; точные уровни job — в блоке „Стиль job“». Это не новый API и не
  изменение схемы ответа.
- Только active-версия; draft остаётся в существующем редакторе. Нет
  textarea/редактирования; длинный текст переносить, не логировать и не показывать
  другим пользователям.

**JobScreen** (`apps/web/src/components/JobScreen.tsx`):
- Добавить раскрываемый read-only блок «Стиль job» (рядом со сводкой стиля в
  «Снимке запроса» или отдельной секцией; по умолчанию свёрнут). Показать
  `source`, `version_id`/`version`, уровни, `style_prompt` и `variant_texts` из
  фактического `style_snapshot`; при желании — собранный `[STYLE]`.
- Job detail (B-F24-1): **гейт по автору job.** Авторизация job — по профилю, а
  owner/author одного профиля видят job друг друга; тексты стиля per-user. Поэтому
  `style_prompt`/`variant_texts` (и собранный `[STYLE]` в UI) отдавать/показывать
  **только при `job.createdBy === user.id`**. Для чужого job того же профиля
  оставить только безопасные metadata (`source/version_id/version/levels`), без
  текстов. `getJob` уже получает `user`; `getJobRow`/список не расширять текстами.
- Job detail: аддитивно расширить `style` полями `style_prompt`/`variant_texts`
  (опциональные, из `JobStyleSnapshot`; `JobStyleMetadata`/DTO/OpenAPI/generated
  api-client). Существующие поля и `null` для старого job сохранить; старый job без
  текстов не падает. Тексты — только владельцу job; metadata — как раньше.
- Fallback-job показывает fallback-тексты (если это свой job) и
  `source='fallback'`; при отсутствии данных — «нет данных»/блок скрыт.

## 4. Что НЕ меняется

- S1–S3.5 критерии, ТЗ и сценарии; F-16 требования и safety-критерии
  (`requirements.md` §14.6): запрет копировать чужие шутки/реплики, имитировать
  реальных комиков/людей, обещать голос/личность, инъекции, инварианты,
  safety-хвост, `findCopyViolations`, `joke_examples`.
- Схема `style_profile.v1`, формат успешного ответа, анкета/3×3/лимиты, active/
  draft/archived. Style layer в idea/script/assistant сохраняется, в storyboard
  доводится по F-16 (B-F24-3); RAG-цитаты его не получают.
- `design-code`, шаблоны, seed, миграции, старые job/снимки; новых провайдеров/
  ключей/env-переменных нет. Существующие API-схемы не ломаются; аддитивно:
  job detail `style` (`style_prompt`/`variant_texts` только при
  `job.createdBy === user.id`) и опциональные safe-поля в ошибках/событиях.
- fix-25 (idea «диагноз») не включается; `.env` не читается/не печатается;
  commit/push не выполняются.

## 5. Тесты

- **Unit `style-validation`:** безопасные отрицания (§3.2) не дают
  `copy_instruction`; adversarial-кейсы («не переживай…, имитируй…», «это не
  запрещено, имитируй…», «не нужно быть скучным — копируй…», «не только копируй»,
  «не просто имитируй» и др.) дают `copy_instruction`; позитивные
  «имитируй/копируй/пародируй/говори голосом X» — `copy_instruction`;
  `findCopyViolations`/инварианты/инъекции — как раньше.
- **Unit/сервис preview:** при 3 невалидных ответах 422 `AI_INVALID_OUTPUT` с
  `details.issues` (safe); `style_profile.llm.call` payload содержит issues и не
  содержит анкету/варианты/сырой ответ/имена; schema issues — только code/path/
  keyword, без `params`/`message`; лимит ≤10 и дедупликация. `invalid_schema`,
  `invalid_json`, `copy_violation`, `invariant_violation` (fake-LLM) дают
  безопасные коды.
- **Fallback/cache/provider:** route-aware fake/stub: `cheap` → невалидный,
  `primary` → валидный; preview 200; фактические model/attempt/cost; повторный
  preview — cache hit, cost 0, дневной бюджет не растёт; provider error/timeout
  записывают модель фактического route (`resolveModel(route)`), не `this.llm.model`,
  и не переводятся в fallback; при невалидных обеих — 422 с issues последней.
- **Activate → job:** валидная активная версия → новый job →
  `style_snapshot.source='user'`, `version_id`, `style_prompt`; в `ai_exchanges`
  system idea/script/storyboard/assistant есть `[STYLE]` с активным текстом;
  старый job/fallback — `source='fallback'`, без падения; активация версии с
  невалидными answers/вариантами отклоняется (выравнивание с `activeVersionValid`).
- **Fallback-событие:** повреждённая active-версия → `style_profile.fallback` в
  транзакции вставки job, находится по job/trace, reason без текстов; при
  отсутствии `active_version_id` события нет; assistant — `job_id=null`, trace и
  scope `assistant`; валидная active — события нет.
- **Job detail/доступ:** свой job — `style_prompt`/`variant_texts`; owner того же
  профиля открывает job author — текстов нет, только metadata (source/version/
  levels); чужой профиль — 404; старый job `style=null` — без падения.
- **Web:** typecheck/lint/build; ручные S24-07/08.

## 6. Сценарии проверки

**S24-01. Анкета с именами, preview.**
Шаги: под user заполнить анкету как в ручном тесте (ирония/сарказм; «Стендап»,
«Илья Соболев, Нурлан Сабуров», «Что было дальше»; жёстко без мата; без
фамильярности), сохранить draft, нажать «Сгенерировать варианты» (или
`POST /preview`).
Ожидаемый след: preview 200, 3×3 вариантов и style_prompt заполнены;
`style_profile.llm.call` — success; если модель написала «не имитируй X»/«без
имитации», safety не отклоняет. Отсутствие имён — мягкое правило промпта, не
pass/fail этого сценария (валидатора имён нет); в fail не выносить.
Провал: 422 без безопасных issues; ложный `copy_instruction` на отрицании;
сырой текст в событиях/ответе; повтор 3 попыток без диагностики.

**S24-02. Принудительно невалидный ответ (диагностика).**
Шаги: fake-режим `invalid_schema`/`copy_violation`/`invalid_json`; `POST /preview`.
Ожидаемый след: 422 `AI_INVALID_OUTPUT`, `details.issues` содержит safe-код(ы);
`style_profile.llm.call` payload содержит те же issues; сырого ответа/анкеты/
вариантов/промпта/имён нет; schema issues — только code/path/keyword, без
`params`/`message`.
Провал: issues отсутствуют; в details/событии есть сырой ответ, тексты или имена.

**S24-03. Safety-регрессия F-16.**
Шаги: unit/прогон случаев: копирование примера шутки, «имитируй Ивана», «говори
голосом Ивана», инъекция, «у вас депрессия»/инвариант, дубль safety-хвоста;
adversarial: «не переживай из-за критики, имитируй Соболева», «это не запрещено,
имитируй Ивана», «не нужно быть скучным — копируй шутки X», «не только копируй
шутки X», «не просто имитируй Ивана»; безопасные отрицания «не имитируй X», «без
имитации», «нельзя копировать».
Ожидаемый след: все позитивные/adversarial и копирование отклоняются; безопасные
отрицания проходят; safety-критерии не ослаблены.
Провал: положительная инструкция или копирование проходит; отрицание без
непосредственного управления глаголом даёт ложный проход.

**S24-04. Fallback flash→pro.**
Шаги: тестовый stub/fake: попытка 1 на `cheap` возвращает невалидный JSON/схему,
попытка 2 на `primary` — валидный style_profile; `POST /preview`.
Ожидаемый след: 200; события: attempt 1 model=flash (invalid), attempt 2
model=pro (completed); cost/usage по фактическим моделям; draft обновлён.
Провал: fallback не сработал; pro-вызов записан как flash; стоимость неверна;
провайдерная ошибка замаскирована.
Дополнительно: **cache hit** (первый preview miss, второй hit): 200, `cost_usd=0`,
дневной бюджет не растёт; **provider error/timeout** на `cheap`: событие с моделью
фактического route (`cheap`), не primary, и без fallback; при ошибке на primary —
модель primary.

**S24-05. Активация → job → `[STYLE]`.**
Шаги: активировать валидную версию; создать job с уровнями humor/harshness/
formality; дождаться idea (и/или script/storyboard); открыть job detail и
`ai_exchanges`/события.
Ожидаемый след: `style_snapshot.source='user'`, `version_id` совпадает с
активной версией, `style_prompt`/`variant_texts` — из неё; system-промпт idea,
script, **storyboard.v3 tools** и assistant (`ai_exchanges`) содержит `[STYLE]` с
`style_prompt` и выбранными текстами уровней; `JobScreen` показывает «Стиль job»
с этими данными. Storyboard system собирается в порядке system → invariants →
style → profile → design_code; маркер/контекст сохранены.
Провал: `source='fallback'` при валидной active; `[STYLE]` отсутствует в любом из
процессов (особенно storyboard) или со старым/fallback-текстом; UI показывает
только номер версии без текста.

**S24-06. Диагностика fallback.**
Шаги: тестовая фикстура с `active_version_id`, указывающим на повреждённую/
неполную active-версию; создать job.
Ожидаемый след: job получает fallback-снимок; событие `style_profile.fallback`
находится по `job_id`/`trace_id`, записано в транзакции вставки job, с безопасным
reason (`answers_invalid`/`variants_invalid`/`style_prompt_invalid`/
`version_not_active`) и scope `job`; без текстов; при отсутствии
`active_version_id` события нет; assistant-событие — `job_id=null`, trace и
scope `assistant`; при валидной версии события нет.
Провал: fallback молчаливый, событие «фантомное» без job/trace, reason
отсутствует или содержит тексты.

**S24-07. UI StylePanel.**
Шаги: открыть раздел «Стиль»; активировать версию; раскрыть «Текущий промпт
пользователя».
Ожидаемый след: видны `style_prompt`, 9 вариантов по уровням и собранный `[STYLE]`
активной версии (для уровней по умолчанию или 2/2/2 с подписью); только чтение;
другие пользователи не видят чужой стиль.
Провал: блока нет, данные неверны/не из active, есть редактирование, утечка.

**S24-08. UI JobScreen «Стиль job».**
Шаги: открыть job после активации; раскрыть «Стиль job»; открыть job, созданный
до настройки стиля/в fallback.
Ожидаемый след: для своего user-job — `style_prompt`/`variant_texts` из снимка,
версия и уровни; для fallback/старого job — fallback-тексты или «нет данных», без
падения. **Owner того же профиля открывает job author** — `style_prompt`/
`variant_texts` не отдаются/не показываются, остаются только metadata
(source/version/levels); чужой профиль — 404.
Провал: блок отсутствует, данные не из снимка, старый job падает; owner видит
персональный стиль author'а; чужие тексты в API/UI.

## 7. Критерии приёмки

- `AI_INVALID_OUTPUT` (422) содержит безопасные `details.issues`; события
  `style_profile.llm.call` содержат те же safe issues; сырой ответ/анкета/варианты/
  промпт не попадают в API/события/логи.
- Отрицательные/мета-формулировки не считаются позитивной инструкцией; реальные
  позитивные инструкции, копирование примеров шуток, инъекции и инварианты
  отклоняются как раньше (F-16 safety не ослаблен).
- В style-profile system-промпте есть правило про имена/шоу/мемы как ориентир и
  запрет упоминать их/писать «имитируй X».
- Preview: первая попытка cheap; при `AI_INVALID_OUTPUT` — повтор на primary
  (в пределах `AI_MAX_ATTEMPTS`), модель/стоимость/события по факту; cache hit —
  cost 0 и без роста дневного бюджета; provider error/timeout — модель
  фактического route без fallback; без новых провайдеров/ключей.
- При неожиданном fallback пишется `style_profile.fallback` с reason атомарно с
  job (`job_id`/`trace_id`); при отсутствии active события нет; assistant —
  `job_id=null`, trace, scope assistant. Валидная active-версия даёт job с
  `source='user'`, `version_id`, `style_prompt`; `[STYLE]` в `ai_exchanges` есть в
  idea/script/storyboard/assistant; активация выровнена с `activeVersionValid`.
- UI: StylePanel показывает read-only «Текущий промпт пользователя» (style_prompt,
  9 вариантов, `[STYLE]`); JobScreen — раскрываемый «Стиль job» с фактическим
  снимком; job detail `style` расширен аддитивно, тексты только при
  `job.createdBy === user.id`; owner того же профиля не получает тексты author-job.
- Unit/integration/fake-тесты зелёные; web typecheck/lint/build зелёные;
  adversarial-матрица отрицаний проходит.

## 8. Оценка и риски

Оценка: **3–5 ч** (safe issues/события — 0,4–0,7; детекция отрицаний + unit/
adversarial-матрица — 0,7–1,0; правило промпта — 0,1–0,2; fallback flash→pro +
cache hit/route-модель — 0,5–0,7; диагностика/атомарное событие/assistant —
0,4–0,6; `[STYLE]` в storyboard — 0,4–0,6; UI-блоки + аддитивный job detail/
OpenAPI/api-client с гейтом createdBy — 0,7–1,0; тесты/проверка — 0,4–0,7).

Риски:
- **Safety:** даже строгая детекция отрицаний может ошибиться в сложной фразе.
  Митигация: отрицание только непосредственно перед глаголом/фиксированной
  связкой, без пересечения запятой/двоеточия/тире/финитной клаузы, без
  «не только/не просто/не раз», для императивов/финитных — только препозиция;
  adversarial unit-матрица; неизменные `findCopyViolations`/инварианты/инъекции;
  F-16 safety не ослаблять.
- **Стоимость:** fallback на pro увеличивает стоимость/латентность при невалидном
  flash; только при `AI_INVALID_OUTPUT`, в пределах `AI_MAX_ATTEMPTS`, с бюджетом/
  семафором и фактическим учётом. Без настроенных `LLM_CHEAP_MODEL`/`LLM_MODEL`
  смены модели не будет — это зависимость Day 34 env, вне пакета.
- **Имена в ответе:** мягкое правило промпта может не выполняться; валидатор не
  вводит блок-лист имён (его нет в F-16), но отрицательный контекст безопасен.
  После fix-24 проверить реальный ответ по trace; при необходимости — отдельное
  решение по контент-правилу.
- **UI/утечка:** `style_prompt`/варианты — per-user тексты; авторизация job по
  профилю недостаточна. Гейт `job.createdBy === user.id`; owner того же профиля
  не получает тексты author-job; не логировать в события/метрики. Аддитивные поля
  старых клиентов не ломают; OpenAPI/api-client перегенерировать.
- **Диагностика:** разбиение `activeVersionValid` на причины и выравнивание
  `activate` не должны менять критерии валидности; тест на эквивалентность
  (валидная версия принимается, повреждённая — fallback с reason).
- **Кэш/учёт:** cache hit должен давать cost 0 и не увеличивать дневной бюджет;
  fallback на primary создаёт отдельный ключ кэша; ошибки/таймауты пишут модель
  фактического route. Иначе бюджет/метрики врут.
- **Старый job/fallback:** без `style=null`/новых полей UI не должен падать;
  проверить job до F-16/Day 34; `[STYLE]` в storyboard не должен ломать
  fake-LLM/маркер.
