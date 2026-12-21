# fix-23: storyboard.v3 — схема и правила полей в system-промпт + UI-чистка выбора шаблона

Дата: 2026-12-21.
Статус: `согласовано: да` (основание: владелец делегировал согласование
2026-12-21 01:55; гейты закрывает диспетчер, пользователь — только при явных
противоречиях). Оценка: 1–2 ч. Следующий шаг: старший → разработчик → тестировщик
→ deploy. fix-25 (idea «диагноз») не входит.

Основание: `review.md`, раздел «Ревью fix-23 + fix-24» (НЕ OK, B-F23-1…2);
`handoff.md` 2026-12-21 08:11, 11:20, 11:50; ручной тест job
`34330444-8de8-4af0-8c3c-b1ae7617eadc`, trace `d911594a-5932-4f46-993d-32fb62f6496b`;
шаблон «Фото-подборка с tool-поиском (llm_tools)» vv1; `storyboard-tools.service.ts`
(`baseMessages` 138–185), `storyboard-v3.ts`, `storyboard.v3.schema.json`;
`apps/web/src/lib/media.ts`, `TemplatePicker.tsx`, `MediaSelectionFields.tsx`,
`JobScreen.tsx`, `TemplatesManager.tsx`; `requirements.md` §14.6/§17;
`tz-sprint-3.5.md` AC-S35-02/09/25.

## 1. Разбор

- Ручной тест: 3 попытки storyboard, итог `STORYBOARD_INVALID`; у сцен нет
  `start_sec`; в `media`/`text` лишние свойства (`must NOT have additional
  properties`). Стоимость/токены 3 попыток: 38830/3158, 0.013958 USD, deepseek-chat.
- `StoryboardToolsService.baseMessages` (`storyboard-tools.service.ts:138–185`)
  передаёт модели `system`/`invariants`/`profile`/`design_code`, маркер
  `[STORYBOARD_V3_TOOLS]`, текстовые правила, контекст шаблона/сценария
  (`encodeStoryboardV3Context`) и user-сообщение, но **не передаёт
  `JSON.stringify(STORYBOARD_V3_SCHEMA)`** и не перечисляет точный состав полей
  ответа.
- Storyboard-вызов (`generate` → `llm.chat`) **не передаёт `jsonResponse: true`**;
  чат с tools JSON-режим не использует. Поэтому модель не видит JSON-схему
  контракта и не знает `additionalProperties:false`, `required` и `start_sec`.
  (Формулировка о JSON-режиме исправлена по ревью; причина не меняется.)
- `validateStoryboardV3` (`apps/api/src/media/storyboard-v3.ts`) применяет
  `STORYBOARD_V3_SCHEMA` (`packages/contracts/src/schemas/storyboard.v3.schema.json`)
  и дополнительные правила: `scenes[].{ordinal,start_sec,duration_sec,transition,
  transition_duration_sec,media,text}`, `media[]` только `{slot_id,asset_id}`,
  `text[]` только `{slot_id,content}`, `audio` = `null` или
  `{slot_id,asset_id,start_sec}`; `start_sec` первой сцены = 0, следующих — сумма
  предыдущих; сумма `duration_sec` ≤ `duration_range.max_sec` и ≤30; для видео
  `duration_sec` = длительность ассета (trim запрещён), для фото — не меньше
  `min_duration_sec`; `transition`/`transition_duration_sec` — из
  `transition_options` сцены шаблона.

## 2. Причина

Модель не получает контракт выхода `storyboard.v3`: в system-промпте нет JSON-схемы
и явного списка полей; вызов storyboard не включает JSON-режим (`jsonResponse`), но
и без него структура не задана. Поэтому модель пишет свободные объекты
сцен/медиа/текста, пропускает `start_sec` и добавляет лишние поля. Валидатор
отклоняет ответы, повтор с тем же промптом воспроизводит ошибку. Это явная ошибка в
коде передачи контракта, а не проблема модели/валидатора.

## 3. Предлагаемое решение

### 3.1 Backend: контракт в system-промпт

В `StoryboardToolsService.baseMessages` добавить в `system` (рядом с существующими
правилами, не заменяя маркер и контекст):

1. `JSON.stringify(STORYBOARD_V3_SCHEMA)` — полную модель ответа.
2. Явные правила полей:
   - `scenes[].{ordinal, start_sec, duration_sec, transition, transition_duration_sec,
     media, text}`;
   - `media[].{slot_id, asset_id}` — только эти два поля;
   - `text[].{slot_id, content}` — только эти два поля;
   - `audio` = `null` | `{slot_id, asset_id, start_sec}`;
   - `start_sec` первой сцены = 0, каждой следующей = сумма `duration_sec`
     предыдущих сцен (сцены непрерывны);
   - `additionalProperties:false`: никаких лишних полей, в т.ч. в `media`/`text`;
   - сумма `duration_sec` ≥ `duration_range.min_sec` и ≤ `duration_range.max_sec`
     шаблона и ≤30;
   - `duration_sec` видео-сцены = `duration_sec` выбранного видео-ассета (trim/in/out/
     скорость запрещены); фото-сцена — `duration_sec` ≥ `min_duration_sec` сцены;
   - `transition` — из `transition_options.allowed` соответствующей сцены шаблона;
     `transition_duration_sec` — в диапазоне `transition_options.duration_sec`;
   - число сцен = числу сцен шаблона (`scenes.length`), ordinal — порядок сцен
     шаблона; `media`-слоты — в пределах `min_count..max_count` своей сцены;
     `text` — ровно слоты этой сцены и строго из выбранного сценария;
   - `audio` — только если `audio_policy.allowed=true`; иначе `null`; `start_sec`
     аудио = 0 или начало одной из сцен;
   - `asset_id` — только из результатов search-tools этого generation (правило уже
     есть, сохранить).
3. Сохранить `[STORYBOARD_V3_TOOLS]`, `encodeStoryboardV3Context`,
   `decodeStoryboardV3Context`, правила про тексты из сценария, аудио 0/1,
   данные из tools и «только JSON-объект без markdown». Схему и правила не дублировать
   без нужды в user-сообщении.
4. Не менять `validateStoryboardV3`, `STORYBOARD_V3_SCHEMA`, ADR-025, backend-поля
   storyboard.v3, `design-code`, seed и архивацию шаблонов.

### 3.2 UI-чистка выбора шаблона

Минимум, без изменения seed/архивации:

1. **Типизированный `storyboard_mode` (B-F23-1).** Поле уже приходит в JSON
   (`TemplatesService.toDto`, `templates.service.ts:157`), но не объявлено в
   `TemplateDto` (`apps/api/src/templates/dto/template.dto.ts:79–133`) и generated
   client. Выбран вариант (а): **аддитивно** объявить
   `storyboard_mode?: 'llm_tools'` в `TemplateDto`/OpenAPI и перегенерировать
   `packages/api-client` (провод не меняется). `isSelectableTemplate`/фильтр
   используют типизированное поле; cast/чтение из `schema` не применять. Это
   единственное аддитивное расширение успешной API-схемы в fix-23.
2. **Фильтр legacy:** в `selectableTemplates`/`isSelectableTemplate`
   (`apps/web/src/lib/media.ts`) дополнительно требовать
   `storyboard_mode === 'llm_tools'` (к `status === 'active'` и 4 типам композиции).
   Активных legacy без `llm_tools` — **5 из 9** (`quote_card` v8, `quote_micro` v7,
   `photo_slideshow` v3, `meme_caption` v3, `author_intro_memes` v3); фильтр скрывает
   5 и оставляет 4 llm_tools (201–204). Создание job по legacy по-прежнему даёт 422
   `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED` — ожидаемо.
   - `selectableTemplates` используется и в `App.tsx` (новый job), и в
     `useMediaCatalog` (render/rework). Намерение: legacy-шаблоны не предлагаются в
     выборе ни для новых job, ни для render/rework. Текущий шаблон старого job
     сохраняется fallback в `MediaSelectionFields`/`DraftPanel`/`ReviewQueue`
     (`buildTemplateOptions`), поэтому рендер старого job не ломается; выбор другого
     legacy-шаблона для rework намеренно недоступен. Owner-каталог
     `TemplatesManager` фильтр не использует.
3. **Тексты:** «без медиа в Sprint 1» — описание **активного legacy** `quote_card` v8
   (история seed), скрывается фильтром; seed не править. «3 сцен» заменить на
   корректное склонение (`1 сцена / 2 сцены / 3 сцены / 5 сцен`) в `TemplatePicker`,
   `MediaSelectionFields` (и в `TemplatesManager`, где выводится `scene_count`) —
   одной функцией-хелпером.
4. **Дубль карточки:** старый S3.5-шаблон «Фото-подборка: 4 кадра» и новый
   «Фото-подборка с tool-поиском» оба активны и имеют `photo_slideshow`; фильтр по
   `llm_tools` оставляет только новый. Не удалять/не переименовывать seed.
5. **Блок выбранного шаблона (`TemplatePicker`):** убрать дубли и лишние
   технические поля карточки — повторные `title/description/version` и `dl` с
   типом, категорией, стилем, длительностью, числом сцен, форматом, статусом,
   правами, источником. Оставить описание шаблона (из карточки), `schema.scene_note`
   **если он есть** (у llm_tools-шаблонов `scene_note` может отсутствовать) и список
   слотов (`slot_id`, обязательность, `maxChars`, описание). Технические поля
   остаются в owner-разделе «Шаблоны» (`TemplatesManager`).
6. **`JobScreen`:** секцию «Параметры job» сделать раскрываемой (например,
   `<details>`/кнопка) и по умолчанию свёрнутой; содержимое не удалять. «Снимок
   запроса» оставить видимым и не сворачивать. Дубли/лишние поля в шаблоне и
   параметрах убрать; это UI-only.

## 4. Что НЕ меняется

- S1–S3.5 критерии, ТЗ и сценарии; история и старые job/снимки не переписываются.
- `storyboard.v3` JSON-схема, `validateStoryboardV3`, серверные поля и backend-логика
  storyboard; ADR-025; `design-code`; seed/архивация шаблонов.
- Успешные API-схемы не ломаются; единственное аддитивное изменение — объявление
  уже приходящего в JSON поля `storyboard_mode?: 'llm_tools'` в `TemplateDto`/
  OpenAPI и перегенерация api-client (провод не меняется).
- Safety/инварианты, запрет CTA «сохрани/поделись», запрет URL/trim, лимиты текста.
- fix-25 (idea «диагноз») не включается.
- `.env` не читается и не печатается; commit/push не выполняются.

## 5. Тесты

- **Unit на промпт:** stub LLM фиксирует `messages` при storyboard-этапе; system
  содержит `JSON.stringify(STORYBOARD_V3_SCHEMA)` и все правила из §3.1; сохранены
  маркер `[STORYBOARD_V3_TOOLS]` и контекст (`decodeStoryboardV3Context` работает);
  в промпт не попали лишние секреты/поля.
- **Integration/fake:** fake-LLM (`isStoryboardV3Request`, `[STORYBOARD_V3_TOOLS]`)
  собирает storyboard.v3 для llm_tools-шаблона; job проходит storyboard и сохраняет
  `storyboard.v3`; события `storyboard.generated`/`storyboard.validated` есть.
  Регрессия: `FAKE_LLM_MODE=invalid_schema`/`invalid_json` по-прежнему даёт ошибку
  валидатора, а не пропускает невалидный storyboard.
- **Контракт/типы:** `TemplateDto`/OpenAPI объявляют `storyboard_mode?: 'llm_tools'`;
  generated api-client перегенерирован; `contract:check`/drift и web typecheck без
  cast. Unit на `isSelectableTemplate`: active + 4 типа + `llm_tools` → true;
  active legacy → false; archived/без composition → false. Добавить в тестовый
  контур web (минимальный pure-unit/node:test; UI-раннер не обязателен). Unit на
  `TemplatesService.toDto` (API) — поле приходит в JSON для llm_tools.
- **UI:** `apps/web` typecheck/lint/build; ручная проверка (сценарии S23-04/05).
  Автотестов web в текущем контуре нет; если появится harness — unit на склонение.

## 6. Сценарии проверки

**S23-01. Backend: storyboard.v3 собирается (fake/реальный LLM).**
Шаги: создать job по активному шаблону с `storyboard_mode=llm_tools`
(«Фото-подборка с tool-поиском» vv1), дождаться storyboard, открыть job detail и
события.
Ожидаемый след: `storyboard.v3` сохранён; у всех сцен есть `start_sec`,
`duration_sec`, `transition`, `transition_duration_sec`, `media`, `text`;
`start_sec` первой сцены 0, следующий равен сумме предыдущих; `media`/`text` без
лишних полей; `audio` null или объект из трёх полей; сумма ≤ `max_sec` и ≤30;
видео-длительность = длительности ассета, фото ≥ `min_duration_sec`; переходы из
`transition_options`; `storyboard.generated`/`storyboard.validated` в событиях.
Провал: снова `STORYBOARD_INVALID` с отсутствующим `start_sec` или
`additionalProperties` в `media`/`text`; невалидный storyboard принят.

**S23-02. Prompt-unit.**
Шаги: stub/fake LLM получает сообщения storyboard-этапа; проверить system.
Ожидаемый след: в system есть схема и правила §3.1; маркер
`[STORYBOARD_V3_TOOLS]` и контекст сохранены; user-сообщение не содержит
секретов/лишних данных.
Провал: схемы/правил нет, маркер или контекст сломаны, fake-LLM не распознаёт
запрос.

**S23-03. Fake-LLM регрессия.**
Шаги: fake-режим success — storyboard.v3 собирается; fake-режим
`invalid_schema`/`invalid_json` — job завершается ошибкой storyboard.
Ожидаемый след: success проходит, invalid-режимы отклоняются валидатором.
Провал: fake-путь не работает после правки промпта; невалидный ответ принят.

**S23-04. UI: выбор шаблона.**
Шаги: открыть генерацию под author/owner; посмотреть список шаблонов; выбрать
«Фото-подборка с tool-поиском»; раскрыть карточку выбранного шаблона; отдельно
выбрать «Мемы с tool-поиском».
Ожидаемый след: в списке только active + 4 типа + `llm_tools`; 5 legacy-шаблонов
не показаны, осталось 4 llm_tools; нет «без медиа в Sprint 1»; нет дубля
«Фото-подборка: 4 кадра vv3»; у «Фото-подборка с tool-поиском» — **4 сцены**, у
«Мемы с tool-поиском» — **3 сцены** (корректное склонение); в блоке шаблона нет
повторных/технических полей; есть слоты; `scene_note` не выводится, если его нет
(у llm_tools-шаблонов его может не быть).
Провал: legacy-шаблон в списке (5 не скрыты), старая подпись, дубль карточки,
«3 сцен», повторные поля; фильтр требует `scene_note`, которого нет.

**S23-05. UI: JobScreen.**
Шаги: создать job по llm_tools-шаблону, открыть экран job.
Ожидаемый след: «Параметры job» свёрнуты по умолчанию и раскрываются; «Снимок
запроса» виден; лишних дублей нет.
Провал: параметры раскрыты по умолчанию/исчезли, «Снимок запроса» скрыт, дубли
остались.

**S23-06. Ожидаемый 422 по legacy (регрессия).**
Шаги: через API/старый тест создать job по активному шаблону без `llm_tools`.
Ожидаемый след: 422 `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED` без изменений; UI не
предлагает такой шаблон.
Провал: API-поведение изменено (разрешён новый job по legacy) или UI предлагает
legacy.

## 7. Критерии приёмки

- В system-промпте storyboard есть `STORYBOARD_V3_SCHEMA` и правила §3.1;
  маркер/контекст/существующие правила сохранены.
- `storyboard.v3` на целевом llm_tools-шаблоне собирается; ошибки «нет
  `start_sec`» и «`additionalProperties` в `media`/`text`» не повторяются. Если
  модель нарушает схему — её по-прежнему отклоняет валидатор, issues попадают в
  retry.
- UI не предлагает legacy без `llm_tools` (скрыто 5 из 9, осталось 4 llm_tools),
  не показывает старые подписи/дубль карточки, корректно склоняет число сцен,
  убирает дубли/лишние поля шаблона; «Параметры job» свёрнуты, «Снимок запроса»
  виден; `scene_note` выводится только при наличии.
- Unit (включая `isSelectableTemplate`/DTO) + fake/integration зелёные; web
  typecheck/lint/build зелёные; contract/generated client без cast; legacy 422
  сохранён.
- Схема/валидатор/ADR-025/design-code/seed не изменены; API-схема — только
  аддитивное `storyboard_mode?: 'llm_tools'` (провод не меняется).

## 8. Оценка и риски

Оценка: 1–2 ч (промпт + unit/fake-тесты — 0,5–1,0 ч; UI-фильтр, тексты, дубль,
сворачивание и проверка — 0,5–1,0 ч).

Риски:
- Промпт удлиняется на JSON-схему → немного растут prompt-токены/стоимость; схема
  передаётся один раз, следить за лимитами.
- Модель может всё ещё добавлять лишние поля; валидатор и retry сохраняются,
  issues показывают причину.
- Фильтр скрывает 5 активных legacy-шаблонов; для новых job и render/rework они не
  предлагаются. Старый job/рендер сохраняет fallback текущего шаблона; выбор
  другого legacy-шаблона для rework намеренно недоступен (зафиксировано в §3.2).
  Проверить, что fallback не мешает выбору llm_tools.
- Аддитивное объявление `storyboard_mode` требует перегенерации api-client; без
  регенерации web typecheck/фильтр не собрать. Поле уже в JSON, провод не меняется.
- Удаление технических полей из карточки выбора уменьшает информацию для author;
  owner видит их в «Шаблонах». Если senior решит оставить часть — только без
  дублей, seed не менять.
