# Сценарии Day 34 (Sprint 4) — «Надёжность и стоимость под нагрузкой»

согласовано: да (делегировано владельцем 2026-12-21 01:55)

Версия: 1.0 (2026-12-21; `согласовано: да (делегировано владельцем 2026-12-21 01:55)`)
Основа: `tz-day34.md` v1.0, `requirements.md` §16, `sprints/sprint-04-day34.md`,
`backlog.md` §1 (задание), `docs/architecture.md` §25, `tz-sprint-03.md` (границы),
`scenarios-sprint-03.md` (формат и общие условия).
Статус: гейт «Сценарии: согласованы» закрыт 2026-12-21 (делегирование владельца 01:55); ревью старшего — OK 2026-12-21.
S1–S3 и S3.5 сценарии/критерии не переписываются; регрессия — S34-17.

## 1. Общие условия прогона

- Сервис: web — `https://<домен>/`, API — `https://<домен>/api` (контракт `/v1`);
  вход — seeded `owner`, `author`; пароли/токены — по защищённому каналу, не из
  репозитория. Один профиль в продукте.
- Окружение: локально/CI — `LLM_PROVIDER=fake`; production/VPS — реальный DeepSeek
  (`LLM_MODEL=deepseek-v4-pro`, `LLM_CHEAP_MODEL=deepseek-flash`, один ключ
  `LLM_API_KEY`). `.env` не читается и не печатается; значения не выводятся в
  отчёт/логи/консоль.
- После каждого сценария фиксируются: `пройден`/`не пройден`, тестировщик, дата,
  коммит/версия, `trace_id`, `job_id`/`turn_id`/`version_id`, время UTC прогона,
  цены pro/flash (base/peak), команда/скрипт, скриншоты/вывод без секретов.
  Невыполнимый сценарий — `не пройден` с причиной, а не пропуск.
- Нагрузочный прогон и отключение модели на production — только в согласованном с
  владельцем окне (5–10 мин), обратимо, с возвратом; после — `/health/ready` 200 и
  контрольный успешный job.
- Все секреты — только VPS/CI; в отчётах/логах/выводах скриптов нет ключей, JWT,
  сырых ответов провайдера, полных промптов/текстов пользователя.
- `push`/commit — только по прямой команде пользователя.
- Коды ошибок по ТЗ §2.9: `RATE_LIMITED` (429), `BUDGET_EXCEEDED` (429),
  `AI_QUEUE_TIMEOUT` (job `failed`), `AI_PROVIDER_ERROR`, `AI_TIMEOUT`,
  `ASSISTANT_TIMEOUT`, `STORYBOARD_TIMEOUT`.

## 2. Список сценариев

| ID | Сценарий | Критерии |
|---|---|---|
| S34-01 | Кэш включён (миграция `ai_response_cache`, fake): повтор → hit, провайдер не вызван | AC-D34-02 |
| S34-02 | Ключ кэша: модель/промпт/temperature/max_tokens/схема/tools; TTL и вытеснение | AC-D34-02 |
| S34-03 | Кэш на production (реальный DeepSeek): hit → `ai.cache.hit` cost 0, метрики; fake-режим кэш не ломает | AC-D34-02 |
| S34-04 | Промпт: аудит/сокращение; токены/символы до/после; валидация и CTA-бан сохранены | AC-D34-03 |
| S34-05 | Дешёвая модель: роутинг idea→flash, script→pro, style-preview→flash, assistant→pro; факт в событиях/стоимости; пустой `LLM_CHEAP_MODEL` | AC-D34-01 |
| S34-06 | Лимит на пользователя: 429 `RATE_LIMITED` + `Retry-After` на 4 эндпоинтах; replay; раздельность с `BUDGET_EXCEEDED` | AC-D34-04 |
| S34-07 | Дневной бюджет: 429 `BUDGET_EXCEEDED` до создания job; проверка до каждого вызова; текст/время сброса; observer | AC-D34-05 |
| S34-08 | Недоступная/ошибающаяся модель (fake и production) | AC-D34-06 |
| S34-09 | Зависание: этап-таймаут, повтор, backoff; terminal-ошибка | AC-D34-07 |
| S34-10 | Очередь/таймаут ожидания: `AI_QUEUE_TIMEOUT`; `awaiting_*` не затрагиваются; семафор `AI_CONCURRENCY` | AC-D34-08 |
| S34-11 | Замер до/после и сравнение с Днём 33 (`day34-report.md`) | AC-D34-03, AC-D34-10 |
| S34-12 | Нагрузочный прогон 20–50 параллельных запросов | AC-D34-10 |
| S34-13 | Внятный ответ пользователю вместо пустоты (web; mobile — message) | AC-D34-09 |
| S34-14 | Отключение модели на production (5–10 мин, возврат) | AC-D34-11 |
| S34-15 | Видео 5–7 мин + код | AC-D34-12 |
| S34-16 | Документы/README/runbook/.env.example без секретов | AC-D34-12 |
| S34-17 | Регрессия S1–S3/S3.5, миграции, контракт | AC-D34-12 |

## S34-01. Кэш включён (fake): повтор → hit, провайдер не вызван

Связано: AC-D34-02; TZ FR-D34-08…15, FR-D34-17, §2.10.

Реплика пользователя: реплика отсутствует — операционная проверка (тестовый стенд/fake).

Предусловия: ветка с кодом Day 34; `LLM_PROVIDER=fake`, `AI_CACHE_ENABLED=true`,
`AI_CACHE_TTL_SEC` по умолчанию (86400), `AI_CACHE_MAX_ENTRIES` по умолчанию (10 000);
миграция `0014` применена; `author`; активный шаблон `llm_tools`.

Шаги:
1. Применить миграцию на чистой БД дважды: `ai_response_cache` создана, повтор
   идемпотентен, S1–S3 таблицы на месте (`migrations-additive`/новый тест).
2. Создать job с темой T (`POST /v1/jobs`, `Idempotency-Key` K1), дождаться
   `awaiting_selection`; зафиксировать `job_id`, `ai.response` (`status=ok`,
   `payload.model=fake-llm`, `cost_usd`).
3. Создать второй job с теми же входными данными (та же тема/аудитория/свой
   текст/шаблон/настройки/промпты), другой `Idempotency-Key` K2; дождаться
   `awaiting_selection`.
4. В `job_events` второго job искать `ai.cache.hit` (`stage=idea`, `status=ok`,
   `cost_usd=0`, `payload.cached=true`, `cache_key` = sha256); `ai.response` у второго
   job — не появилось (или имеет `status=cache_hit` и `cost_usd=0` — единообразно по
   реализации; зафиксировать вариант). Сверить `jobs.cost_usd`/`tokens` второго job:
   стоимость не выросла от hit. Проверить, что провайдер не вызван: в fake — нет
   нового `ai.request` без `ai.cache.hit`/нет счётчика вызовов (или счётчик провайдера
   fake в логе/метрике не увеличился); в реальном режиме — `reels_ai_requests_total`
   не вырос (это в S34-03).
5. Повтор блока 2–3 с `AI_CACHE_ENABLED` не заданным при `LLM_PROVIDER=fake`: hit не
   происходит (кэш выключен по умолчанию в fake), провайдер вызывается — поведение
   как до Day 34.
6. Проверить, что кэш не отдаётся ни одним API (`GET /v1/jobs/*`, `/v1/admin/*`,
   `/v1/monitoring/*` не содержат `content` ответа/`cache_key` таблицы целиком);
   в логах/метриках нет сырых ответов.

Ожидаемый след: строка `ai_response_cache` по ключу после 1-го job; `ai.cache.hit` с
`cost_usd=0` во 2-м job; `jobs.cost_usd` 2-го job не больше 1-го (hit не тарифицируется);
миграция идемпотентна; в fake по умолчанию кэш выключен.

Провал: провайдер вызван повторно при включённом кэше; `cost_usd` hit > 0 или hit
попал в стоимость; кэш отдаётся API; миграция не идемпотентна или ломает S1–S3.

Статус: не пройден (не запускался).

## S34-02. Ключ кэша: модель/промпт/temperature/max_tokens/схема/tools; TTL и вытеснение

Связано: AC-D34-02; TZ FR-D34-08, FR-D34-10, FR-D34-11, FR-D34-12, FR-D34-14.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: S34-01; тесты unit/integration API; стенд с известным набором входов.

Шаги:
1. Unit: `computeCacheKey` — два одинаковых набора дают одинаковый ключ; изменение
   любого поля (`provider`, фактической `model`, `temperature`, `max_tokens`,
   `schema_name`, `json_response`, `has_tools`, `messages`) меняет ключ; время,
   `trace_id`/`job_id`/`user_id`, provider-алиасы tools не входят.
2. Изменить `LLM_CHEAP_MODEL`/`LLM_MODEL` на стенде — повторный job с тем же
   промптом: новый ключ, провайдер вызван (не hit старого ответа).
3. Изменить новую версию промпта (system/инварианты) — ключ меняется; старые записи
   кэша остаются до TTL; job со старым снимком промпта (не переписывается) получает
   свой ключ.
4. Некорректный ответ (fake `invalid_json`/`invariant_violation`/пустой ответ):
   запись в кэш **не** создаётся; после исправления режима — провайдер вызывается.
5. TTL: `AI_CACHE_TTL_SEC=1` — запись истекла; повтор — miss и новый вызов; после
   `DELETE FROM ai_response_cache WHERE expires_at < now()` (purge в sweep) — запись
   удалена. TTL=0 — запись не истекает.
6. Вытеснение: `AI_CACHE_MAX_ENTRIES=2` — после 3 записей самая старая по
   `last_used_at` удалена; hit обновляет `last_used_at`/`hit_count` (проверить, что
   использованная запись не вытесняется первой).
7. Race: два одинаковых параллельных запроса одновременно — один вставляет, второй
   получает hit/OK (`ON CONFLICT DO NOTHING`), без дублей по `cache_key`; в таблице
   одна строка, `hit_count` корректен.
8. Кэш с tool-calls (storyboard/assistant): ответ с `tool_calls` кэшируется по ключу
   сообщений и отдаётся как hit; backend-валидация и tool-шаги выполняются заново
   (по ТЗ — на гейте; зафиксировать фактическое поведение).

Ожидаемый след: тесты ключа/валидности/TTL/вытеснения/гонки зелёные; некорректные
ответы не в кэше; смена модели/промпта даёт miss; `last_used_at`/`hit_count`
обновляются; `expires_at` соответствует TTL.

Провал: ключ не меняется при смене модели/промпта/temperature/схемы; невалидный
ответ закэширован; TTL/лимит не действуют; дубли ключей; hit ресурсов не
обновляет `last_used_at`.

Статус: не пройден (не запускался).

## S34-03. Кэш на production (реальный DeepSeek): hit → `ai.cache.hit` cost 0, метрики

Связано: AC-D34-02; TZ FR-D34-13, FR-D34-17, §2.8, §6.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: production/VPS с реальным ключом DeepSeek, `AI_CACHE_ENABLED=true`,
`LLM_PROVIDER=deepseek`, цены pro/flash по окну; согласованное окно; `author`.

Шаги:
1. Снять baseline `/metrics` (и/или `/v1/monitoring/summary`): `reels_ai_requests_total`,
   `reels_ai_cost_usd_total`, `reels_budget_used_usd`.
2. Создать job с темой T; дождаться `awaiting_selection`; зафиксировать `ai.response`
   (модель `deepseek-flash` — см. S34-05) и его `cost_usd`.
3. Создать второй job с теми же входами (новая `Idempotency-Key`); в `job_events` —
   `ai.cache.hit` с `cost_usd=0`, `stage=idea`, `model=deepseek-flash`; `ai.response`
   за идею у 2-го job не добавился (или `status=cache_hit`, cost 0); проверить
   `reels_ai_requests_total` — не вырос (провайдер не вызван; `reels_ai_cache_requests_total
   {result="hit",kind="llm",stage="idea"}` вырос), `reels_ai_cost_usd_total` —
   не изменился от идеи (зафиксировать до/после).
4. Скрин/вывод метрик до/после; время UTC прогона; цены.
5. Проверить, что `ai_response_cache` недоступна через API/monitoring; в отчёте —
   только счётчики, без текстов ответов.

Ожидаемый след: строка кэша; `ai.cache.hit` cost 0; метрика hit растёт, requests/cost
за идею не растут; UI job-экрана показывает результат без изменений (idea отображается
как обычно); нет вызова провайдера.

Провал: провайдер вызван повторно (requests/cost выросли); hit повлиял на стоимость
или бюджет; кэш выдаёт сырой текст через API; в метриках/логах появились сырые
ответы/секреты.

Статус: не пройден (не запускался).

## S34-04. Промпт: аудит и сокращение; токены/символы до/после; валидация сохранена

Связано: AC-D34-03; TZ FR-D34-18…21.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: контрольный набор 5–8 входов (тема/аудитория/свой текст/шаблон/настройки
из `day34-report.md`); baseline-коммит/ветка до правки `prompt-composer`; активные
промпты/design-code без изменений (или новая версия промпта — зафиксировать).

Шаги:
1. На baseline прогнать контрольный набор (fake или реальный DeepSeek, как в отчёте),
   зафиксировать `prompt_tokens`/`ai_exchanges.prompt` длину/`prompt_sha256` по стадиям
   idea/script (генерация/ревизия/repair).
2. На ветке Day 34 повторить тот же набор; зафиксировать те же поля и `prompt_sha256`.
3. Сравнить: число символов/строк промпта уменьшилось; `prompt_tokens` не выросло;
   таблица до/после — в `day34-report.md`.
4. Проверить сохранение ограничений: CTA-формы (`FORBIDDEN_CTA_WORD_FORMS`) в
   промпте присутствуют; `maxChars`/бюджеты слотов/`layoutText`-правило; JSON-схемы
   и их имена; порядок слоёв `PROMPT_LAYER_ORDER`; русский язык; safety/инварианты;
   валидаторы не ослаблены (`git diff` текстов валидаторов пуст).
5. Прогнать валидацию на контрольном наборе: доля успешных стадий/число
   `AI_INVALID_OUTPUT`/`TEXT_OVERFLOW` не хуже baseline; на fake-режимах
   (`invalid_json`, `invariant_violation`, `max_texts`, `repair_*`) — результаты как
   раньше.
6. Проверить, что старые снимки job (`prompt_versions`) не переписаны, новые версии
   промптов имеют `version+1`, история сохраняется.

Ожидаемый след: таблица токенов/символов до/после (уменьшение или обоснование);
CTA/лимиты/схемы/порядок слоёв сохранены; валидация не хуже; старые снимки целы.

Провал: удалённое правило ухудшило валидацию/CTA/лимиты; валидатор ослаблен; снимки
job перезаписаны; нет данных до/после.

Статус: не пройден (не запускался).

## S34-05. Дешёвая модель: роутинг и фактическая модель в записях; пустой `LLM_CHEAP_MODEL`

Связано: AC-D34-01; TZ FR-D34-01…07, §2.8.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: стенд/VPS с `LLM_PROVIDER=deepseek`, `LLM_MODEL=deepseek-v4-pro`,
`LLM_CHEAP_MODEL=deepseek-flash`, цены pro/flash по окну; либо fake с моделью
`fake-llm`; активный шаблон; `author`; тестовый-style профиль для preview.

Шаги:
1. Создать job (тема T), дождаться `awaiting_selection`: в `ai.response` (idea) —
   `payload.model=deepseek-flash`, `cost_usd` = токены × цена flash; `ai_exchanges.model`
   = `deepseek-flash`; `jobs.model` = `deepseek-v4-pro` (снимок основной, не
   переписывается).
2. Выбрать идею, `POST /v1/jobs/{id}/select-script` (или `select-idea`): в `ai.response`
   (script) — `payload.model=deepseek-v4-pro`, стоимость по цене pro; `payload.purpose`
   (generation/revision/repair) присутствует.
3. Выбрать вариант → storyboard tool-поиск: `ai.response` (и события storyboard) —
   `payload.model=deepseek-v4-pro`; tool-вызовы с tools у pro.
4. `POST /v1/assistant/chat`: `assistant.llm.call` `model=deepseek-v4-pro` (tools);
   проверить, что assistant не идёт на flash.
5. `POST /v1/style-profile/preview` (черновик стиля): `style_profile.llm.call`
   `model=deepseek-flash`, стоимость по цене flash; `jsonResponse`-режим есть.
6. `POST /v1/knowledge/reindex` (RAG-эмбеддинги) — LLM-модель не используется;
   стоимость не меняется (вне объёма Day 34).
7. Метрики: `reels_ai_requests_total{model="deepseek-flash"|"deepseek-v4-pro",...}`,
   `reels_ai_cost_usd_total{model=...}` — обе метки присутствуют; неизвестная модель
   → `other`.
8. Перезапустить API/worker с пустым `LLM_CHEAP_MODEL`: job целиком (idea/script/
   storyboard) → `deepseek-v4-pro`; `jobs.model`/события — pro; стоимость по pro;
   поведение как до Day 34.
9. Сравнение стоимости: для одного контрольного job — стоимость idea на flash vs
   стоимость idea на pro (и доля idea в стоимости job) — в отчёте.

Ожидаемый след: idea → flash, script/revision/repair/storyboard → pro, assistant → pro,
style preview → flash; фактическая модель в `ai.response`/`ai_exchanges`/`assistant.llm.call`/
`style_profile.llm.call`; `jobs.model` неизменен; пустой `LLM_CHEAP_MODEL` → всё на pro;
метки `model` работают; стоимость считается по цене фактической модели.

Провал: tool-вызовы на flash; модель в событиях не фактическая (всегда pro по
`LLM_MODEL`); стоимость считается по цене pro для flash (или наоборот); пустой
`LLM_CHEAP_MODEL` ломает конфиг/вызов; `jobs.model` переписан.

Статус: не пройден (не запускался).

## S34-06. Лимит на пользователя: 429 `RATE_LIMITED` + `Retry-After`

Связано: AC-D34-04; TZ FR-D34-22, FR-D34-23, FR-D34-25, FR-D34-26, §2.9.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: стенд/CI или согласованное окно на production; `RATE_LIMIT_AI_PER_MIN=3`
(для быстрого прогона; отдельно — дефолт 20); `author`; `LLM_PROVIDER=fake` или
реальный; активный шаблон.

Шаги:
1. `POST /v1/jobs` (разные `Idempotency-Key`, разные темы) 3 раза за <60 с → 202;
   4-й → 429: тело `{error: {code: "RATE_LIMITED", message, trace_id, details:{
   scope:"rate_limit", retry_after_sec, limit:3, window_sec:60}}}`, заголовок
   `Retry-After` ≥ 1, совпадает с `details.retry_after_sec`; `trace_id` совпадает с
   `x-trace-id`; job для 4-го не создан (`GET /v1/jobs` не содержит его).
2. Повторить для `POST /v1/assistant/chat` (4-й → 429 `RATE_LIMITED`; turn не создан/
   `assistant.turn.started` не пишется), `POST /v1/style-profile/preview` (4-й → 429),
   `POST /v1/knowledge/reindex` (owner; 4-й → 429). Для `reindex` — owner, т.к. author
   403.
3. Идемпотентный replay: на 4-м запросе `POST /v1/jobs` с тем же `Idempotency-Key`
   и тем же payload, что у успешного 1-го, — replay 202 (тот же `job_id`), не 429;
   найти порог: replay не расходует лимит.
4. Лимит по пользователю: `owner` в том же окне не ограничен (или считается
   отдельно); другой пользователь не отравлен.
5. Подождать освобождения окна (≥60 с/`Retry-After`) — следующий запрос 202.
6. Раздельность: сценарий S34-07 (бюджет) даёт `BUDGET_EXCEEDED`, а не `RATE_LIMITED`;
   тексты/коды в UI (`ErrorNotice`) различаются; `RATE_LIMITED` не путается с
   `MONITORING_RATE_LIMITED` (monitoring agent token).
7. `RATE_LIMIT_AI_PER_MIN=0` — лимит выключен, запросы не отклоняются (рекомендация;
   проверить фактическое поведение по ТЗ §2.8).
8. OpenAPI/api-client: 429/`RATE_LIMITED`/`Retry-After` описаны; `contract-drift` OK.

Ожидаемый след: 429 `RATE_LIMITED` с `Retry-After`/`trace_id` на всех 4 эндпоинтах;
replay 202; лимит per-user; окно освобождается; коды/тексты различимы; без создания
job/turn/версии на отклонённом запросе.

Провал: отклонённый запрос создал job/turn/версию; replay даёт 429; нет `Retry-After`;
`RATE_LIMITED` смешивается с `BUDGET_EXCEEDED`; лимит глобальный, а не per-user;
лимит не сбрасывается.

Статус: не пройден (не запускался).

## S34-07. Дневной бюджет: 429 `BUDGET_EXCEEDED` до создания job; до каждого вызова

Связано: AC-D34-05; TZ FR-D34-24, FR-D34-25, FR-D34-26.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: стенд/CI (не production-бюджет, если нет согласованного окна);
`AI_DAILY_BUDGET_USD` малый (например, меньше стоимости одного job по текущим ценам,
либо исчерпан предыдущими запросами в текущие UTC-сутки); `AI_JOB_BUDGET_USD` по
умолчанию; `author`; `LLM_PROVIDER=fake` с ненулевыми ценами или DeepSeek.

Шаги:
1. Довести дневную сумму `dailyCostUsd` до ≥ `AI_DAILY_BUDGET_USD` (известными
   запросами в тот же UTC-день); зафиксировать `reels_budget_used_usd`/`reels_budget_limit_usd`
   и сумму из SQL (как в `BudgetService`).
2. `POST /v1/jobs` (новая `Idempotency-Key`): 429, `code=BUDGET_EXCEEDED`,
   `details.scope="daily"`, `resets_at` = ближайшие 00:00 UTC (ISO), `retry_after_sec`
   соответствует числу секунд до 00:00 UTC, заголовок `Retry-After`; `message` —
   понятный («до 00:00 UTC»/«через HH:MM»); job НЕ создан (нет `GET /v1/jobs` записи,
   нет `job.created`), `trace_id` есть.
3. `POST /v1/assistant/chat`: 429 `BUDGET_EXCEEDED` (проверка до вызова LLM, как
   сейчас) — turn без LLM-стоимости; `POST /v1/style-profile/preview`: 429
   `BUDGET_EXCEEDED`.
4. Настроить «бюджет исчерпан после создания job»: создать job при бюджете
   достаточном для создания, но исчерпанном к моменту worker-вызова (или
   `AI_JOB_BUDGET_USD=0`): job → `failed` с `error_code=BUDGET_EXCEEDED`,
   `details.scope=daily|job`, `stage`, `attempt`; событие `ai.response` с ошибкой
   (как сейчас) или `job.failed`; не вечный `processing`.
5. `AI_DAILY_BUDGET_USD=0` — всё отклоняется (как сейчас: `limit <= 0` → exceeded).
6. Observer блока «бюджет» (S3): при `ratio ≥ MONITORING_BUDGET_ALERT_RATIO` —
   алерт/уведомление как раньше (на стенде/в окне); код/поведение S3-алерта не
   изменены; `reels_budget_exceeded_total{scope="daily"}` растёт.
7. `RAG_CHAT_BUDGET_EXCEEDED` — не используется в `/v1/assistant/chat`, поведение
   S2-истории не меняется (отдельно не ретестируется).

Ожидаемый след: 429 `BUDGET_EXCEEDED` до создания job (job/`job.created` нет), текст
и `resets_at`/`Retry-After` до 00:00 UTC; проверка до каждого вызова сохранена; UI
различает `BUDGET_EXCEEDED`/`RATE_LIMITED`; observer-алерт по бюджету работает как
в S3 (не сломан).

Провал: job создан при исчерпанном бюджете; `BUDGET_EXCEEDED` смешан с `RATE_LIMITED`
или без `scope`/времени сброса; нет `Retry-After`; проверка до вызова worker
удалена; observer-алерт сломан.

Статус: не пройден (не запускался).

## S34-08. Недоступная/ошибающаяся модель

Связано: AC-D34-06; TZ FR-D34-28, FR-D34-33, FR-D34-34, §2.9.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: (A) локально/CI — `FAKE_LLM_MODE=provider_error`/`transient_provider_error`/
`invalid_json`/`timeout` и `FAKE_ASSISTANT_MODE=tool_error`/аналогичные; (B) стенд/
production (окно) — недоступный провайдер (см. S34-14) или неверный `LLM_BASE_URL`
(без печати ключа). `AI_MAX_ATTEMPTS=3`, `AI_RETRY_BASE_MS=500`; `author`.

Шаги:
1. (A) job со `FAKE_LLM_MODE=provider_error`: в событиях `ai.response` `status=error`,
   `error_code=AI_PROVIDER_ERROR`; `retry.scheduled` с `backoff_ms` (500, 1000);
   после 3 попыток job `failed`: `error.code=AI_PROVIDER_ERROR`, `error.message` —
   понятный, `error.details`: `stage`, `attempt`, `provider`, `provider_code`,
   `provider_type` (`provider_status`, `model` — если есть); без сырых тел/ключей.
2. (A) `transient_provider_error`: первые попытки ошибка, затем успех — job доходит
   до `awaiting_selection`; попытки/backoff зафиксированы.
3. (A) `invalid_json`: `AI_INVALID_OUTPUT`/`AI_PROVIDER_ERROR` по существующей
   семантике (не менять); ошибки без утечки текста ответа.
4. (A) assistant при ошибке провайдера: 502 `AI_PROVIDER_ERROR`, `message`, `trace_id`,
   `details` (`provider`, `provider_code`, `provider_type`, `stage=assistant`,
   `attempt`…) — безопасные; turn остаётся в истории (как сейчас); UI — `ErrorNotice`
   с текстом; не пустота.
5. (A) style-profile preview при ошибке: 502 `AI_PROVIDER_ERROR` (как сейчас) с
   сообщением; storyboard при ошибке: job `failed` с `AI_PROVIDER_ERROR`/
   `STORYBOARD_TIMEOUT` и безопасными деталями.
6. (B) HTTP-статус/тело провайдера не утекают: в API-ответе/`job_events`/логах/отчёте
   нет `authorization`, ключа, тела ответа провайдера; в `reels_ai_errors_total`
   `{error_code="AI_PROVIDER_ERROR"}` растёт, `provider_status` 5xx отражается в
   `details`/метрике.
7. Проверить, что ошибка не кэшируется (S34-02) и не даёт hit.

Ожидаемый след: ретраи → terminal `AI_PROVIDER_ERROR` с безопасными деталями и
`trace_id`; job `failed`/UI-карточка; assistant 502 с сообщением; transient-ошибка
восстанавливается; утечек нет.

Провал: пустой ответ/пустой экран; бесконечный `processing`; сырые тело/ключ в
ответе/логе/событии; ошибка закэширована; assistant вернул 200 с пустым содержимым.

Статус: не пройден (не запускался).

## S34-09. Зависание: этап-таймаут, повтор, backoff

Связано: AC-D34-07; TZ FR-D34-29, FR-D34-35.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: стенд/CI; `FAKE_LLM_MODE=timeout`/`slow` (`FAKE_LLM_DELAY_MS`),
`AI_STAGE_TIMEOUT_MS` уменьшен для теста (например, 2000 мс) или реальный медленный
провайдер; `AI_MAX_ATTEMPTS=3`; для assistant — `ASSISTANT_LLM_TIMEOUT_MS`/`TOTAL`.

Шаги:
1. job с `FAKE_LLM_MODE=timeout`/`slow`: попытка обрывается по `AI_STAGE_TIMEOUT_MS`;
   `ai.response` `status=error`, `error_code=AI_TIMEOUT`; `retry.scheduled` с
   `backoff_ms`; после `AI_MAX_ATTEMPTS` — job `failed` `AI_TIMEOUT`,
   `error_details`: `stage`, `attempt`, `timeout_ms`, `type=stage_timeout`;
   `error_message` — «Превышен таймаут стадии AI после всех попыток».
2. `slow` с задержкой меньше таймаута — успех с первой попытки (контроль).
3. assistant: зависший LLM-вызов → `AI_TIMEOUT` (504) или `ASSISTANT_TIMEOUT` (504
   при общем дедлайне) с `details` (timeout_ms, type); не зависает HTTP;
   `assistant.llm.call` `status=failed`, `error_code`; клиент получает 504 + текст.
4. storyboard: зависание tool-раунда → `STORYBOARD_TIMEOUT` (или `AI_TIMEOUT` —
   по реализации) после попыток; job `failed` с деталями `stage=storyboard`.
5. Проверить, что таймаут не оставляет зависших `processing`-job: `worker` sweep/
   lease не нужен (job `failed`), очередь не забита; `GET /v1/jobs/{id}` показывает
   `failed` с ошибкой.
6. Проверить, что после таймаута нет кэш-записи и нет hit.

Ожидаемый след: таймаут → повтор по `AI_MAX_ATTEMPTS` с backoff → terminal `AI_TIMEOUT`
с деталями; assistant 504 `AI_TIMEOUT`/`ASSISTANT_TIMEOUT`; storyboard
`STORYBOARD_TIMEOUT`; нет зависших job.

Провал: вечный `processing`; нет повтора/backoff; `AI_TIMEOUT` без деталей/сообщения;
assistant висит дольше дедлайна; таймаут закэширован.

Статус: не пройден (не запускался).

## S34-10. Очередь/таймаут ожидания (`AI_QUEUE_TIMEOUT`) и семафор (`AI_CONCURRENCY`)

Связано: AC-D34-08; TZ FR-D34-30, FR-D34-31, FR-D34-32.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: стенд с worker (`WORKER_CONCURRENCY=1` или дефолт), `AI_QUEUE_WAIT_TIMEOUT_MS`
уменьшен для теста (например, 10 000 мс) или stop worker на время; `AI_CONCURRENCY=1`;
`LLM_PROVIDER=fake` с `FAKE_LLM_DELAY_MS` (медленная стадия) или реальная модель;
`author`; `RATE_LIMIT_AI_PER_MIN=0`.

Шаги:
1. Создать 2–3 job при worker, обрабатывающем медленно (или с остановленным
   worker): 1-й в `processing`, остальные в `queued`; ждать `AI_QUEUE_WAIT_TIMEOUT_MS`.
2. Job с истёкшим ожиданием → `failed`: `error.code=AI_QUEUE_TIMEOUT`,
   `error.message` понятный, `error.details: {stage, queue_wait_ms, timeout_ms}`;
   события `job.status_changed`/`job.failed` + `ai.queue_timeout` (`trace_id`,
   `queue_wait_ms`); job не остаётся в `queued`; `reels_ai_queue_timeouts_total`
   вырос; `reels_queue_depth` уменьшился.
3. Job в `awaiting_selection`/`awaiting_script` дольше `AI_QUEUE_WAIT_TIMEOUT_MS` —
   **не** переводится в `failed` (ожидание человека не является ожиданием очереди).
4. После возврата worker: job, которые успели начать обработку (`processing`), не
   отбрасываются; job с `AI_QUEUE_TIMEOUT` не переставляются в очередь автоматически
   (терминальный); пользователь создаёт новую с `Idempotency-Key` (старый не
   переиспользуется).
5. Семафор `AI_CONCURRENCY=1`: отправить 2 одновременных `POST /v1/assistant/chat`
   (или style preview) — в API одновременно ≤1 LLM-вызов (по логам/метрике
   `reels_ai_semaphore_in_flight`); 2-й выполняется после 1-го (в пределах дедлайна)
   или получает 504 `ASSISTANT_TIMEOUT`/`AI_TIMEOUT` с понятным сообщением/`reason=
   ai_queue_busy` (по ТЗ FR-D34-32), не зависает.
6. `AI_CONCURRENCY=0` (выключено, если принято) — семафор не ограничивает (проверить
   по ТЗ §2.8); дефолт `AI_CONCURRENCY` не меняет поведение при 1 запросе.
7. `AI_QUEUE_WAIT_TIMEOUT_MS=0` — job не переводятся в `AI_QUEUE_TIMEOUT` (выключено).

Ожидаемый след: `queued`-job после порога → `failed` `AI_QUEUE_TIMEOUT` с
`queue_wait_ms`/`timeout_ms` и событием; `awaiting_*` не затронуты; семафор
ограничивает in-flight LLM-вызовы API; дедлайн → понятная 504-ошибка; нет вечного
`queued`/`processing`.

Провал: вечный `queued`; `AI_QUEUE_TIMEOUT` у `awaiting_*`; семафор не ограничивает
(одновременно > N вызовов); зависание HTTP за семафором; отложенные job теряются
(не `processing`/не `failed`); нет события/полей.

Статус: не пройден (не запускался).

## S34-11. Замер до/после и сравнение с Днём 33

Связано: AC-D34-03, AC-D34-10; TZ FR-D34-37, FR-D34-40, §6.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: доступ к метрикам `D3`/Prometheus (S3) и/или локальному baseline;
контрольный набор 5–8 входов; окно UTC и цены pro/flash (base/peak) зафиксированы.

Шаги:
1. Снять метрики Дня 33 за период (если есть данные): `reels_ai_cost_usd_total`,
   `reels_ai_requests_total`, `reels_ai_request_duration_seconds` (p50/p95),
   `reels_ai_retries_total`, `reels_ai_errors_total`, `reels_queue_depth`,
   `/v1/monitoring/summary`. Если данных Дня 33 нет/несовместимы — зафиксировать
   локальный baseline на коде до изменений (S34-04/S34-05 с baseline-коммитом) и
   явно указать метод.
2. Прогнать тот же контрольный набор на коде Day 34 (production/VPS или стенд, как
   в отчёте): стоимость (токены × цена фактической модели), доля кэш-хитов,
   p50/p95, retry/error rate, размер промпта (промпт-токены), стоимость idea vs
   script.
3. Заполнить таблицу в `day34-report.md`: показатели «День 33 → Day 34», окно UTC,
   цены, N, способ baseline; объяснить разницу (peak/off-peak, кэш, роутинг, промпт,
   модель).
4. Проверить, что в отчёте нет секретов/сырых ответов/ключей; есть список
   ограничений и что не проверялось.

Ожидаемый след: `day34-report.md` с таблицей до/после, методом baseline, окном/ценами,
стоимостью/кэш-хитами/p95/ошибками/промптом; выводы и ограничения.

Провал: нет сравнения или оно несопоставимо без объяснения; метрики подменены
оценкой; в отчёте секреты/сырые данные; нет времени/цен.

Статус: не пройден (не запускался).

## S34-12. Нагрузочный прогон 20–50 параллельных запросов

Связано: AC-D34-10; TZ FR-D34-38, §6.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: production/VPS в согласованном окне или стенд; скрипт
`infra/scripts/day34-loadtest.*`; `LLM_PROVIDER=deepseek` (или fake для стенда);
`WORKER_CONCURRENCY` дефолт; `AI_QUEUE_WAIT_TIMEOUT_MS` не тестовый (по умолчанию
120 000); `RATE_LIMIT_AI_PER_MIN=20` и отдельный прогон с 0 (или ≥N) — зафиксировать;
`author`.

Шаги:
1. Прогон N1=30 `POST /v1/jobs` (разные темы, уникальные `Idempotency-Key`) за
   короткое окно (параллельно, пул 30) — зафиксировать: принятые 202/429
   `RATE_LIMITED`/ошибки, время; скрипт не печатает токены.
2. Наблюдать до завершения: `reels_queue_depth` (пик), `reels_queue_oldest_age_seconds`,
   `reels_ai_semaphore_in_flight` (если есть), статусы `jobs` (`queued`/`processing`/
   `awaiting_selection`/`failed`), `queue_wait_ms` из событий, latency p50/p95,
   `reels_ai_requests_total`/`reels_ai_cost_usd_total`/`reels_ai_errors_total`/
   `reels_ai_retries_total`, `reels_ai_cache_requests_total` (по идеям с одинаковой
   темой — hit; с разными — miss).
3. Убедиться: нет необработанных 5xx-штормов (0 `INTERNAL_ERROR`/unhandled 5xx в
   ответах; ошибки — только структурированные `RATE_LIMITED`/`BUDGET_EXCEEDED`/
   `AI_*`); job дошли до terminal/`awaiting_*` в пределах разумного окна (или
   `AI_QUEUE_TIMEOUT` при включённом пороге); очередь не растёт бесконечно.
4. Ограниченная выборочная обработка (или полная) до `awaiting_*`: стоимость
   суммарно и на job; кэш-хиты; сравнить с ожиданием (N × средняя стоимость × цена).
5. N2=20 `POST /v1/assistant/chat` (и/или style preview) параллельно — 429
   `RATE_LIMITED`/`AI_TIMEOUT`/`ASSISTANT_TIMEOUT` по лимиту/семафору; in-flight
   ≤ `AI_CONCURRENCY`; нет зависаний; все ответы структурированы.
6. Повторить при `RATE_LIMIT_AI_PER_MIN=0` (или ≥N) — подтвердить, что груз
   обрабатывается очередью, а не отбрасывается лимитом; зафиксировать `queue_wait_ms`
   и число `AI_QUEUE_TIMEOUT` (при дефолтном пороге — 0).
7. После прогона: все job в terminal/`awaiting_*` (или явно учтены), нет «висящих»
   `queued`; `/health/ready` 200; бюджет/стоимость в пределах окна — в отчёте.

Ожидаемый след: протокол прогона (N, команда, окно UTC, цены, пользователь),
метрики пика/итога, 0 необработанных 5xx, `reels_queue_depth` ограничен, job
доведены до terminal/`awaiting_*`, `in-flight ≤ AI_CONCURRENCY`, `reels_ai_cache_requests_total`
hit/miss, стоимость/токены; таблица в `day34-report.md`.

Провал: 5xx-шторм; job висят в `queued`/`processing` бесконечно; очередь растёт без
ограничения; in-flight > `AI_CONCURRENCY`; скрипт напечатал секреты; нет данных
протокола.

Статус: не пройден (не запускался).

## S34-13. Внятный ответ пользователю вместо пустоты

Связано: AC-D34-09; TZ FR-D34-25…27, FR-D34-33.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: стенд/CI (fake) или окно на production; `author` и (для лимитов)
`owner`; web-приложение production-сборки; для mobile — APK из CI с тем же base URL.

Шаги (web):
1. `POST /v1/jobs` в состоянии 429 `RATE_LIMITED`: `ErrorNotice` показывает
   название/текст подсказки для `RATE_LIMITED`, `Код: RATE_LIMITED`, `trace_id:`,
   время сброса (через N с) — не общий «Превышен лимит или бюджет».
2. `POST /v1/jobs` в состоянии 429 `BUDGET_EXCEEDED`: текст «до 00:00 UTC/через HH:MM» +
   `Код: BUDGET_EXCEEDED` + `trace_id`; `details` отображает `scope`, `stage`/
   `attempt` (whitelist `extractErrorDetails`).
3. Job `failed` `AI_PROVIDER_ERROR`/`AI_TIMEOUT`/`AI_QUEUE_TIMEOUT`: JobScreen
   показывает карточку ошибки `error.code`, `message`, `details` (stage/attempt/
   timeout_ms/scope/provider…), `trace_id` (из job); подсказка `CODE_HINTS` для
   `AI_QUEUE_TIMEOUT`/`AI_PROVIDER_ERROR`/`AI_TIMEOUT`.
4. Assistant `POST /v1/assistant/chat` → 502 `AI_PROVIDER_ERROR` / 504 `AI_TIMEOUT`/
   `ASSISTANT_TIMEOUT` / 429 `RATE_LIMITED`/`BUDGET_EXCEEDED`: в чате — понятный
   текст ошибки + код + `trace_id`, не пустой пузырь; чат остаётся рабочим после
   ошибки (можно продолжить).
5. Style-profile preview → 502/429: `ErrorNotice` с текстом.
6. Проверить, что для произвольной ошибки AI тело ответа не пустое: `error.code`,
   `error.message`, `error.trace_id` всегда есть (конверт); на экране нет «белого»
   экрана/пустого `<div>`.

Шаги (mobile):
7. APK из CI, те же ошибки через API: экран показывает `message` API и `trace_id`
   (если есть); мобильные экраны/контракт не меняются; коды не падают.

Ожидаемый след: для `RATE_LIMITED`, `BUDGET_EXCEEDED`, `AI_QUEUE_TIMEOUT`,
`AI_PROVIDER_ERROR`, `AI_TIMEOUT` в web — разные тексты/подсказки, код, `trace_id`,
время сброса для 429; в mobile — текст API; пустых ответов/экранов нет.

Провал: пустой ответ/экран; одинаковые/непонятные тексты для разных кодов; нет
кода/`trace_id`; assistant-чат «ломается» (нельзя продолжить); в UI сырой ответ
провайдера/stack trace/секреты.

Статус: не пройден (не запускался).

## S34-14. Отключение модели на production (5–10 мин, возврат)

Связано: AC-D34-11; TZ FR-D34-39, §6; процедура — `infra/RUNBOOK.md`.

Реплика пользователя: реплика отсутствует — операционная проверка по согласованному
окну.

Предусловия: согласованное с владельцем окно 5–10 мин; production/VPS; доступ
DevOps (без печати ключей); способ отключения — обратимый (временный неверный
`LLM_BASE_URL` в VPS env с рестартом API/worker, либо перекрытие сетевого доступа —
выбрать безопасный; `LLM_API_KEY` не печатать и не менять); план возврата.

Шаги:
1. До окна: `/health/ready` 200; контрольный успешный job (или job в `awaiting_selection`).
2. В окно: применить обратимое отключение модели; перезапустить API/worker при
   необходимости; зафиксировать время UTC.
3. `POST /v1/jobs`: job доходит до `failed` с `AI_PROVIDER_ERROR` (HTTP-ошибка/сеть)
   или `AI_TIMEOUT` (зависание до таймаута) — `error_details` (`stage`, `attempt`,
   `provider`, `provider_code`, `provider_type`, `provider_status`/`timeout_ms`,
   `model`), `trace_id`; UI-карточка — понятный текст; не `processing`/`queued` вечно.
4. `POST /v1/assistant/chat`: 502 `AI_PROVIDER_ERROR` (или 504 `AI_TIMEOUT`) с
   сообщением/`trace_id`; не пустота; turn в истории (failed) — как сейчас.
5. Проверить наблюдаемость: `reels_ai_errors_total{error_code=...}` растёт,
   `reels_ai_requests_total{status="error"}` растёт; observer/алерты — поведение S3
   (не изменено) — зафиксировать, сработал ли `error_spike` (не обязателен).
6. Вернуть модель: восстановить env/доступ, рестарт при необходимости, `/health/ready`
   200; контрольный job успешен; очереди пусты; бюджет не превышен.
7. Убрать окно: убедиться, что изменения env возвращены (diff не остался), ключи не
   выведены; зафиксировать в отчёте длительность окна, след, трассы.

Ожидаемый след: во время окна пользователь видит внятный `AI_PROVIDER_ERROR`/
`AI_TIMEOUT` с `stage`/`trace_id` (job `failed`), assistant — 502 с сообщением;
метрики ошибок растут; после возврата — успех, `/health/ready` 200; окно ≤10 мин;
секреты не выведены.

Провал: пустой экран/ответ; вечное `processing`/`queued`; изменения не возвращены;
ключи/секреты в выводе; `/health/ready` не восстановлен; окно превышено без
согласования.

Статус: не пройден (не запускался).

## S34-15. Видео 5–7 мин + код

Связано: AC-D34-12; TZ FR-D34-41, §7.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: `day34-report.md`; production/VPS с реальной моделью; запись экрана.

Шаги:
1. Проверить длительность видео: 5–7 мин (300–420 с), формат mp4/webm.
2. Содержание: 0:00 цель/baseline; роутинг моделей (idea flash, script pro — факт в
   событиях/метриках/стоимости); кэш (hit cost 0, провайдер не вызван); промпт
   до/после; лимит 429 `RATE_LIMITED` + `Retry-After`; бюджет 429 `BUDGET_EXCEEDED`
   + время сброса; отключение модели + UI-ответ; нагрузка и метрики до/после.
3. Реальность: в кадре UI/API/метрики, не макет/слайд-подделка; показ секретов/ключа/
   `.env` отсутствует.
4. Код: ссылка на коммит/ветку; видео + код — оба доступны; отчёт приложен.
5. Чек-лист покрытия заданий (`backlog.md` §1): кэш, промпт, дешёвая модель, замер,
   лимит, бюджет, исчерпание, недоступная модель, зависание/повтор, очередь,
   внятный ответ, нагрузка, отключение, сравнение с Днём 33 — каждый пункт показан.

Ожидаемый след: видео 5–7 мин; код; покрытие всех пунктов; честные ограничения
(peak/off-peak, fake локально, VPS).

Провал: видео <5 или >7 мин; нет одного из пунктов; макет вместо реального;
секреты в кадре; кода/отчёта нет.

Статус: не пройден (не запускался).

## S34-16. Документы/README/runbook/.env.example без секретов

Связано: AC-D34-12; TZ §2.8, NFR-D34-02.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: ветка Day 34; доступ к файлам; gitleaks/сканер секретов (CI).

Шаги:
1. `infra/.env.example`: присутствуют только **имена/комментарии** новых переменных
   (`LLM_CHEAP_MODEL`, `AI_CHEAP_INPUT_PRICE_PER_1M_USD`, `AI_CHEAP_OUTPUT_PRICE_PER_1M_USD`,
   `AI_CACHE_ENABLED`, `AI_CACHE_TTL_SEC`, `AI_CACHE_MAX_ENTRIES`, `RATE_LIMIT_AI_PER_MIN`,
   `AI_CONCURRENCY`, `AI_QUEUE_WAIT_TIMEOUT_MS`); значений секретов нет; комментарии —
   что/зачем/дефолт.
2. `infra/RUNBOOK.md`: новые env (где менять, дефолты), процедура отключения модели
   (обратимая, окно, без печати секретов), перезапуск, проверка `/health/ready`,
   нагрузочный скрипт.
3. `README`/`docs`: команда нагрузочного прогона, как читать метрики кэша/ошибок,
   ограничения (in-process семафор/лимит, peak/off-peak цена).
4. `day34-report.md`: таблицы до/после, N, окно/цены, ограничения, без секретов/сырых
   ответов/ключей.
5. `docs/architecture.md` §25 и `requirements.md` §16 согласованы с ТЗ; ссылки
   корректны.
6. gitleaks/CI: секретов в ветке нет; `.env` не добавлен; `git diff` не содержит
   ключей; тест `migrations-additive` обновлён (`ai_response_cache`).

Ожидаемый след: `.env.example`/runbook/README/отчёт/architecture/requirements
обновлены без секретов; gitleaks чист; ссылки корректны.

Провал: секрет/значение ключа в файлах/комментариях; `.env` в репозитории; документация
противоречит ТЗ; миграция не покрыта тестом.

Статус: не пройден (не запускался).

## S34-17. Регрессия S1–S3/S3.5, миграции, контракт

Связано: AC-D34-12; NFR-D34-06; `scenarios-sprint-03.md` S3-09 (формат), S1–S3/S3.5
критерии не переписываются.

Реплика пользователя: реплика отсутствует — операционная проверка.

Предусловия: ветка Day 34; CI; тестовая БД; production/VPS для выборочной проверки.

Шаги:
1. Миграции на чистой БД: `0000…0014` применяются, `0014` идемпотентна (×2),
   существующие миграции не изменены (`git diff apps/api/drizzle` — только новый
   файл + `_journal`); S1–S3/S3.5 таблицы/колонки на месте (`migrations-additive`).
2. API unit/integration: все зелёные (число ≥ до Day 34; существующие тесты S1–S3/
   S3.5 не переписаны «под Day 34»); worker-redelivery; root/web/mobile typecheck/lint;
   Remotion unit; api-client; OpenAPI `contract-drift`.
3. S1-путь: создание job → idea → выбор → script → выбор → storyboard → рендер/
   preview/approve/export — без регрессий (выборочно один job на стенде/fake или
   production-окно).
4. S2-путь: assistant (единый чат, 12 tools, pending/confirm, RAG-цитаты), RAG-
   загрузка/индексация/поиск, style-profile (анкета/preview/активация), embeddings
   e5-base/768 — без регрессий; критические сценарии `scenarios-sprint-02.md`/
   `scenarios-media-rag.md` — выборочно.
5. S3-путь: мониторинг `/metrics`, `/v1/monitoring/*`, observer-отчёт/алерты,
   рендер/шаблоны/музыка/ревью/экспорт — без регрессий (мониторинг S3 не изменён;
   новые метрики не сломали `/metrics` scrape).
6. S3.5-путь: 4 типа шаблонов, design-code.v4, медиа/версии/черновики — без регрессий
   (выборочно).
7. Контракт: новые коды `RATE_LIMITED`/`AI_QUEUE_TIMEOUT`, события `ai.cache.hit`/
   `ai.queue_timeout`, метки `model` — аддитивны; существующие коды/конверт/статусы
   не изменены; `jobs` immutable-триггер не сломан.
8. `error_details`/`error_message` job не содержат секретов/сырых текстов; `ai_exchanges`
   не отдаётся API; кэш не отдаётся API.
9. Регистрация наблюдений: список «не проверено» (Chrome EPERM/визуал и т.п. — по
   истории) отдельно, без подмены.

Ожидаемый след: миграции/тесты зелёные; S1–S3/S3.5 пути без регрессий; аддитивность
контрактов; нет секретов в ошибках/событиях; история не переписана.

Провал: сломанный S1–S3/S3.5-сценарий; отредактированная старая миграция; переписанные
критерии/ТЗ/сценарии S1–S3; несовместимый контракт; регрессия `/metrics`.

Статус: не пройден (не запускался).

## 3. Матрица «задание Day 34 → сценарии → критерии»

| Пункт задания | Сценарии | AC |
|---|---|---|
| Закэшировать повторяющиеся запросы | S34-01, S34-02, S34-03 | AC-D34-02 |
| Убрать из промпта лишнее | S34-04 | AC-D34-03 |
| Перевести простые сценарии на модель подешевле | S34-05 | AC-D34-01 |
| Замерить расход до и после | S34-11 | AC-D34-03, AC-D34-10 |
| Лимит запросов на пользователя | S34-06 | AC-D34-04 |
| Дневной бюджет на сервис | S34-07 | AC-D34-05 |
| Понятное поведение при исчерпании | S34-06, S34-07, S34-13 | AC-D34-04, AC-D34-05, AC-D34-09 |
| Модель недоступна/ошибается | S34-08 | AC-D34-06 |
| Запрос завис — таймаут и повтор | S34-09 | AC-D34-07 |
| Очередь при одновременных запросах | S34-10, S34-12 | AC-D34-08, AC-D34-10 |
| Внятный ответ, а не пустота | S34-13 | AC-D34-09 |
| Серия параллельных запросов | S34-12 | AC-D34-10 |
| Отключить модель и посмотреть, что видит пользователь | S34-14 | AC-D34-11 |
| Сравнить метрики с Днём 33 | S34-11 | AC-D34-10 |
| Видео + код | S34-15, S34-16 | AC-D34-12 |
| Регрессия S1–S3/S3.5 | S34-17 | AC-D34-12 |

## 4. Статусы и гейт

Все сценарии — `не пройден (не запускался)`. Гейт «Сценарии: согласованы» закрыт
2026-12-21: владелец делегировал согласование диспетчеру/аналитику (пользователь
привлекается только при явных противоречиях), рекомендации ТЗ §10 приняты.
Далее — ревью старшего (документ), затем разработка/тестировщик/DevOps/демо.
S1–S3/S3.5 сценарии и критерии не переписываются.
