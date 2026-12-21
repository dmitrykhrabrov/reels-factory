# ТЗ Day 34 — «Надёжность и стоимость под нагрузкой» (Sprint 4)

согласовано: да (делегировано владельцем 2026-12-21 01:55)

Версия: 1.0 (2026-12-21; нормализовано из черновика; `согласовано: да (делегировано владельцем 2026-12-21 01:55)`)
Дата: 2026-12-21
Основание: задание владельца «День 34» (дословно, `backlog.md` §1), `tz-sprint-03.md`
(ответы/границы), `sprint-03.5.md` (оценка 10–14 ч, Q-B6), подтверждения владельца
2026-12-21:
- `LLM_MODEL` = `deepseek-v4-pro`, `LLM_CHEAP_MODEL` = `deepseek-flash`, один ключ
  `LLM_API_KEY` DeepSeek; OpenRouter и дополнительные провайдеры не добавляются;
- цены — официальная страница DeepSeek «Models & Pricing» (base/peak):
  pro — вход 0.66 / выход 1.98 USD за 1M (peak 1.32 / 3.96);
  flash — вход 0.15 / выход 0.60 USD за 1M (peak 0.30 / 1.20);
  off-peak (base) — половина peak; peak — 01:00–04:00 и 06:00–10:00 UTC пн–пт;
  в env задаётся **действующая на момент замера** цена; часы peak/off-peak в коде
  не автоматизируются, фиксируются в отчёте;
- нагрузочный прогон и краткое отключение модели на production (~5–10 мин, с
  возвратом) — разрешены;
- формат сдачи — видео 5–7 мин + код.
Требования — `requirements.md` §16; сценарии — `scenarios-day34.md`; план —
`sprints/sprint-04-day34.md`; архитектура — `docs/architecture.md` §25; отчёт —
`learn/final-project/day34-report.md` (создаёт тестировщик/разработчик).
S1–S3 и S3.5 критерии, ТЗ, сценарии, статусы не переписываются; история сохраняется.
Статус: гейт «Сценарии: согласованы» закрыт 2026-12-21 (делегирование владельца 01:55);
ревью старшего — OK 2026-12-21.

## 1. Цель и границы

Цель — привести сервис в рабочее состояние под нагрузкой: сократить стоимость
(кэш, промпт, модель подешевле, замер до/после), ограничить расход (лимит на
пользователя, дневной бюджет, понятное поведение при исчерпании), пережить отказы
(недоступная/ошибающаяся модель, зависание/таймаут и повтор, очередь при
одновременных запросах, внятный ответ пользователю), проверить под нагрузкой и
сравнить с Днём 33.

Слои, проверяемые интеграционно: web ↔ API (ошибки/тексты/лимиты), API ↔ AI-провайдер
DeepSeek (роутинг моделей, ошибки/таймауты), API ↔ очередь/хранилище (pg-boss/PostgreSQL,
`ai_response_cache`, события `job_events`), API/worker ↔ VPS-деплой (метрики Prometheus,
отключение модели, нагрузка). Mobile ↔ API: контракт не меняется (ошибки показываются
через `toUiError`/текст API; отдельные mobile-экраны в Day 34 не входят).

| Входит (FR-D34) | Не входит |
|---|---|
| 1. Роутинг основной/дешёвой модели под одним ключом DeepSeek; цены по моделям; фактическая модель в job/событиях/метриках | Новые провайдеры, OpenRouter, смена ключа/аккаунта |
| 2. Кэш ответов повторяющихся AI-запросов в PostgreSQL (без Redis), TTL/лимит записей, hit/miss события и метрики | Кэш эмбеддингов, поиска медиа, HTTP-ответов |
| 3. Аудит и сокращение промпта (idea/script/repair) с замером токенов и сохранением валидаций/CTA-бана/лимитов | Изменение схем валидации/CTA-политики/design-code |
| 4. Лимит AI-запросов на пользователя (`RATE_LIMITED`) и дневной бюджет (`BUDGET_EXCEEDED`) с понятным UI | Платные подписки, биллинг, quota-тарифы |
| 5. Отказы: недоступная/ошибающаяся модель (`AI_PROVIDER_ERROR`), таймаут/повтор, очередь/ожидание (`AI_QUEUE_TIMEOUT`), семафор одновременных вызовов API (`AI_CONCURRENCY`), внятный ответ | Изменение S1/S2 семантики ошибок и конверта |
| 6. Замер до/после (День 33), нагрузочный прогон, краткое отключение модели, отчёт, видео 5–7 мин | Мобильное приложение, Remotion/шаблоны, RAG-поиск медиа |

Границы ролей: аналитик — ТЗ/сценарии/план/требования/архитектура/`.env.example`;
старший — ревью документа; разработчик — код/миграция/тесты; тестировщик — прогон
сценариев, замер, `day34-report.md`; DevOps — env VPS, deploy, нагрузка/отключение
модели на production в согласованном окне; демо — видео 5–7 мин + код. Observer/
Prometheus S3 не меняются (используются их метрики). Критерии S1–S3/S3.5 не
переписываются.

## 2. Функциональные требования (FR-D34)

### 2.1 Роутинг моделей и цены (FR-D34-01…07)

- **FR-D34-01.** Env: `LLM_MODEL` (основная; в новом env VPS и `.env.example` —
  `deepseek-v4-pro`), `LLM_CHEAP_MODEL` (дешёвая; `deepseek-flash`). Обе — через
  существующие `LLM_BASE_URL`/`LLM_API_KEY` (один ключ DeepSeek), провайдер `deepseek`.
  Новых провайдеров/ключей нет.
- **FR-D34-02.** `LLM_CHEAP_MODEL` пустой/не задан → **все** вызовы идут на `LLM_MODEL`
  (поведение как сейчас). `LLM_PROVIDER=fake` → модель `fake-llm` в записях (как сейчас).
- **FR-D34-03 (роутинг по умолчанию, подтвердить на гейте):**
  | Сценарий вызова | Модель |
  |---|---|
  | job, стадия `idea` (LLM JSON, `idea.v1`) | `LLM_CHEAP_MODEL` |
  | job, стадия `script` (2 варианта, ревизия, адресный repair) | `LLM_MODEL` |
  | job, storyboard с tool-поиском (ADR-025; `LlmClient.chat` с tools) | `LLM_MODEL` |
  | assistant: все вызовы `LlmClient.chat` (tools — у каждого вызова assistant) | `LLM_MODEL` |
  | style-profile `preview` (`LlmClient.chat`, JSON) | `LLM_CHEAP_MODEL` |
  | прочие/будущие вызовы `complete` без явного маршрута | `LLM_MODEL` |
  Основание: в документации DeepSeek flash не указана моделью для tool/function
  calling (поддержка функций у flash не проверена); assistant всегда вызывает модель
  с tools. Простая экономия — стадия `idea` и style-profile `preview` (стадии с явным
  JSON-режимом).
  Альтернатива на гейте: `cheap` для assistant-вызовов без tools (сейчас таких нет).
- **FR-D34-04.** Фактическая модель фиксируется **на каждый вызов**: событие
  `ai.response` (кроме поля `model` — `payload.model`), `assistant.llm.call`
  (`model`), `style_profile.llm.call` (`model`), `storyboard` события
  (`payload.model`), промпт-хранилище `ai_exchanges.model`; `jobs.model` остаётся
  снимком основной модели на момент создания (immutable-триггер не трогается) и
  **не переписывается**. Стоимость каждого вызова считается по цене **фактической**
  модели (FR-D34-05).
- **FR-D34-05.** Цены: `AI_INPUT_PRICE_PER_1M_USD` / `AI_OUTPUT_PRICE_PER_1M_USD`
  (основная; текущие дефолты кода 0.27/1.10 — история `deepseek-chat`), новые
  `AI_CHEAP_INPUT_PRICE_PER_1M_USD` / `AI_CHEAP_OUTPUT_PRICE_PER_1M_USD` (дешёвая;
  дефолт в коде — цена flash base 0.15/0.60). В VPS env и `.env.example` — цена,
  действующая в окно замера (base или peak); в `day34-report.md` фиксируются окно UTC,
  цена pro/flash (base/peak) и формула. Автоматический учёт peak/off-peak в коде не
  вводится. Пример: pro 0.66/1.98 (peak 1.32/3.96), flash 0.15/0.60 (peak 0.30/1.20).
- **FR-D34-06.** `prometheus.service.ts`: в закрытый список `MODELS` добавляются
  `deepseek-v4-pro`, `deepseek-flash` (кардинальность не растёт: фиксированные
  значения); неизвестная модель → `other`. Существующие тесты `s3-prometheus`
  (метка `deepseek-chat`) остаются валидны или явно обновляются без изменения смысла.
- **FR-D34-07.** Метода выбора модели — на уровне AI-обёртки (обёртка вокруг
  `LLM_CLIENT`): `complete(request)` использует `request.route ?? 'primary'`
  (`'cheap'` для `idea`), `chat(request)` — `'cheap'` только если явно передан
  `route: 'cheap'` (style-profile `preview`) и tools не переданы; маршрут в
  `ai.port`/запрос проходит явно, глобальных «переключателей» нет.

### 2.2 Кэш ответов (FR-D34-08…15)

- **FR-D34-08.** Ключ кэша: `sha256` (hex) от канонического JSON `{v: 1, provider,
  model (фактическая), temperature, max_tokens, schema_name (или null), json_response
  (bool), has_tools (bool), messages (полный список role/content/tool_calls… той же
  формы, что отправляется провайдеру)}`. Не входят: время, trace/job/user id,
  provider-алиасы имён tools (алиасы детерминированы от имён — ключ строится до
  алиасов), retry/attempt (попытка с тем же промптом даёт тот же ключ), заголовки.
- **FR-D34-09.** Область кэша: все вызовы `LlmClient` (`complete` и `chat`), т.е.
  idea/script/repair/revision, storyboard tool-loop (каждый round-вызов),
  assistant (каждый вызов шага), style-profile `preview`.
  **Решение (рекомендация, подтвердить на гейте):** кэшируется только вызов
  `LlmClient` (полный набор сообщений как ключ) — на ответах с tool-calls тоже;
  backend-валидация, tool-шаги, pending/confirm не кэшируются.
- **FR-D34-10.** Хранилище — PostgreSQL, таблица `ai_response_cache` из рабочей
  миграции `0014` (спецификация — §2.10). Redis/внешний кэш не вводится. TTL:
  `AI_CACHE_TTL_SEC` (по умолчанию 86400). Лимит записей `AI_CACHE_MAX_ENTRIES`
  (по умолчанию 10 000): при переполнении удаляются самые старые по
  `last_used_at` (и/или `created_at`) в рамках транзакции записи.
- **FR-D34-11.** Запись кэша — только после **валидного** ответа (см. FR-D34-12) и
  только для ответов с `usage`; ошибка провайдера/таймаут/невалидный JSON/нарушение
  инвариантов **не** кэшируются; пустой ответ/ответ без `content` не кэшируется.
- **FR-D34-12.** «Валидный» определяется вызывающим слоем: job-стадии — результат
  существующего валидатора стадии (idea/script/repair/ревизия) и `layoutText`/issues;
  storyboard — `validateStoryboardV3` (после последнего round, `toolCalls=0`);
  assistant — `validateAssistantReply` (`assistant.reply.v1`, финальный ответ);
  style-profile — `validateLlmStyleOutput`. До валидации ответа нет — записи нет.
  Прямая запись в `ai_response_cache` из сервиса не допускается; только через API
  обёртки кэша после успешной валидации (или в той же транзакции сохранения).
- **FR-D34-13.** Hit: провайдер не вызывается; в записи (job/assistant/style/storyboard)
  пишется событие `ai.cache.hit` с `cost_usd=0`, `payload.cached=true`,
  `payload.original_latency_ms`, ссылкой на ключ/событие-источник (без текстов);
  для job — `ai.cache.hit` в `job_events` с `job_id`, `trace_id`, `stage`, `model`,
  `payload.cached=true, cache_key (sha256), original_model`; `ai.response` при hit не
  пишется (или пишется с `status='cache_hit'`, `cost_usd=0` — одно из двух, единообразно;
  рекомендация: **только `ai.cache.hit`**, чтобы не дублировать «ответ модели»);
  `jobs.cost_usd`/`tokens` при hit **не** увеличиваются на стоимость (может
  увеличиваться только на 0).
- **FR-D34-14.** Инвалидация — автоматически через ключ: смена модели/промпта
  (messages)/temperature/max_tokens/схемы/tools-набора меняет ключ. Ручного API
  очистки нет (очистка по TTL/лимиту; при необходимости — DevOps-решение, не Day 34).
- **FR-D34-15.** В fake-режиме (`LLM_PROVIDER=fake`) кэш по умолчанию **выключен**
  (`AI_CACHE_ENABLED=false` по умолчанию при fake; env `AI_CACHE_ENABLED` — true/false,
  по умолчанию true вне fake, false в fake). Тесты детерминированы; для проверки
  кэша — тесты с явным `AI_CACHE_ENABLED=true` + fake.
- **FR-D34-16.** Что хранится в кэше (рекомендация, подтвердить на гейте): ответ
  кэшируется как `jsonb` (`content`, `tool_calls`, `usage`, `finish_reason`) — ответ
  модели по определению содержит генерируемый текст (как
  `ai_exchanges.raw_response`); секреты/ключи в кэш не попадают; логи/метрики/отчёты
  без сырых ответов; API/мониторинг кэш не отдаёт. Шифрование/hashing кэша — не входит.
- **FR-D34-17.** Событие `ai.cache.miss` не пишется (запись не создаётся);
  метрики: `reels_ai_cache_requests_total{result="hit"|"miss", kind, stage}`; при
  необходимости hit-rate вычисляется в Prometheus. `job_events` не пополняется
  лишними строками misses.

### 2.3 Промпт без лишнего (FR-D34-18…21)

- **FR-D34-18.** Аудит `apps/api/src/ai/prompt-composer.ts` (+ системные/инварианты/
  профиль/design-code/шаблон/безопасность): убрать дублирование правил (единое
  CTA-правило уже есть `ctaBanRuleText`; проверять повторы в `outputText`,
  `requestText`, `templateContractText`, `slotBudgetText` и дизайн-коде/профиле,
  не влияющие на результат), «шум»; **сохранить** все ограничения: CTA-бан
  (`FORBIDDEN_CTA_WORD_FORMS`), `maxChars`/пиксельные пределы/`layoutText`,
  JSON-схемы/имена схем, русский язык, safety/инварианты, слои и порядок
  `PROMPT_LAYER_ORDER` (инвариант в коде).
- **FR-D34-19.** Prompt-версии: сокращение — это новая версия промпта
  (`prompt_versions.version+1`), старые версии/снимки job сохраняются; изменения в
  текстах промптов системы/инвариантов, в design-code — **не входят** (только
  composer и пользовательские формулировки — по согласованию старшего). Тексты
  валидаторов не смягчаются.
- **FR-D34-20.** Замер: одинаковый набор входов (сценарии из `scenarios-day34.md`
  S34-04 + фикстуры) → прототипы промптов до/после; в `day34-report.md` таблица
  токенов промпта (prompt_tokens по `ai_exchanges`/событиям) до/после, число
  символов/строк, изменения; провал — снижение доли валидных ответов (валидация
  idea/script, `TEXT_OVERFLOW`, CTA) на тех же входах.
- **FR-D34-21.** `ai.request` payload содержит `prompt_sha256` (уже), сравнение
  до/после — по `prompt_sha256`; прототип «до» фиксируется до правки (baseline
  коммит/ветка или зафиксированный sha).

### 2.4 Лимиты и бюджет (FR-D34-22…27)

- **FR-D34-22.** `RATE_LIMIT_AI_PER_MIN` (по умолчанию 20; 0 — выключено):
  per-user, скользящее окно 60 с (или фиксированное окно — единообразно с
  существующим `MONITORING_AGENT_RATE_LIMIT_PER_MIN`; рекомендация — скользящее
  окно по массиву timestamp, как в `monitoring-auth.service`). Действует на
  **принятые** запросы к AI-эндпоинтам: `POST /v1/jobs`, `POST /v1/assistant/chat`,
  `POST /v1/style-profile/preview`, `POST /v1/knowledge/reindex`,
  `POST /v1/knowledge/documents/:id/reindex` (а также `jobs.revise`/`select-script`,
  если они вызывают LLM — решение: да, все end-points, создающие AI-вызов; в том
  числе confirm pending actions, вызывающий AI — только если LLM вызывается
  синхронно).
  **Идемпотентный replay (тот же `Idempotency-Key`) не считается и не отклоняется**:
  replay-проверка выполняется до rate-limit (или rate-limit не применяется, если
  запрос будет replay). Рекомендация: проверка rate-limit — после проверки
  идемпотентности, до создания job/turn.
- **FR-D34-23.** Превышение: HTTP 429, конверт `{error: {code: "RATE_LIMITED",
  message, trace_id, details: {scope: "rate_limit", retry_after_sec, limit,
  window_sec}}}`; заголовок `Retry-After` (секунды до освобождения окна, ≥1);
  `message` — понятный по-русски, например «Слишком много запросов. Повторите через
  N с.»; отдельно от `BUDGET_EXCEEDED`. Код `RATE_LIMITED` добавляется в
  `HTTP_ERROR_CODES` (аддитивно) и в OpenAPI/api-client; статус 429.
  Rate-limit применяется по user id (не по IP); счётчики in-process (один процесс
  API; без Redis/БД — приемлемо для одного инстанса; при нескольких инстансах —
  ограничение и явно указывается в README/риски).
- **FR-D34-24.** Дневной бюджет `AI_DAILY_BUDGET_USD` (UTC) остаётся:
  1) проверка **до создания job** в `POST /v1/jobs` (после валидации/идемпотентности,
  до вставки): при исчерпании — 429 `BUDGET_EXCEEDED` с сообщением «Возобновится
  после 00:00 UTC (через HH:MM)», `details: {scope:"daily", resets_at: ISO UTC,
  retry_after_sec}` + `Retry-After` (секунды до 00:00 UTC); job/событие
  `job.created` не создаются; 2) проверка до каждого LLM-вызова (как сейчас:
  worker-стадии, assistant, style-profile, storyboard) — сохраняется.
  Пробелы: проверка в `revise`/`select-script`/confirm pending (если создают LLM) —
  та же проверка до создания/выполнения; `RAG_CHAT_BUDGET_EXCEEDED` — как есть,
  в Day 34 не меняется (отдельный код RAG-чата истории; в `/v1/assistant/chat`
  используется `BUDGET_EXCEEDED`).

### 2.5 Понятное поведение при исчерпании (FR-D34-25…27)

- **FR-D34-25.** UI (`apps/web/src/lib/errors.ts` `CODE_HINTS` + `JobScreen`/
  `Assistant`/`Style`/`Rag`): коды `RATE_LIMITED`, `BUDGET_EXCEEDED`,
  `AI_QUEUE_TIMEOUT`, `AI_PROVIDER_ERROR`, `AI_TIMEOUT` — свои тексты-подсказки;
  для 429 показывается время сброса (`retry_after_sec` → «через N с» / «после 00:00
  UTC, через HH:MM»); `AI_QUEUE_TIMEOUT` — «AI-очередь перегружена, задача не
  дождалась обработки; повторите позже»; `AI_PROVIDER_ERROR`/`AI_TIMEOUT` —
  «AI-провайдер недоступен/таймаут, повторите позже»; job-карточка ошибки
  (`error.code/message/details` + `trace_id`) остаётся (fix-01).
  `errorHint` для `429` без кода — «Превышен лимит или бюджет. Повторите позже.» (есть).
- **FR-D34-26.** Для 429/503 (429 конкретно) `Retry-After` добавляется в
  `AllExceptionsFilter` (сейчас заголовок не устанавливается): если в `AppError.details`
  есть `retry_after_sec` — `reply.header('retry-after', String(...))`; заголовок
  также для `AI_QUEUE_TIMEOUT` не нужен (это terminal-статус job). `trace_id`
  остаётся.
- **FR-D34-27.** Мобильное приложение: контракт ошибки тот же
  (`message`, `code`, `trace_id`, `details`), `CODE_HINTS` не применяется на mobile —
  показывается `message` API (понятный); отдельной работы с mobile-экранами нет.
  `404`/`403` и прочие коды не меняются.

### 2.6 Отказы (FR-D34-28…36)

- **FR-D34-28.** Недоступная/ошибающаяся модель: HTTP 5xx/сетевые ошибки/невалидный
  или пустой ответ провайдера → существующие ретраи (`AI_MAX_ATTEMPTS`, backoff
  `AI_RETRY_BASE_MS` экспоненциально, max 60 с) → terminal `AI_PROVIDER_ERROR` с
  безопасными деталями (`provider`, `provider_code`, `provider_type`,
  `provider_status`, `stage`, `attempt`, `model`); без сырых body/headers/ключа.
  Для job — `failed`, `error_details` с этими полями; UI-карточка; не пустота.
  Для assistant — 502 `AI_PROVIDER_ERROR` с сообщением; style-profile — 502;
  storyboard — `AI_PROVIDER_ERROR` (существующий код) с деталями.
- **FR-D34-29.** Зависание: `AI_STAGE_TIMEOUT_MS` (30 с) остаётся для job-стадий;
  assistant — `ASSISTANT_LLM_TIMEOUT_MS`/`ASSISTANT_TOTAL_TIMEOUT_MS`; storyboard —
  `STORYBOARD_TIMEOUT_MS`; таймаут → `AI_TIMEOUT`/`ASSISTANT_TIMEOUT`(assistant)/
  `STORYBOARD_TIMEOUT` (storyboard) с повтором до `AI_MAX_ATTEMPTS`.
- **FR-D34-30.** Ожидание в очереди: если обработка job-стадии не началась в течение
  `AI_QUEUE_WAIT_TIMEOUT_MS` (по умолчанию 120 000; 0 — выключено), job переводится
  в `failed` с `error_code='AI_QUEUE_TIMEOUT'`, `error_message` — понятный
  («AI-очередь перегружена: задача не дождалась обработки»), `error_details: {stage,
  queue_wait_ms, timeout_ms}`; события `job.status_changed`/`job.failed` +
  **`ai.queue_timeout`** (новое событие, `JOB_EVENT_NAMES` аддитивно) с `trace_id`,
  `queue_wait_ms`; метрика `reels_ai_queue_timeouts_total`. Отсчёт — от `jobs.queued_at`
  (время постановки) до `job.started` (claim); при ре-queue (recovery после рестарта)
  `queued_at` обновляется (сейчас `recoverProcessing` ставит `queued_at = now()` —
  отсчёт с момента возврата в очередь допустим). Sweeper в worker (по
  `WORKER_SWEEP_INTERVAL_MS`, ≤ 5 с задержки) переводит `queued`-job с истёкшим
  ожиданием в `failed` (idempotent, `FOR UPDATE SKIP LOCKED`-подобно, без гонки с
  claim: если job уже `processing`/`failed` — no-op). **Не** применяется к job,
  ожидающим человека (`awaiting_selection`/`awaiting_script`). Один terminal-код,
  без бесконечного `queued`.
  Рекомендация: `AI_QUEUE_WAIT_TIMEOUT_MS` > max(времени обработки стадии) и
  применяется только к `queued` (не к `processing`): зависание `processing` уже
  покрыто `AI_STAGE_TIMEOUT_MS` + lease/sweep.
- **FR-D34-31.** Очередь при одновременных запросах (pipeline): `WORKER_CONCURRENCY`
  (pg-boss `batchSize`, сейчас default 1) — остаётся; `reels_queue_depth`/
  `reels_queue_oldest_age_seconds` (S3) остаются; в событиях — `queue_wait_ms` (уже
  есть в `job.started`/`stage.started`). Приёмочный предел в нагрузочном прогоне
  (§6): очередь не растёт сверх N, job доходят до terminal (не вечный `queued`).
  Новых env/изменений pg-boss-настроек без явной необходимости (min-максимум:
  `WORKER_CONCURRENCY` ≤ 4 на 4 vCPU — решение старшего/разработчика, дефолт не
  меняется).
- **FR-D34-32.** Семафор API: `AI_CONCURRENCY` (по умолчанию 2, допустимо 1–16;
  0 — выключено? Рекомендация: 0 = без ограничения, явно документировать; лучше
  min 1). Ограничивает одновременно выполняющиеся **LLM-вызовы в процессе API**
  (assistant `chat`, style-profile `preview`; новые вызовы API) через in-process
  семафор; ожидание в очереди семафора ограничено дедлайном запроса
  (`ASSISTANT_TOTAL_TIMEOUT_MS`/`ASSISTANT_LLM_TIMEOUT_MS`): если не дождался —
  `AI_TIMEOUT` (assistant — `ASSISTANT_TIMEOUT` при общем дедлайне) с сообщением
  «AI-очередь занята», а не бесконечное ожидание; событие **`ai.semaphore.wait`**
  (опционально, не ошибка) или `ai.queue_wait` с `wait_ms` — метрика
  `reels_ai_semaphore_in_flight` (gauge) и `reels_ai_semaphore_wait_seconds`
  (histogram) — рекомендация; не блокировать HTTP-поток дольше дедлайна.
  Бюджетная/ошибки assistant сохраняются (код `AI_TIMEOUT`/`ASSISTANT_TIMEOUT` —
  на гейте: **рекомендация** — при занятости семафора до дедлайна возвращать
  существующий `ASSISTANT_TIMEOUT` (504) с `details.reason='ai_queue_busy'`;
  новый код не вводится, чтобы не расширять контракт assistant).
  Worker-процесс `AI_CONCURRENCY` не ограничивает (там свой `WORKER_CONCURRENCY`).
- **FR-D34-33.** Внятный ответ вместо пустоты: любая ошибка AI даёт структурированный
  ответ с `code`, `message`, `trace_id` (конверт `AllExceptionsFilter`), `details`
  с `stage` (где применимо) и безопасными полями; job-карточка — `error.code`,
  `error.message`, `error.details`, `trace_id` (в `GET /v1/jobs/{id}`: `job.trace_id`);
  пустого экрана/пустого тела нет. Assistant: `POST /v1/assistant/chat` при
  `AI_PROVIDER_ERROR` → 502, `AI_TIMEOUT`/`ASSISTANT_TIMEOUT` → 504, `BUDGET_EXCEEDED`
  → 429, `RATE_LIMITED` → 429; при ошибке turn остаётся в истории как failed
  (существующее поведение) — не менять.
- **FR-D34-34.** `job.pipeline`: `StageFailure.code` для `AI_QUEUE_TIMEOUT` попадает
  в `jobs.error_code` и `JOB_ERROR_CODES` (аддитивно; `GENERATED`-типы api-client
  обновляются); `error_details` без секретов; `job.failed` payload без сырых текстов.
- **FR-D34-35.** `retry.scheduled`/`retry_count` — сохраняются; retry после
  `AI_TIMEOUT`/`AI_PROVIDER_ERROR` — как сейчас; retry **не** после
  `AI_QUEUE_TIMEOUT` (терминальный) — задача после таймаута ожидания не
  переставляется (пользователь создаёт новую; `Idempotency-Key` не переиспользуется).
- **FR-D34-36.** Метрики (Prometheus S3, без high-cardinality):
  `reels_ai_cache_requests_total{result,kind,stage}`; `reels_ai_queue_timeouts_total`
  (или `reels_ai_errors_total{error_code="AI_QUEUE_TIMEOUT"}` — достаточно
  существующей); `reels_ai_requests_total`/`cost`/`tokens`/`errors` — с меткой
  `model` (FR-D34-06); `reels_rate_limit_rejected_total{endpoint}` (рекомендация);
  `reels_ai_semaphore_in_flight` (gauge; рекомендация). Списки `ERROR_CODES`/
  `REASONS` пополняются `AI_QUEUE_TIMEOUT`/`RATE_LIMITED` (закрытые списки,
  кардинальность фиксирована).

### 2.7 Замер, нагрузка, демо (FR-D34-37…41)

- **FR-D34-37.** Baseline: метрики S3 (`reels_ai_cost_usd_total`,
  `reels_ai_requests_total`, `reels_ai_request_duration_seconds`,
  `reels_ai_retries_total`, `reels_ai_errors_total`, `reels_queue_depth`,
  `/v1/monitoring/*`) на production; если история за День 33 недостаточна/не
  совместима — локальный baseline на текущем коде (fake или реальный DeepSeek на
  согласованном наборе запросов) до изменений — фиксируется в отчёте.
- **FR-D34-38.** Нагрузочный прогон N=20–50 параллельных запросов через API
  (`POST /v1/jobs` — по 1 на запрос с уникальными `Idempotency-Key`, или
  `POST /v1/assistant/chat`) — сценарий N=30 (рекомендация: 30 job + 20 assistant или
  50 в два захода), с реальной моделью на production/VPS (в согласованном окне) или
  на стенде; фиксируются: созданные job, статусы, `queue_wait_ms`, latency p50/p95,
  стоимость/токены (по событиям), доля кэш-хитов, ошибки/коды, retry, пиковые
  `reels_queue_depth`, `reels_ai_semaphore_in_flight`, отказы rate-limit (при
  включённом лимите). Скрипт — `infra/scripts/day34-loadtest.*` (создаёт
  разработчик/тестировщик; секреты — из env, без логирования токенов). В отчёте —
  команда, N, окно UTC, цены, пользователь owner/author (кто именно).
- **FR-D34-39.** Отключение модели: на production в согласованном окне (~5–10 мин,
  обратимо, с возвратом) сделать провайдера/модель недоступными без изменения кода
  (варианты: временно неверный `LLM_BASE_URL` в VPS env с рестартом API/worker, либо
  перекрытие сетевого доступа — выбрать безопасный обратимый способ; **не** печатать
  и не подменять `LLM_API_KEY`; после — вернуть и проверить `/health/ready` и
  успешный job). Снять, что видит пользователь: job `failed` с
  `AI_PROVIDER_ERROR`/`AI_TIMEOUT`, `trace_id`, `stage`, `attempt`; assistant — 502
  с сообщением; UI — внятный текст. Уведомления observer — наблюдаются, не меняются.
  Локально — fake-режимы (`provider_error`/`timeout`/`slow`).
- **FR-D34-40.** Сравнение «до/после» в `learn/final-project/day34-report.md`:
  одинаковый набор запросов, стоимость (токены × цены pro/flash; окно UTC), доля
  кэш-хитов, p50/p95 латентность, error/retry rate, поведение при отказе, размер
  промпта (токены), лимиты/бюджет (доля отказов 429). Ограничения: разная цена
  peak/off-peak — фиксировать; если реального Дня 33-прогона нет — честно указать
  baseline-метод.
- **FR-D34-41.** Видео-демо 5–7 мин + код: сценарий — §7; видео показывает кэш
  (повтор → hit без вызова, стоимость 0), лимит 429 `RATE_LIMITED`, бюджет 429
  `BUDGET_EXCEEDED`, модель подешевле (idea на flash, script на pro — сравнение
  стоимости), отключение модели и внятный ответ, нагрузку и метрики до/после.
  В кадре — реальный UI/API/метрики, не макет; видео + ссылка на репозиторий/коммит.

### 2.8 Env-контракт (FR-D34-42; только имена; значения — VPS/CI)

| Переменная | Назначение | Ограничение/дефолт |
|---|---|---|
| `LLM_MODEL` | основная модель (pro) | `deepseek-v4-pro` задаётся в VPS env и `.env.example` (имя); дефолт кода **не** меняется (`deepseek-chat`, история) — prod задаётся env |
| `LLM_CHEAP_MODEL` | дешёвая модель (flash) | `deepseek-flash`; пусто → всё на `LLM_MODEL` |
| `AI_INPUT_PRICE_PER_1M_USD`, `AI_OUTPUT_PRICE_PER_1M_USD` | цена основной | по умолчанию 0.27/1.10 (код, история); в VPS — 0.66/1.98 (base) или 1.32/3.96 (peak) |
| `AI_CHEAP_INPUT_PRICE_PER_1M_USD`, `AI_CHEAP_OUTPUT_PRICE_PER_1M_USD` | цена дешёвой | дефолт кода 0.15/0.60; в VPS — 0.15/0.60 (base) или 0.30/1.20 (peak) |
| `AI_CACHE_ENABLED` | вкл/выкл кэш | `true`/`false`; дефолт: `true` вне fake, `false` при `LLM_PROVIDER=fake` |
| `AI_CACHE_TTL_SEC` | TTL записи | 86 400; `0` — без истечения (удаление только вытеснением) |
| `AI_CACHE_MAX_ENTRIES` | лимит записей | 10 000 (вытеснение старейших `last_used_at`) |
| `RATE_LIMIT_AI_PER_MIN` | лимит на пользователя | 20; 0 — выключено |
| `AI_CONCURRENCY` | семафор LLM-вызовов в API | 2; диапазон 0–16; `0` — выключено (рекомендация, подтвердить на гейте) |
| `AI_QUEUE_WAIT_TIMEOUT_MS` | таймаут ожидания job в очереди | 120 000; 0 — выключено |
| `AI_MAX_ATTEMPTS`, `AI_RETRY_BASE_MS`, `AI_STAGE_TIMEOUT_MS` | ретраи/таймаут (есть) | без изменений (3/500/30 000) |
| `AI_DAILY_BUDGET_USD`, `AI_JOB_BUDGET_USD` | бюджеты (есть) | без изменения смысла |
| `WORKER_CONCURRENCY`, `WORKER_*`, `ASSISTANT_*`, `STORYBOARD_*` | есть | без изменений |

Правила: значения секретов — только VPS/CI; `.env.example` — только имена/комментарии;
`LLM_PROVIDER=fake`/`EMBEDDING_PROVIDER=fake` в production запрещены (как сейчас);
`LLM_CHEAP_MODEL` не задаёт новый провайдер/ключ; отсутствие `LLM_CHEAP_MODEL` —
валидная конфигурация (FR-D34-02); `LLM_MODEL` в прод-схеме имеет дефолт кода
(`deepseek-chat`), поэтому в VPS env он должен быть задан явно (`deepseek-v4-pro`) —
иначе модель останется прежней.
Обновление: `infra/.env.example` (только имена/комментарии), `infra/RUNBOOK.md`
(что изменить при выкатке), `docs/architecture.md` §25.

### 2.9 Коды ошибок и контракты (FR-D34-43)

| Код | Где | HTTP/статус | Смысл | Поля |
|---|---|---|---|---|
| `RATE_LIMITED` | API 429 (новый, аддитивно в `HTTP_ERROR_CODES`) | 429 | лимит AI-запросов пользователя | `details.scope="rate_limit"`, `retry_after_sec`, `limit`, `window_sec`; заголовок `Retry-After` |
| `BUDGET_EXCEEDED` | API 429 (существующий) | 429 | дневной/джоб/turn бюджет | `details.scope=daily|job|turn`, `resets_at` (UTC), `retry_after_sec` — добавить к существующему |
| `AI_QUEUE_TIMEOUT` | job terminal (`JOB_ERROR_CODES`, новый — аддитивно) | job `failed` | job не дождался обработки в очереди | `details.stage`, `queue_wait_ms`, `timeout_ms`; событие `ai.queue_timeout` |
| `AI_PROVIDER_ERROR` | job/assistant/style/storyboard (существующий) | job `failed`; API 502 | провайдер недоступен/5xx/невалидный ответ | `stage`, `attempt`, `provider`, `provider_code`, `provider_type`, `provider_status`, `model` |
| `AI_TIMEOUT` | job/assistant (существующий) | job `failed`; API 504 | таймаут LLM/стадии | `stage`, `attempt`, `timeout_ms`, `type` (как сейчас) |
| `ASSISTANT_TIMEOUT` / `STORYBOARD_TIMEOUT` | существующие | 504 / job failed | дедлайн помощника/этапа storyboard | без изменений; `reason="ai_queue_busy"` — рекомендация для занятости семафора |

Коды аддитивны; существующие коды/конверт/статусы S1–S3 не меняются.
`RATE_LIMITED` не путается с `MONITORING_RATE_LIMITED` (отдельный токен/скоп).
`OpenAPI` + `api-client` (generated) обновляются для новых кодов/описаний 429
(`Retry-After` header), `contract-drift` зелёный. `JOB_EVENT_NAMES`: +`ai.cache.hit`,
+`ai.queue_timeout` (аддитивно). `ai_exchanges` — без изменений (модель/промпт/
сырой ответ уже есть); `ai.cache.hit` пишется **без** сырого ответа.

### 2.10 Миграция `ai_response_cache` (спецификация; DDL — разработчик)

Следующая свободная миграция — `0014` (`apps/api/drizzle/0014_*.sql`), аддитивная,
применённые миграции не редактируются. Нормативная схема (имена полей — по Drizzle-
схеме; типы — PostgreSQL):

| Поле | Тип | Ограничения |
|---|---|---|
| `cache_key` | `text` | PK (`sha256` hex, 64 символа) |
| `provider` | `text` | NOT NULL (`deepseek`/`fake`) |
| `model` | `text` | NOT NULL (фактическая) |
| `kind` | `text` | NOT NULL (`llm`) — задел на расширение |
| `stage` | `text` | NULL (`idea`/`script`/`storyboard`/`assistant`/`style_profile`/…) |
| `response` | `jsonb` | NOT NULL: `{content, tool_calls, usage{prompt_tokens, completion_tokens}, finish_reason}` |
| `created_at` | `timestamptz` | NOT NULL DEFAULT now() |
| `last_used_at` | `timestamptz` | NOT NULL DEFAULT now() (hit обновляет; `created_at` остаётся) |
| `expires_at` | `timestamptz` | NULL (NULL = не истекает; при TTL > 0 = now() + TTL; индекс) |
| `hit_count` | `integer` | NOT NULL DEFAULT 0 (hit: +1) |

Индексы: PK `cache_key`; `INDEX (expires_at)` (purge), `INDEX (last_used_at)`
(вытеснение), при необходимости `INDEX (model, stage)` — не обязателен.
Идемпотентность вставки: `INSERT … ON CONFLICT (cache_key) DO NOTHING` (race двух
одинаковых запросов — один пишет, второй получает hit/OK); hit-обновление:
`UPDATE … SET last_used_at=now(), hit_count=hit_count+1`.
Миграция: только `CREATE TABLE IF NOT EXISTS` + индексы; данные не переписываются;
down-миграция не обязательна; `migrations-additive.test.ts` дополняется проверкой
существования `ai_response_cache` (и что S1–S3 таблицы на месте).
Кэш не имеет FK (не привязан к job/user); retention — TTL/лимит + `DELETE
WHERE expires_at < now()` (purge в worker sweep или при записи; рекомендация —
в worker sweep, `WORKER_SWEEP_INTERVAL_MS`, и/или в фоновом интервале — не критично).
Права: API и worker используют общий пул; кэш не отдаётся через API/monitoring;
`jsonschema`-валидация `response` — при чтении (если не валиден — miss).

**ER:** `ai_response_cache` независимая таблица (1 строка = 1 ключ кэша);
связей FK с `jobs`/`users`/`ai_exchanges` нет (ключ — хэш содержимого).
Нормальная форма: все атрибуты функционально зависят от `cache_key` (3НФ);
`response` — атомарный документ ответа (JSONB); отдельные таблицы не требуются.

## 3. Нефункциональные требования (NFR-D34)

- **NFR-D34-01.** Детерминизм/тестируемость: fake-режим — кэш по умолчанию выключен;
  unit/integration-тесты без сети/реального ключа (как S1–S3).
- **NFR-D34-02.** Безопасность: кэш/события/метрики/отчёт без секретов, сырых тел
  провайдера и пользовательских текстов; ключи только env VPS/CI; `.env` не
  читается/не печатается; `trace_id` есть во всех ошибках.
- **NFR-D34-03.** Отсутствие новых сервисов: без Redis, OpenRouter и доп. провайдеров;
  API/worker/PostgreSQL/pg-boss — как есть.
- **NFR-D34-04.** Производительность: лимит/бюджет/кэш-проверки не добавляют
  блокирующих вызовов провайдера на горячем пути (проверка бюджета — один SQL-запрос,
  как сейчас); суммарное время ответа 429 — одно SQL/память.
- **NFR-D34-05.** Наблюдаемость: метрики S3 сохраняются и дополняются; high-cardinality
  меток нет (только закрытые списки); события без сырых текстов.
- **NFR-D34-06.** Обратная совместимость: S1–S3 контракты/события/коды не
  переписываются; новые коды/события/поля — аддитивны; старые job не
  переписываются; `jobs.model` immutable.
- **NFR-D34-07.** Оценка: Day 34 — 10–14 ч (Q-B6), разбита в
  `sprints/sprint-04-day34.md`; превышение диапазона — явный вопрос пользователю,
  не скрытое сокращение Must.
- **NFR-D34-08.** Формат сдачи: видео 5–7 мин + код; отчёт `day34-report.md`;
  документы/README/runbook/.env.example обновлены без секретов.

## 4. Критерии приёмки (AC-D34)

- **AC-D34-01 (модели/цены).** `LLM_MODEL=deepseek-v4-pro`, `LLM_CHEAP_MODEL=deepseek-flash`,
  цены pro/flash заданы (base или peak — зафиксировано в отчёте); idea →
  flash, script/revision/repair/storyboard → pro, style-preview → flash, assistant →
  pro (с tools); событие/`ai_exchanges`/события содержат фактическую модель; при
  пустом `LLM_CHEAP_MODEL` всё идёт на `LLM_MODEL`; стоимость = токены × цена
  фактической модели; метка `model` в Prometheus работает; S1–S3-тесты зелёные.
- **AC-D34-02 (кэш).** Повторный идентичный запрос (тот же промпт/модель/temperature/
  max_tokens/схема) → провайдер не вызывается, написано `ai.cache.hit` с `cost_usd=0`,
  `jobs.cost_usd` не растёт; ключ меняется при изменении любого из полей; TTL и
  лимит записей действуют (вытеснение старейших, purge истёкших); invalid-ответ не
  кэшируется; fake-режим кэш не ломает (выключен по умолчанию); миграция
  `ai_response_cache` аддитивна; в fake-режиме с `AI_CACHE_ENABLED=true` работают
  hit/miss-тесты; в API/логах/метриках нет сырых ответов и секретов.
- **AC-D34-03 (промпт).** Сокращение `prompt-composer` (idea/script/repair) с
  замером токенов до/после в отчёте; число символов промпта уменьшилось; валидации,
  CTA-бан, `maxChars`/`layoutText`, JSON-схемы, порядок слоёв сохранены; доля
  успешных job/стадий на контрольном наборе не снизилась; новые prompt-версии, старые
  снимки не переписаны.
- **AC-D34-04 (лимит).** `RATE_LIMIT_AI_PER_MIN=20`: 21-й запрос за минуту на
  `POST /v1/jobs`, `POST /v1/assistant/chat`, `POST /v1/style-profile/preview`,
  `POST /v1/knowledge/reindex` → 429 `RATE_LIMITED`, `Retry-After` ≥1, `trace_id`,
  понятный `message`; идемпотентный replay не отклоняется; лимит раздельный с
  `BUDGET_EXCEEDED`; в UI коды и тексты различимы.
- **AC-D34-05 (бюджет).** `AI_DAILY_BUDGET_USD`: при исчерпании `POST /v1/jobs` →
  429 `BUDGET_EXCEEDED` до создания job (job/`job.created` не создаются), сообщение
  «до 00:00 UTC» + `Retry-After`; проверка до каждого LLM-вызова (job/assistant/style/
  storyboard) сохранена; UI показывает понятный текст; observer-алерт по бюджету
  (S3) не меняется.
- **AC-D34-06 (недоступная модель).** При 5xx/сети/невалидном ответе провайдера:
  ретраи по `AI_MAX_ATTEMPTS`, затем terminal `AI_PROVIDER_ERROR` с безопасными
  `details` (`stage`, `attempt`, `provider`, `provider_code`, `provider_type`,
  `model`, при наличии `provider_status`), `trace_id`; job `failed`, UI-карточка;
  assistant — 502 с сообщением; пустых ответов нет; сырые тела/ключи не
  просачиваются в API/логи/события/отчёт.
- **AC-D34-07 (зависание/таймаут/повтор).** Зависший вызов → `AI_TIMEOUT` (job)/
  `ASSISTANT_TIMEOUT`/`STORYBOARD_TIMEOUT` по политике, повтор до `AI_MAX_ATTEMPTS`;
  `retry.scheduled` фиксирует `backoff_ms`; после всех попыток — terminal с
  понятным сообщением.
- **AC-D34-08 (очередь/семафор).** `AI_QUEUE_WAIT_TIMEOUT_MS`: job в `queued`
  дольше порога → `failed` `AI_QUEUE_TIMEOUT` с `queue_wait_ms`/`timeout_ms`,
  событие `ai.queue_timeout`; не вечное `queued`; `awaiting_*` не затрагиваются;
  `AI_CONCURRENCY` ограничивает одновременные LLM-вызовы API (in-flight ≤ N),
  ожидание за семафором ограничено дедлайном → понятная ошибка, не зависание.
- **AC-D34-09 (внятный ответ).** Для любой AI-ошибки API отдаёт конверт с `code`,
  `message`, `trace_id`, `details`; job-карточка показывает код/сообщение/стадию/
  попытку/`trace_id`; UI — текст, а не пустой экран; проверено на web; mobile
  показывает `message` API.
- **AC-D34-10 (нагрузка/сравнение).** Нагрузочный прогон 20–50 параллельных запросов:
  необработанных 5xx-штормов нет (0 необработанных 5xx), job доходят до terminal
  (или `awaiting_*`), `queue_wait_ms`/latency p95/стоимость/retry/error rate/
  cache hit rate зафиксированы; `reels_queue_depth` не растёт бесконечно; в
  `day34-report.md` сравнение с Днём 33 (или локальный baseline с объяснением);
  метрики добавлены без high-cardinality labels.
- **AC-D34-11 (отключение модели).** На production (или стенде) в согласованном окне
  модель недоступна ~5–10 мин, затем возвращена; пользователь видит внятный текст
  (`AI_PROVIDER_ERROR`/`AI_TIMEOUT`, `stage`, `trace_id`), assistant — 502 с
  сообщением; после возврата `/health/ready` 200 и успешный job; ключи/секреты не
  выведены; окно и следы — в отчёте.
- **AC-D34-12 (документы/сдача).** ТЗ/сценарии/план/гейты; `requirements.md` §16;
  `docs/architecture.md` §25; `infra/.env.example` без секретов; `infra/RUNBOOK.md`
  (новые env/процедура отключения); `day34-report.md`; видео 5–7 мин + код;
  S1–S3/S3.5 критерии не переоткрыты; push — только по прямой команде пользователя.

## 5. Матрица «пункт Day 34 → критерий → сценарий»

| Пункт задания (`backlog.md` §1) | FR/NFR | AC | Сценарии |
|---|---|---|---|
| Кэш повторяющихся запросов | FR-D34-08…17 | AC-D34-02 | D34-01, D34-02, D34-03 |
| Убрать из промпта лишнее | FR-D34-18…21 | AC-D34-03 | D34-04 |
| Перевести простые сценарии на модель подешевле | FR-D34-01…07 | AC-D34-01 | D34-05 |
| Замерить расход до и после | FR-D34-37, FR-D34-40 | AC-D34-03, AC-D34-10 | D34-11, D34-12 |
| Лимит запросов на пользователя | FR-D34-22, FR-D34-23 | AC-D34-04 | D34-06 |
| Дневной бюджет на сервис | FR-D34-24 | AC-D34-05 | D34-07 |
| Понятное поведение при исчерпании | FR-D34-25, FR-D34-26, FR-D34-27 | AC-D34-04, AC-D34-05, AC-D34-09 | D34-06, D34-07, D34-13 |
| Модель недоступна/ошибка | FR-D34-28 | AC-D34-06 | D34-08 |
| Запрос завис — таймаут и повтор | FR-D34-29, FR-D34-35 | AC-D34-07 | D34-09 |
| Очередь при одновременных запросах | FR-D34-30, FR-D34-31, FR-D34-32 | AC-D34-08 | D34-10, D34-12 |
| Внятный ответ, а не пустота | FR-D34-33, FR-D34-34 | AC-D34-09 | D34-13 |
| Серия параллельных запросов | FR-D34-38 | AC-D34-10 | D34-12 |
| Отключить модель и посмотреть, что видит пользователь | FR-D34-39 | AC-D34-11 | D34-14 |
| Сравнить метрики с Днём 33 | FR-D34-37, FR-D34-40 | AC-D34-10 | D34-11 |
| Видео + код | FR-D34-41 | AC-D34-12 | D34-15, D34-16 |
| Регрессия S1–S3/S3.5 | NFR-D34-06 | AC-D34-12 | D34-17 |

## 6. Замер и нагрузка (как мерить)

- **Окно и цены.** В отчёте — дата/время UTC прогона, действующая цена pro/flash
  (base или peak): peak 01:00–04:00 и 06:00–10:00 UTC пн–пт; base — остальное.
  Если прогон попал в peak — зафиксировать и указать, что base вдвое дешевле.
- **Единица замера.** Один и тот же набор из 5–8 входов (тема/аудитория/свой
  текст/шаблон/настройки), прогон job → idea → select → script (2 варианта) →
  select → storyboard (tool-поиск) → при желании рендер; без рендера для стоимости
  AI. Стоимость = Σ по `ai.response`/`assistant.llm.call`/`style_profile.llm.call`,
  с учётом `ai.cache.hit` (0).
- **Сценарии нагрузки.** N1 = 30 `POST /v1/jobs` (разные `Idempotency-Key`,
  разные темы или одна тема — если одна тема, idea-кэш даст hit: для нагрузки
  использовать разные темы, для кэша — одну); N2 = 20 `POST /v1/assistant/chat`
  (разные сообщения); при включённом `RATE_LIMIT_AI_PER_MIN=20` фиксировать, сколько
  429 `RATE_LIMITED` — это ожидаемо; для оценки очереди — отдельный прогон без лимита
  (RATE_LIMIT_AI_PER_MIN=0) или с лимитом ≥N.
- **Метрики, которые фиксируются:** `reels_ai_requests_total{...,status}`,
  `reels_ai_cost_usd_total{...,model}`, `reels_ai_request_duration_seconds`
  (p50/p95), `reels_ai_retries_total`, `reels_ai_errors_total{error_code}`,
  `reels_queue_depth`, `reels_queue_oldest_age_seconds`, `reels_budget_used_usd`,
  `reels_budget_exceeded_total`, `reels_ai_cache_requests_total` (новое),
  `job.queue_wait_ms` (из событий), `jobs` статусы.
- **Отключение модели.** Процедура — в `infra/RUNBOOK.md` (без печати секретов):
  согласованное окно с владельцем (5–10 мин), обратимое изменение (например,
  временный неверный `LLM_BASE_URL` с рестартом API/worker или перекрытие сетевого
  доступа — выбрать самый безопасный способ; `LLM_API_KEY` не печатать и не менять
  на чужой), рестарт API/worker (только при необходимости), наблюдение UI/ответов,
  возврат, `/health/ready` 200, контрольный успешный job. Ключи — только из VPS env; в вывод инструментов не
  попадают.
- **Ограничения.** Нагрузочный прогон и отключение — на production/VPS по
  согласованию; локально/CI — fake; не создавать скрытых отказов; после прогона —
  восстановление; нагрузка не должна оставлять «висящие» job (jobs с `AI_QUEUE_TIMEOUT`
  или terminal).

## 7. Видео-демо 5–7 мин и сдача

Сценарий (5–7 мин; в кадре реальный UI/API/метрики):
1. 0:00–0:40 — День 33 → День 34: цель и что проверяем; baseline (слайд/таблица
   из `day34-report.md`: стоимость, latency, error rate Дня 33).
2. 0:40–1:40 — роутинг моделей: один job: idea → `deepseek-flash`, script →
   `deepseek-v4-pro` (показать `ai.response`/`ai_exchanges`/`reels_ai_cost_usd_total`
   по моделям, стоимости идеи vs сценария); пустой `LLM_CHEAP_MODEL` = всё на pro.
3. 1:40–2:40 — кэш: повторный запрос → `ai.cache.hit` (cost 0), событие и метрика;
   показ, что провайдер не вызывался; TTL/ключ при смене модели — кратко.
4. 2:40–3:30 — промпт: до/после (токены промпта/символы), валидация/CTA не сломаны.
5. 3:30–4:30 — лимит и бюджет: 21-й запрос → 429 `RATE_LIMITED` + `Retry-After`
   (показать заголовок и текст UI); исчерпание `AI_DAILY_BUDGET_USD` → 429
   `BUDGET_EXCEEDED` (до создания job), текст «до 00:00 UTC».
6. 4:30–5:30 — отказы: модель недоступна (окно 5–10 мин) → job `failed`
   `AI_PROVIDER_ERROR`/`AI_TIMEOUT` с `stage`/`trace_id`, UI-карточка; assistant
   502 с сообщением; очередь/`AI_QUEUE_TIMEOUT` — кратко.
7. 5:30–6:30 — нагрузка: 20–50 параллельных запросов, график/Grafana или `/metrics`
   до/после, очередь, p95, ошибки; сравнение с Днём 33.
8. 6:30–7:00 — код/коммит/документы; честно об ограничениях (peak/off-peak, fake
   локально, доступность VPS в момент записи).
Сдача: видео (mp4, 5–7 мин) + код (репозиторий/коммит); протокол прогона и
`day34-report.md`. Публикация видео — вне объёма; срок/формат — по правилам документа.

## 8. Вне объёма

- OpenRouter и другие провайдеры/ключи; автопереключение провайдера/fallback-модель.
- Адаптивный/LLM-judge роутинг; кэш эмбеддингов, кэш поиска медиа, кэш HTTP-ответов.
- Шифрование кэша/изменение `ai_exchanges`; ручной API очистки кэша.
- Эмбеддеры (e5-base/768), RAG-поиск медиа, стоимость/лимиты эмбеддингов — без
  изменений (кроме переиспользования событий).
- Рендер/Remotion/шаблоны/музыка/черновики/экспорт; мобильное приложение и
  mobile-экраны; read-only preview — без изменений.
- Изменение S3-метрик/observer/алертов; новые сервисы, Redis, очередь на Redis.
- Правка S1–S3/S3.5 критериев, ТЗ, сценариев, статусов; Day 35; push без команды.
- Биллинг/платежи/подписки/квоты по тарифам; автопубликация; оплата генеративного
  видео.
- Автоматический учёт peak/off-peak в коде (цены — env + фиксация в отчёте).

## 9. Риски и допущения

- Цены/часы: peak vs off-peak меняют стоимость замера вдвое; фиксировать окно и
  цену; не сравнивать peak-прогон с off-peak без корректировки.
- Реальный ключ DeepSeek и вызовы моделей — только на VPS/в разрешённом окружении;
  локально/CI — fake. `LLM_API_KEY` не печатается.
- `deepseek-chat` — прежняя модель в production; переход на `deepseek-v4-pro`/
  `deepseek-flash` — через env при выкатке; дефолт кода не меняется; если провайдер
  отвергнет новое имя модели (404/400) — это `AI_PROVIDER_ERROR` с
  `provider_status` (наблюдаемо); решение о дефолте — старший/владелец.
- Поддержка `tools` у `deepseek-flash` не проверена → роутинг assistant/script/
  storyboard → pro (FR-D34-03); если владелец захочет flash для assistant — отдельное
  решение после проверки.
- Rate-limit/семафор in-process: при нескольких инстансах API не разделяются (у нас
  один); ограничение документируется; Redis не вводится.
- Кэш и стоимость: hit не увеличивает `jobs.cost_usd`; бюджет считается по фактически
  потраченному (события `ai.response`/`assistant.llm.call`/…) — `ai.cache.hit` с
  `cost_usd=0` бюджет не меняет.
- Отключение модели на production: окно согласуется, reversible, ключи не печатаются;
  если VPS в окне недоступен — выполняется на стенде/локально (fake) с честной
  пометкой в отчёте.
- VPS-доступность (в истории было падение VPS): при недоступности — стенд/локально,
  отчёт с пометкой; не подменять факты.
- Срок: Day 34 — 10–14 ч; при выходе за диапазон — явный вопрос пользователю, не
  скрытое сокращение Must.

## 10. Решения по ходу и гейты

- `согласовано: да (делегировано владельцем 2026-12-21 01:55)`; гейт «Сценарии: согласованы» закрыт диспетчером 2026-12-21 по делегированию; рекомендации §10 приняты;
  далее ревью старшего (документ) → разработка → тестировщик → DevOps → демо/приёмка.
- На гейте (пользователь/старший): роутинг (FR-D34-03: flash для `idea` и style-
  preview; assistant — pro); кэш только `LlmClient`-вызовов (включая ответы с
  tool-calls) (FR-D34-09); при hit — только `ai.cache.hit`, без `ai.response`
  (FR-D34-13); кэш хранит `jsonb`-ответ без шифрования (FR-D34-16); семафор занят —
  `ASSISTANT_TIMEOUT` с `reason='ai_queue_busy'` (FR-D34-32); `AI_QUEUE_TIMEOUT_MS`
  для всех `queued` job (FR-D34-30); rate-limit после replay-проверки (FR-D34-22).
  При возражениях — правки в ТЗ/сценарии, снова `согласовано: да (делегировано владельцем 2026-12-21 01:55)`.
- Рекомендации (по умолчанию, если не возражают): цена in `.env.example` —
  base (pro 0.66/1.98, flash 0.15/0.60) с комментарием о peak; дефолт кода цен не
  меняется; `AI_CACHE_ENABLED` дефолт true вне fake/false в fake; purge в worker
  sweep.

## 11. Следующий шаг

1. Пользователь: блок «Сценарии: согласованы» (или правки).
2. Старший: ревью `tz-day34.md`/`scenarios-day34.md`/`sprint-04-day34.md`/`requirements.md`
   §16/`docs/architecture.md` §25 — OK/блокеры.
3. Разработчик → тестировщик → DevOps → демо (видео 5–7 мин + код); `day34-report.md`;
   push — по прямой команде; S1–S3/S3.5 не переоткрываются.
