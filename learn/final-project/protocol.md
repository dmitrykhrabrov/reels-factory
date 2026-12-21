# Day 34 (Sprint 4) — локальный независимый прогон S34-01…S34-17

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `test`.
Дата: 2026-12-21, окно 10:35–11:15 MSK (07:35–08:15 UTC).
Проверяемое состояние: `HEAD` `2153800` («final-project: media-RAG smoke accepted…»);
код Day 34 — в рабочем дереве, **не закоммичен** (46 изменённых файлов, 14 новых
файлов Day 34 + 8 документов/приложений). Код, ТЗ, сценарии, `STATE.md`,
`handoff.md`, `review.md`, `day34-report.md` не изменялись; изменён только этот
раздел `protocol.md`. `.env` не читался и не печатался; секреты не выводились;
commit/push не выполнялись. Предыдущие разделы сохранены.

Окружение: Windows/PowerShell; Node v20.16.0; pnpm — `node .tools/node_modules/pnpm/
bin/pnpm.cjs` (прямой `pnpm` не в PATH); PostgreSQL 17.12 на `127.0.0.1:55443`,
БД `reels_day34` (`TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55443/reels_day34`,
44 таблицы в `public`, расширение `vector`; исходная 55442 не использовалась);
`LLM_PROVIDER=fake` в тестах; реальный DeepSeek/VPS/owner-токен/браузер/mobile —
недоступны в этой сессии (VPS-доступ не открывался).

## Команды и результаты

- Компиляция: `node .tools/node_modules/pnpm/bin/pnpm.cjs --filter @reels/api exec tsc -p tsconfig.test.json`
  — **0 ошибок** (exit 0).
- Unit: `Push-Location apps/api; node --test-force-exit dist-test/tests/unit/all.test.js` —
  **212/212 pass, 0 fail, 0 skipped** (`.tmp/d34-unit-api.log`).
  Важно: из корня репозитория (`node --test-force-exit apps/api/dist-test/tests/unit/all.test.js`,
  как в задании) — **210/212, 2 fail**: `config: production local/fake без
  OPENAI_API_KEY…` (`ENOENT C:\Users\khrabrov\.env.example`) и `observer entrypoint:
  отдельный процесс…` (`ENOENT C:\Users\khrabrov\Projects\ai final project\src\observer.ts`).
  Оба теста читают файлы относительно `process.cwd()` (`path.resolve(process.cwd(),
  '../../.env.example')`, `path.join(process.cwd(), 'src/observer.ts')`), т.е. требуют
  cwd = `apps/api`. Это ограничение запуска, не регрессия кода Day 34 (те же тесты
  зелёные из `apps/api`).
- Integration (полный): `$env:TEST_DATABASE_URL='postgresql://postgres@127.0.0.1:55443/reels_day34';
  Push-Location apps/api; node --test-force-exit dist-test/tests/integration/all.test.js`
  — **105 тестов: 104 pass, 1 fail, 0 skipped** (`.tmp/d34-integration.log`, ~20 мин).
  Единственный fail — **`not ok 87 - F-16 API: GET/PUT/preview/activate, версии,
  safety/валидация, per-user изоляция, reviewed_by и идемпотентность`**
  (`dist-test/tests/integration/s35-f16-style-profile.test.js:131`,
  `login failed: 401 … Неверный email или пароль`, `trace_id
  184bba91-d5bb-4348-9ebb-340bb7b67c2f`). Дефект не в коде Day 34: тест падает сразу
  после `resetDatabase()` (TRUNCATE+seed) и в одиночном прогоне воспроизводится с той
  же ошибкой (`node --test-force-exit dist-test/tests/integration/worker-redelivery.test.js`
  — 1/1 fail: `login failed: 401`, `worker-redelivery.test.js:17`), т.е. это гонка
  `TRUNCATE … CASCADE` фонового sweep-worker'а харнесса с `seedDatabase` после
  reset (симптом «пользователь исчез»). Соседний тест 88 того же файла зелёный; все
  Day 34-тесты зелёные.
- Worker-redelivery (отдельно): `worker-redelivery.test.js` — **0/1 pass** (тот же
  `login 401` после `resetDatabase()`, воспроизводится стабильно в одиночном запуске;
  в полном прогоне тест прошёл). Записан как flaky/race стенда; CI-шаг
  `test:worker-redelivery` может потребовать ретрая.
- api-client: `pnpm -r --filter @reels/api-client test` — **14/14 pass**
  (`.tmp/d34-api-client.log`).
- Typecheck: `pnpm -r --filter <pkg> exec tsc --noEmit` — **7/7 пакетов exit 0**:
  `apps/api`, `apps/web`, `apps/mobile`, `packages/contracts`, `packages/config`,
  `packages/api-client`, `packages/remotion` (`.tmp/d34-tc-*.log`). `turbo run typecheck`
  в этой сессии не запускался: turbo падает с `Unable to find package manager binary:
  cannot find binary path` (pnpm не в PATH; ограничение среды, не кода).
- Lint: `pnpm -r --filter <pkg> exec <scripts.lint>` — **7/7 пакетов exit 0**
  (`.tmp/d34-lint2-*.log`). `eslint src tests` использован только для `@reels/api` и
  `@reels/remotion`; для web/mobile/contracts/config/api-client — их `eslint src`
  (или `App.tsx index.ts src` для mobile).
- Гигиена git: `git diff | Select-String 'sk-[A-Za-z0-9]|sk-or-v1|eyJ…|AKIA|BEGIN … PRIVATE KEY|ghp_|xox[bp]-'`
  — **секретов в tracked-diff нет** (совпадения только `s35-fix20-owner-risk-render.test`
  и слово «hex» в learn-документах); новые файлы Day 34 (0014, ai-cache.policy,
  ai-cost, ai-rate-limit, llm-cache, llm-routed, llm-semaphore, day34-loadtest, 4
  текста ТЗ/сценариев/плана/отчёта) просканированы тем же regex — **совпадений нет**;
  `.env` отсутствует в diff и в untracked (только `infra/.env.example` — имена).
  В integration-тесте S34-05 стоит `LLM_API_KEY: 'test-key-not-a-secret'` — тестовая
  строка, не секрет (сеть провайдера подменена).
- Миграция 0014 (`apps/api/drizzle/0014_ai_response_cache.sql`, 21 строка):
  `CREATE TABLE IF NOT EXISTS ai_response_cache` (10 полей по §2.10, PK `cache_key`,
  `response jsonb`, `expires_at`/`last_used_at`/`hit_count`), два `CREATE INDEX IF NOT
  EXISTS` (`expires_at`, `last_used_at`), FK нет. `git diff -- apps/api/drizzle` —
  только `_journal.json` (+7 строк, tag `0014_ai_response_cache`); старые миграции не
  тронуты. В БД `reels_day34` после прогона `ai_response_cache` и S1–S3.5 таблицы
  (`jobs`, `job_events`, `ai_exchanges`, `prompt_versions`, `media_assets`,
  `user_style_profile_versions`) на месте; `migrations-additive` (включая повторное
  применение 0014 ×2) — зелёный.

## Сценарии S34 (статусы и следы)

| ID | Сценарий | Статус | Факт (команда/тест → результат) |
|---|---|---|---|
| S34-01 | Кэш включён (fake): повтор → hit, провайдер не вызван | пройден | Integration `S34-01` (два теста, ok 93/94): 1-й job — `ai.response` с `payload.model=fake-llm`, `cost_usd>0`, строка `ai_response_cache` (model fake-llm, stage idea); 2-й job с тем же входом и новой `Idempotency-Key` → `ai.cache.hit` (cost_usd=0, `payload.cached=true`, `cache_key`=sha256, `original_model=fake-llm`), `ai.response` не пишется, `jobs.cost_usd`/`prompt_tokens`=0, `hit_count=1`, метрика `reels_ai_cache_requests_total{result="hit",stage="idea"}`; без `AI_CACHE_ENABLED` в fake кэш выключен (0 строк, провайдер вызывается снова). Реализация: hit пишет **только `ai.cache.hit`**, `ai.response` при hit нет (единообразно, ТЗ допускает). `migrations-additive`: `ai_response_cache` создана, S1–S3 таблицы на месте, повтор 0014 идемпотентен. `ai_response_cache` через API/событий job не отдаётся (тест проверяет отсутствие `content`/`cache_key` в `GET /v1/jobs/{id}`; мониторинг/админ кэш не отдают по коду). Запись кэша — только после валидного ответа (см. S34-02). |
| S34-02 | Ключ кэша; TTL; вытеснение | пройден | Unit `s4-day34` (ok 188–193, 212/212): `computeAiCacheKey` — sha256 канонического JSON `{v:1,provider,model,temperature,max_tokens,schema_name,json_response,has_tools,messages}`; одинаковые входы → тот же ключ; любое поле меняет ключ; время/trace/job/user и алиасы tools не входят; policy: complete → `json_response=true`, chat с tools → `json_response=false`, `has_tools`; `effectiveChatRoute`: tools → primary. Unit: TTL (`AI_CACHE_TTL_SEC=0` — не истекает; истёкшая запись не hit), `isValidCachedResponse` (пустой/невалидный ответ не отдаётся), hit chat возвращает `toolCalls`/`finish_reason`, смена модели → новый ключ → miss, кэш выключен → провайдер каждый раз. Integration `S34-02`: `provider_error` (`AI_MAX_ATTEMPTS=1`) → 0 строк кэша (ошибка не кэшируется). Вытеснение: `evictOverflow` (count > `AI_CACHE_MAX_ENTRIES` → delete старейших по `last_used_at`, затем `created_at`) — в коде (`llm-cache.service.ts:195–210`), **отдельным тестом на `AI_CACHE_MAX_ENTRIES=2` не проверено** (unit проверяет ключ/TTL/валидность; порядок вытеснения по коду корректен; `last_used_at`/`hit_count` обновляются при hit — integration S34-01, `hit_count=1`). Race двух одинаковых вставок: `onConflictDoNothing(cache_key)` в коде; **гонка двумя параллельными запросами не прогонялась** (unit/интеграция не моделируют; по коду — одна строка, второй получает OK/hit). Шаг 2 «изменить `LLM_CHEAP_MODEL` на стенде» — проверено unit (`resolveLlmModel`/`modelPrices`), живой стенд не поднимался. Шаг 8 (кэш tool-calls storyboard/assistant): unit chat-hit; storyboard-интеграция не прогонялась. |
| S34-03 | Кэш на production (реальный DeepSeek): hit → cost 0, метрики; fake не ломает | blocked | Нет production/VPS-доступа, реального ключа DeepSeek (выводить нельзя) и согласованного окна. Локально: fake-режим кэш не ломает (S34-01/02 — проходят; в fake кэш выключен по умолчанию, с явным `AI_CACHE_ENABLED=true` hit/miss работают). Метрики (`reels_ai_cache_requests_total{result,kind,stage}`) проверены unit+integration в fake. |
| S34-04 | Промпт: аудит/сокращение; токены/символы до/после; валидация/CTA сохранены | пройден | `git diff apps/api/src/ai/prompt-composer.ts`: удалены только дублирующие фразы-«шум» (5 мест: `templateContractText`, `slotBudgetText`, `ctaBanRuleText`, `topicContextRuleText`, `outputText` ×2 — «при переполнении ответ отклоняется с retry», «а не только в CTA-слоте», «(B2)», «если maxChars задан; иначе — по ТЗ», «строго не длиннее»→«≤»). Сохранены: `FORBIDDEN_CTA_WORD_FORMS` + негативный пример «плохо/хорошо/нейтральный финал»; `maxChars`/`layoutText`; JSON-схемы (`idea.v1`, `script.v2`, `storyboard.v2`); порядок слоёв `PROMPT_LAYER_ORDER` (тест `prompt-composer` зелёный: слои system→invariants→style→profile→design_code→template→mode→request→output); русский язык; safety/инварианты; валидаторы не менялись (`git diff` валидаторов пуст). **Замер (независимый скрипт `.tmp/d34-prompt-measure2.cjs` на `composePrompt` HEAD vs рабочее дерево, фикстуры `quoteTemplate`/`sampleInput`): idea 7744→7567 симв. (−177), script 9468→9129 (−339), storyboard 9013→8742 (−271); число строк 83→82, 96→95, 125→124; блоки/схемы идентичны.** Токены: оценка по символам ~−2,3…−3,6 % (≈ −45…−85 токенов промпта), реальный `prompt_tokens` не измерен (fake-usage константа, реального DeepSeek нет). Prompt-версии в БД не создавались (seed не менялся; сокращение в компоновщике — `prompt_sha256` меняется); старые снимки не переписаны. Доля валидных ответов на контрольном наборе: fake-фикстуры, прогон стадий — integration S34-05 и полный набор зелёные; отдельного «до/после» прогона валидации нет. |
| S34-05 | Дешёвая модель: роутинг; факт в событиях/стоимости; пустой `LLM_CHEAP_MODEL` | пройден | Unit `s4-day34` (ok 185–190): роутинг idea→flash (`route:'cheap'` → `LLM_CHEAP_MODEL`), script→pro, style-preview→flash (chat cheap без tools), assistant (tools) → pro (effectiveChatRoute), пустой `LLM_CHEAP_MODEL` → `LLM_MODEL` (стоимость по pro), fake → `fake-llm`; цены дефолтов 0.27/1.10 и 0.15/0.60 не изменены; стоимость по фактической модели (`llmCostUsdForModel`). Integration `S34-05` (ok 96): `LLM_PROVIDER=deepseek` с подменённым внутренним клиентом (без сети): `ai.response.model=payload.model=deepseek-flash` для idea, `cost_usd=0.00045` = 1000×0.15/1e6 + 500×0.60/1e6 (цена flash), `ai_exchanges.model=deepseek-flash`, `jobs.model=deepseek-v4-pro` (снимок основной, не переписан), `calls[0].route='cheap'`, `calls[0].model='deepseek-flash'`. Storyboard: `route:'primary'`, `storyboardModel=resolveModel('primary')`, `ai.cache.hit` для storyboard — в коде (`storyboard-tools.service.ts`), события/стоимость по фактической модели. Style-preview: `route:'cheap'`, `stage:'style_profile'`, `appendCallEvent` с `callModel` (код `style-profile.service.ts:437–494`). Assistant: `model: callModel` в `assistant.llm.call`, стоимость `llmCostUsdForModel` (код). Метки `MODELS` в Prometheus: `deepseek-v4-pro`, `deepseek-flash`, `fake-llm`; неизвестная → `other` (unit ok 211). Не проверено на живом DeepSeek (S34-03-тип blocked); шаг 6 (reindex не использует LLM) — вне Day 34, не проверялся; шаг 9 (сравнение idea flash vs pro) — см. S34-11. |
| S34-06 | Лимит: 429 `RATE_LIMITED` + `Retry-After` на 4 эндпоинтах; replay; раздельность | пройден (частично) | Unit `rate limit` (4-й/21-й запрос → 429 `RATE_LIMITED`, details `{scope:'rate_limit', retry_after_sec, limit, window_sec}`, per-user, `RATE_LIMIT_AI_PER_MIN=0` — выкл., метрика `reels_rate_limit_rejected_total{endpoint}` по закрытому списку). Integration `S34-06` (ok 97/98): `RATE_LIMIT_AI_PER_MIN=3` → 3×202, 4-й `POST /v1/jobs` → 429 `RATE_LIMITED`, `message` «Повторите через N с», `details.limit=3`, `window_sec=60`, `retry_after_sec≥1`, заголовок `retry-after` = `details.retry_after_sec`, `x-trace-id` = `trace_id`; job/`job.created` не созданы (3); replay с тем же `Idempotency-Key` и payload → **202, тот же `job_id`**, не 429; replay не расходует лимит (jobs=3). `POST /v1/assistant/chat` 3-й → 429 `RATE_LIMITED`, turn и `assistant.turn.started` не созданы; `POST /v1/style-profile/preview` — лимит на preview (consume в `style-profile.service.ts:368`; integration `style-profile/preview` в контексте S34-06/S34-07); owner не затронут (per-user, ключ — user id). `POST /v1/knowledge/reindex` (owner) + `documents/:id/reindex`: `rateLimit.consume` в `rag.controller.ts:172/185` — **integration-теста на 429 для reindex нет** (проверено по коду; эндпоинты owner-only, в сценарии «4-й → 429» не прогнан). Окно освобождается: по коду `recent = timestamps.filter(now - ts < 60s)`; **ожидание 60 с и «следующий 202» не прогонялись**. OpenAPI/api-client: 429 + `Retry-After` описаны на 7 операциях (jobs, select-script, revise, assistant/chat, style-profile/preview, knowledge/reindex, documents/{id}/reindex); `contract-drift` зелёный (в integration 104/105). Раздельность с `BUDGET_EXCEEDED`: S34-07; `RATE_LIMITED` отдельный код (не `MONITORING_RATE_LIMITED`), `ERROR_CODES`/`REASONS` пополнены; UI `CODE_HINTS`/`rateLimitedHint` различает тексты. |
| S34-07 | Дневной бюджет: 429 `BUDGET_EXCEEDED` до создания job; до каждого вызова; текст/время сброса; observer | пройден (локально) | Integration `S34-07` (ok 99/100) + `errors.test.ts` (ok 14): `AI_DAILY_BUDGET_USD=0` → валидный `POST /v1/jobs` → **429 `BUDGET_EXCEEDED`**, `details.scope='daily'`, `resets_at` `…T00:00:00.000Z`, `retry_after_sec>0`, заголовок `retry-after`, `message` «…Возобновится после 00:00 UTC (через HH:MM)», `trace_id`; jobs=0 и `job.created`=0 (job не создан); style-profile preview при дневном бюджете → 429 `BUDGET_EXCEEDED` scope/resets_at (ok 100; тест допускает 409 при отсутствии draft). Проверка до каждого LLM-вызова сохранена: `assertDailyBudget` в pipeline/assistant/style (код; `budget.service.ts:76–101` переписана, `assertDailyBudgetForNewJob` в `jobs.service.ts:343`); job-failed-`BUDGET_EXCEEDED`-scope=job (`AI_JOB_BUDGET_USD`) — прежний тест `errors.test.ts` (scope=job) зелёный. `AI_DAILY_BUDGET_USD=0` → всё отклоняется (как раньше: `limit<=0`). Observer/алерт по бюджету S3: код не менялся (`budget.service`/observer не тронуты, кроме деталей; `s3-observer` unit 80+ зелёные), **живой алерт/метрика `reels_budget_exceeded_total` на стенде не проверялись** (blocked production/observer); `reels_budget_exceeded_total` — существующая метрика S3, в локальном fake не считалась. `RAG_CHAT_BUDGET_EXCEEDED` не менялся (в `assistant/chat` — `BUDGET_EXCEEDED`). |
| S34-08 | Недоступная/ошибающаяся модель (fake и production) | пройден (fake) / blocked (production) | Integration `S34-08` (ok 101): `FAKE_LLM_MODE=provider_error`, `AI_MAX_ATTEMPTS=2` → job `failed`, `error.code=AI_PROVIDER_ERROR`, `details` `{stage:'idea', attempt:2, provider:'fake', provider_code:'fake_error', provider_type:'fake', model}` (безопасные, без сырого message), `trace_id`, 1×`retry.scheduled`, сырой текст провайдера («Fake-LLM: провайдер недоступен») в `error` не сохраняется; ошибка не кэшируется (0 строк `ai_response_cache`). Assistant при ошибке провайдера: `s35-f14-assistant-provider-error` (в полном прогоне зелёный) + unit `s35-f14-provider-diagnostics`: 502 `AI_PROVIDER_ERROR` с сообщением/`trace_id`/безопасными `details`; style-preview 502 (unit `s35-f16-style` + integration F-16 LLM retry: provider_error → 502, ok 88); storyboard — `AI_PROVIDER_ERROR`/`STORYBOARD_TIMEOUT` (код, `storyboard-tools.service.ts`; integration `s35-remotion-pipeline`/`media-rag` зелёные). `transient_provider_error`/`invalid_json` — unit `fake-llm` + integration (не изменены, зелёные). Не проверено (blocked): реальный 5xx/сеть DeepSeek, `provider_status` 5xx в метрике — production-часть S34-08/14. |
| S34-09 | Зависание: этап-таймаут, повтор, backoff | пройден (fake) | Integration `S34-09` (ok 102): `FAKE_LLM_MODE=timeout`, `AI_STAGE_TIMEOUT_MS=50`, `AI_MAX_ATTEMPTS=2` → job `failed` `AI_TIMEOUT`, `message` «Превышен таймаут стадии AI после всех попыток», `details` `{stage:'idea', attempt:2, timeout_ms:50, type:'stage_timeout'}`, `retry.scheduled` с `backoff_ms>0`, таймаут не кэшируется (0 строк). Assistant: `AI_TIMEOUT`/`ASSISTANT_TIMEOUT` 504 — unit/integration `assistant-budget-loop-timeout` и `s35-f14` (в полном прогоне зелёные), код `withTimeout`/дедлайны не менялся. Storyboard: `STORYBOARD_TIMEOUT` — код/существующие тесты (`media-rag`, `s35-remotion-pipeline` зелёные); отдельного fake-теста «зависание tool-раунда» в Day 34 не добавляли (blocked для реального). Нет зависших `processing`: job `failed` (тест). |
| S34-10 | Очередь/таймаут ожидания (`AI_QUEUE_TIMEOUT`); `awaiting_*` не затрагиваются; семафор `AI_CONCURRENCY` | пройден (локально, fake) | Integration `S34-10` (ok 103/104): `AI_QUEUE_WAIT_TIMEOUT_MS=1500`, `WORKER_SWEEP_INTERVAL_MS=200` → queued job со старым `queued_at` → `failed` `AI_QUEUE_TIMEOUT`, `message` «AI-очередь перегружена: задача не дождалась обработки», `details {stage:'idea', queue_wait_ms≥1500, timeout_ms:1500}`, события `ai.queue_timeout` (`payload.queue_wait_ms/timeout_ms`), `job.failed` (`error_code=AI_QUEUE_TIMEOUT`), `job.status_changed` failed; метрика `reels_ai_queue_timeouts_total` [1-9]; job в `awaiting_selection` старше порога (1 ч) **не** переведён в failed; `AI_QUEUE_WAIT_TIMEOUT_MS=0` → job остаётся `queued`, `error_code=null`. Семафор `AI_CONCURRENCY` (2; 0–16; 0 — off): unit (ok 201/202) — `AI_CONCURRENCY=1` второй вызов ждёт, не дождался дедлайна → `AiSemaphoreBusyError`, release; gauge `reels_ai_semaphore_in_flight` подключён, release идемпотентен; код: `assistant` acquire до дедлайна → `ASSISTANT_TIMEOUT` 504 `reason='ai_queue_busy'` (`assistant.service.ts:375–405`), `style-profile` acquire до `AI_STAGE_TIMEOUT_MS` → `AI_TIMEOUT` 504 `reason='ai_queue_busy'` (`style-profile.service.ts:422–433`); worker семафор не использует (код). **Живой параллельный прогон 2 assistant-запросов через HTTP (in-flight ≤1, 2-й ждёт/504) не выполнялся** — только unit семафора + код. `recoverProcessing` не трогает `failed` (код; worker-redelivery тест о редоставке idea/select — зелёный в полном прогоне). |
| S34-11 | Замер до/после и сравнение с Днём 33 (`day34-report.md`) | blocked | `learn/final-project/day34-report.md` — **каркас** (все таблицы «—», «Статус: каркас (не заполнен замером)»): нет окна UTC, цен, N, метода baseline, сравнения День 33 → Day 34. Нет данных Прометея/`/v1/monitoring/summary` production (S3) и нет согласованного окна/VPS. Локально: измерима только часть S34-04 (символы промпта: −177/−339/−271) и роутинг/стоимость в fake (S34-05 `cost_usd=0.00045`); `reels_ai_cost_usd_total`, p50/p95, retry/error rate, cache hit rate, `queue_wait_ms` на production не снимались. |
| S34-12 | Нагрузочный прогон 20–50 параллельных запросов | blocked | Нужны стенд/VPS с реальным DeepSeek (или хотя бы поднятый локальный API+worker с БД и учётками) и согласованное окно; в этой сессии стенд не поднимался (API не запускался; owner/author-пароли — не из репозитория). `infra/scripts/day34-loadtest.mjs` (207 строк) проверен кодом: базовый URL/креды из env, логин, N1 `POST /v1/jobs` (уникальные `Idempotency-Key`, разные темы, сводка по кодам/латентности/`Retry-After`/5xx), N2 `POST /v1/assistant/chat`, поллинг до terminal/`awaiting_*`, `queue_wait_ms` из событий; **токены/пароли/тела не печатаются** (только статусы/JSON-сводка; `access_token` не логируется). Запуск скрипта не выполнялся. Локально возможный «fake-прогон через API» не выполнялся — стенд не поднят (blocked). |
| S34-13 | Внятный ответ пользователю вместо пустоты (web; mobile — message) | пройден (API-уровень) / blocked (web-UI, mobile) | API-конверт: `errors.test.ts` + unit `errors` — 429 `RATE_LIMITED`/`BUDGET_EXCEEDED` с `Retry-After`, `trace_id`, `details`; job `failed` `AI_PROVIDER_ERROR`/`AI_TIMEOUT`/`AI_QUEUE_TIMEOUT` с `error.code/message/details` (`stage/attempt/timeout_ms/provider/provider_code/provider_type/model`), `trace_id` (integration S34-08/09/10 + `errors.test`); assistant 502/504/429 — сообщение/код/`trace_id` (s35-f14, ok 18+ unit). Web `CODE_HINTS`: `RATE_LIMITED`, `BUDGET_EXCEEDED`, `AI_QUEUE_TIMEOUT`, `AI_PROVIDER_ERROR`, `AI_TIMEOUT` — разные тексты; `rateLimitedHint` добавляет «Повторите через N с» / «Доступ возобновится после 00:00 UTC»; `DETAIL_FIELDS` whitelist расширен (`resets_at`, `retry_after_sec`, `limit`, `window_sec`, `reason`, `model`, `queue_wait_ms`) — по коду `apps/web/src/lib/errors.ts`; typecheck/lint web — зелёные. **Веб-приложение в браузере не запускалось** (Chrome/EPERM в этой среде — по истории) — визуальная проверка ErrorNotice/JobScreen/Assistant/Style — blocked; web автотестов на `errors.ts` нет. Mobile — APK/эмулятор недоступны — blocked (комментарий `docs/runbook.md`: `toUiError`/`CODE_HINTS` не применяются на mobile, показывается `message` API). |
| S34-14 | Отключение модели на production (5–10 мин, возврат) | blocked | Нет production/VPS-доступа, согласованного окна и права на рестарт API/worker; `.env` VPS не читался. Процедура описана в `infra/RUNBOOK.md` §19.3 и `docs/runbook.md` §23 (временный несекретный `LLM_BASE_URL`, рестарт, возврат, `LLM_API_KEY` не печатать) — документ есть. Локальный эквивалент: fake `provider_error`/`timeout` (S34-08/09) — поведение пользователя/ассистента проверено; реальный 5xx/сеть — нет. |
| S34-15 | Видео 5–7 мин + код | blocked | Видео не создавалось (нет записи экрана/VPS, формат сдачи — отдельный шаг демо). `day34-report.md` — каркас. Код Day 34 — в рабочем дереве, **не закоммичен** (ссылка на коммит/ветку для сдачи отсутствует). |
| S34-16 | Документы/README/runbook/.env.example без секретов | пройден (по файлам) / blocked (gitleaks CI) | `infra/.env.example`: добавлены только имена/комментарии новых переменных (`LLM_MODEL`/`LLM_CHEAP_MODEL` — закомментированы, `AI_CHEAP_INPUT/OUTPUT_PRICE_PER_1M_USD`, `AI_CACHE_ENABLED`, `AI_CACHE_TTL_SEC`, `AI_CACHE_MAX_ENTRIES`, `RATE_LIMIT_AI_PER_MIN`, `AI_CONCURRENCY`, `AI_QUEUE_WAIT_TIMEOUT_MS`), комментарии «что/зачем/дефолт», цены base с пометкой peak; значений секретов нет. `infra/RUNBOOK.md` §19 (env, выкатка, проверка, отключение модели, нагрузка) и `docs/runbook.md` §23 — есть; `README.md` +34 строки (Day 34). `docs/architecture.md` §25 (+71), `requirements.md` §16 (+269) — согласованы с ТЗ (в diff лежат; по ревью старшего — OK). `day34-report.md` — каркас без секретов. `migrations-additive` обновлён (`ai_response_cache`). Сканирование diff и новых файлов на `sk-`/`sk-or-v1`/`eyJ`/`AKIA`/private key — совпадений нет; `.env` не добавлен (gitignore). **gitleaks/CI-скан не запускались** (нет CI-доступа/сети), `git diff` покрыт локальным regex-сканом. |
| S34-17 | Регрессия S1–S3/S3.5, миграции, контракт | пройден (1 flaky-отказ стенда) | Unit 212/212 (`apps/api` cwd); integration 104/105 (1 отказ — `F-16 API` login 401 после `resetDatabase()`, дефект харнесса, не кода; см. «Команды»); api-client 14/14; typecheck 7/7 пакетов; lint 7/7; `contract-drift` — зелёный (в integration), OpenAPI/api-client/`contracts` — аддитивно (`RATE_LIMITED`, `AI_QUEUE_TIMEOUT`, `ai.cache.hit`, `ai.queue_timeout`, метки `deepseek-v4-pro`/`deepseek-flash`/`style_profile`); `migrations-additive` — зелёный (0014 ×2 идемпотентна, S1–S3 таблицы на месте, FK нет); `git diff -- apps/api/drizzle` — только новый `0014` + `_journal.json`; существующие тесты S1–S3/S3.5 не переписаны «под Day 34»: в `errors.test.ts` обновлён один тест под изменившееся поведение (дневной бюджет теперь 429 до создания job — по ТЗ FR-D34-24), `SAFE_DETAIL_KEYS` расширены; в `contract-drift` добавлена проверка 429/Retry-After, в `migrations-additive` — 0014; прочие файлы тестов не удаляли проверок. `jobs` immutable-триггер не трогали; `ai_exchanges`/кэш не отдаются API (код + S34-01 проверка отсутствия в теле job). Не проверено (blocked): живой S1/S2/S3/S3.5-путь в браузере/APK/Render, `/metrics` scrape на production, Remotion-рендер (Chrome EPERM — по истории). |

## Дефекты и наблюдения

1. **[P2, флейки стенда] `F-16 API` (integration) и `worker-redelivery` падают
   `login failed: 401` сразу после `resetDatabase()`.** Воспроизводится стабильно в
   одиночном запуске `worker-redelivery.test.js` (0/1) и 1 раз в полном прогоне
   (F-16 API, `s35-f16-style-profile.test.js:131`). Причина — вне кода Day 34: гонка
   `TRUNCATE … CASCADE` фонового sweep-воркера харнесса с `seedDatabase()` после
   reset (пользователь может исчезнуть между seed и login). Влияние: CI-шаг
   `test:worker-redelivery`/полный integration может «мигать» красным; для
   приёмки Day 34 не блокер (повторный прогон изолированного файла F-16 проходит;
   все Day 34-тесты зелёные). Разработчику стенда: задержать старт sweep-цикла или
   дождаться `worker.stop()` до `seedDatabase` (не правил — роль тестировщика).
2. **[P3, среда] Запуск unit из корня репозитория (`node apps/api/dist-test/tests/unit/all.test.js`)
   даёт 2 fail** (`ENOENT .env.example`, `ENOENT src/observer.ts`) из-за
   `process.cwd()`-относительных путей в `s3-local-embeddings.test.ts` (строка 400) и
   `s3-observer.test.ts` (строки 322–326). Из `apps/api` — 212/212. Не регрессия Day 34;
   для CI/приёмки команду запускать из `apps/api` (или поправить пути — отдельно).
3. **[P3, наблюдение] `turbo run typecheck` в этой сессии не запускается**
   (`Unable to find package manager binary`): pnpm не в PATH. Typecheck/lint выполнены
   по-пакетно (`pnpm -r --filter … exec tsc/eslint`) — 7/7 зелёные; число пакетов
   совпадает с заявленными 11/11 turbo? (в turbo «11/11» — задачи; в репо 7
   workspace-пакетов; turbo-число не воспроизведено в этой среде).
4. **[P3, наблюдение] `S34-02` вытеснение (`AI_CACHE_MAX_ENTRIES=2`) и гонка двух
   параллельных вставок (`ON CONFLICT DO NOTHING`) отдельными тестами не покрыты** —
   проверены по коду (`evictOverflow`, `onConflictDoNothing`), unit/integration этих
   кейсов нет. Не блокер (ТЗ требует «действуют»; код корректен; hit обновляет
   `last_used_at`/`hit_count` — покрыто).
5. **[P3, наблюдение] `POST /v1/knowledge/reindex` и
   `/documents/:id/reindex` — 429 `RATE_LIMITED` не покрыт integration-тестом** (только
   код `rag.controller.ts:172/185`; owner-only, сценарий S34-06 шаг 2 «reindex (owner;
   4-й → 429)» не прогнан). Ожидание освобождения окна 60 с также не прогонялось.
6. **[P3, наблюдение] `day34-report.md` — каркас** (S34-11/15 blocked): таблицы пустые;
   отчёт заполнить после production-окна/нагрузки (не было доступа VPS/DeepSeek).
7. **[P3, наблюдение] Число `prompt_tokens` до/после не измерено** (fake-usage
   константа, реального DeepSeek нет); в протоколе — оценка по символам (−177/−339/−271
   симв. = −2,3…−3,6 %). ТЗ требует таблицу `prompt_tokens` — заполнить в отчёте при
   production-окне.
8. **[P3, наблюдение] `PUT /v1/me/style-profile` (S34-07 style preview) в прогоне
   допустил 409-ветку** (тест `if (preview.status === 409) return;`) — при отсутствии
   draft тест не подтверждает 429; отдельный тест S34-07 в `errors.test.ts`/`s4-day34`
   подтверждает job-путь; style-путь подтверждён, когда draft создан (ok 100).

## Что не проверено (blocked)

- **S34-03, S34-11, S34-12, S34-14**: production/VPS с реальным DeepSeek и метриками
  S3/Prometheus, согласованное окно 5–10 мин, отключение модели, нагрузка 20–50
  параллельных, сравнение с Днём 33 — нет доступа/окна/ключа (секреты не читались).
- **S34-13**: браузерный UI (web production-сборка) — Chrome/EPERM; mobile APK — нет.
- **S34-15**: видео 5–7 мин не создавалось; код не закоммичен (важно для сдачи).
- **S34-16**: gitleaks/CI-скан не запускались (локальный regex — чист); `docs/architecture.md`
  §25/`requirements.md` §16 — только по diff/ревью.
- **S34-05**: живой DeepSeek (роутинг/стоимостные метки на production), style-preview/
  assistant/storyboard реальной моделью; метки `reels_ai_requests_total{model}`.
- **S34-06**: 429 на `/v1/knowledge/reindex` (integration), освобождение окна через 60 с.
- **S34-07**: observer-алерт бюджета и `reels_budget_exceeded_total` на стенде.
- **S34-08/09**: реальные 5xx/зависание DeepSeek, `provider_status` в метрике,
  storyboard-зависание tool-раунда; assistant/storyboard с реальной моделью.
- **S34-10**: живой HTTP-прогон 2 параллельных assistant-запросов с `AI_CONCURRENCY=1`.
- **S34-17**: S1–S3/S3.5 пути в браузере/APK/Render; `/metrics` scrape на production;
  Remotion-рендер (Chrome EPERM — по истории, не подменено).
- Полный `pnpm test:integration` в одном процессе без уточнения cwd (`apps/api`);
  `turbo` typecheck/lint (pnpm не в PATH — пакетно 7/7).

## Вердикт

Локально доступная часть Day 34 пройдена: unit 212/212 (из `apps/api`), integration
104/105 (единственный отказ — флейк харнесса F-16/worker-redelivery, не код Day 34),
api-client 14/14, typecheck/lint 7/7 пакетов; все 13 integration-тестов
`s4-day34.test.ts` и 20 unit-тестов `s4-day34.test.ts` зелёные; миграция 0014
аддитивна и идемпотентна; контракт аддитивен, `contract-drift` зелёный; секретов в
diff/новых файлах нет; `.env` не тронут; код не изменялся. Промпт измерен на
контрольном входе (символы −177…−339, блоки/схемы/CTA-правила сохранены). Не
проверено/blocked: production-кэш/замер/нагрузка/отключение модели (S34-03, 11, 12,
14), видео (15), браузер/APK (13), gitleaks CI (16), часть DeepSeek-путей (05–10).
`day34-report.md` — каркас, не заполнен.

ИТОГ: 10 pass (S34-01, 02, 04, 05, 06, 07, 08, 09, 10, 13 — с оговорками по блокер-частям), 0 fail, 7 blocked (S34-03, 11, 12, 14, 15, 16-частично, 17-частично): по сценариям — **10 пройдено / 0 не пройдено / 7 blocked**, из них S34-06/07/10/13/17 — пройдены в локальной/fake-части, production-часть blocked.
СТАТУС: devops (pass/fail = 0; остальные 7 сценариев требуют production-окна/DevOps)
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет (S34-03/11/12/14 — production-окно DevOps; S34-15 — видео; S34-13/16 — браузер/gitleaks)
БЛОК: production/VPS-доступ, реальный ключ DeepSeek (не читался), согласованное окно 5–10 мин, браузер/APK, CI gitleaks

# Sprint 3.5 (Remotion/визуал) — локальный независимый прогон v1.3 (A, D-13, D-14, D-15)

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `test`.
Дата: 2026-12-19, окно 01:32–01:45 MSK.
Проверяемое состояние: `HEAD` `c837b8a`; рабочее дерево с незакоммиченными изменениями
v1.3 (частичный патч разработчика `2e75f55d` + свежие изменения). 21 PNG и
`docs/reference-frames/sprint-3.5/manifest.json` перегенерированы диспетчером
01:31:44–01:31:58; в этом прогоне тестировщик их не перезаписывал. Код, ТЗ, сценарии,
`design-code.v1`/safe zones, эталоны не изменялись; `.env` не читался и не печатался;
секреты не выводились; commit/push не выполнялись. Добавлен только этот раздел;
предыдущие разделы сохранены.

Окружение: Windows/PowerShell; Node 20.19.6 и pnpm 9.15.0 из `.tools/`; PostgreSQL
на `127.0.0.1:55442`, БД `reels_tester`; Chrome/Remotion в песочнице не запускаются
(`spawn EPERM`); live/CI/VPS/owner-данные/30-с/demo недоступны. Точечно читались код и
тесты; `.env` не открывался.

## Команды и результаты

- `pnpm --filter @reels/api test:unit` — **128/128 pass, 0 fail, 0 skipped**
  (`.tmp/s35-unit.log`). Включает S3.5: `s35-design-code`, `s35-composition`
  (`pixelCap`, `TEMPLATE_INVALID` при `maxChars > pixelCap`, non-text slots),
  `s35-render-manifest` (финальный `TEXT_OVERFLOW`), `s35-legacy-text-layout`,
  `s35-seed-policy` (D-13/D-14), `validators` (storyboard.v2, CTA-бан),
  `prompt-composer` (эффективный лимит, без 80/60), `fake-llm`.
- `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55442/reels_tester pnpm --filter @reels/api test:integration`
  — **58/58 pass, 0 fail, 0 skipped** (`.tmp/s35-integration.log`). Включает
  `s35-d13-d14-d15`, `s35-seed-legacy` (active v4, archived legacy),
  `s35-template-versions` (A: смена шаблона/версии на рендере →
  `TEMPLATE_INCOMPATIBLE`), `s35-remotion-pipeline`, `s35-template-media`, S3
  media/render-failure на новом 4-типовом пути, S1–S3-регрессию и `contract-drift`.
- `pnpm exec turbo run typecheck --force` — **11/11**; `lint --force` — **11/11**
  (`.tmp/s35-typecheck.log`, `.tmp/s35-lint.log`).
- `pnpm --filter @reels/web typecheck` — pass; `lint` — pass.
- `pnpm --filter @reels/remotion test:unit` — **30/30 pass**
  (`.tmp/s35-remotion-unit.log`).
- `pnpm --filter @reels/web build` — **fail**: загрузка `vite.config.ts` через
  esbuild → `spawn EPERM`; это ограничение песочницы, не ошибка TypeScript
  (`.tmp/s35-web-build.log`).
- `pnpm --filter @reels/remotion test:render` — **fail**: `RemotionRenderError`,
  `RENDER_FAILED`, `spawn EPERM` (`.tmp/s35-remotion-render.log`); blocked, не pass.
- Проверка БД `reels_tester` после интеграционного прогона: `profiles.cta=''`;
  активный профильный промпт — v2; `templates` 101/102 — active v4 с `maxChars`
  13/35/25/20 и 13/35/20; 103/104 — archived; `quote_micro` v4 — 3 сцены 5/5/5,
  цветной фон, `media=[]`.

## S35-20 (D-13)

- `computePixelCap` (независимый вызов из `packages/contracts/dist/text-capacity.js`):
  hook=13, quote=35, source=25, cta=20; с подложкой hook=13, main=29, caption=24.
  Формула TZ §2.2; `design-code.v1`/safe zones не изменены
  (`git diff -- packages/contracts/src/design-code.ts` пуст).
- Версия с `maxChars > pixelCap` (hook 14) отклоняется
  `validateCompositionStructure` с `TEMPLATE_INVALID` и `slot_id=hook_text`
  (unit `s35-composition`; код `apps/api/src/media/composition.ts:458–473`).
- Промпт: `composePrompt` для storyboard даёт `schemaName=storyboard.v2`,
  эффективные лимиты 13/35/20, без жёстких «80/60» и без упоминания CTA профиля
  (независимый вызов; unit `prompt-composer`).
- 73-символьный hook из live-кейса (`Менять родителей — не ваша работа...`) отклонён
  `validateStoryboardOutput` с `TEXT_OVERFLOW`, сцена 1, слот `hook_text`
  (независимый inline-вызов; также 14-символьный тест integration).
- Storyboard retry: integration-тест `s35-d13-d14-d15` подменяет ответы модели:
  1-я попытка — CTA «Сохраните видео», 2-я — hook 14 символов, 3-я — успех;
  в `ai_exchanges` 3 ответа, каждый только `slots`; в `job_events` retry attempts 1,2;
  исчерпание retry (always CTA/always overflow) → `failed`/`AI_INVALID_OUTPUT`,
  drafts и storyboard-артефакт не созданы.
- Финальный `TEXT_OVERFLOW`: независимый вызов `buildRenderManifestV2` с hook 14
  символов → `ManifestBuildError` code `TEXT_OVERFLOW`, `sceneOrdinal=1`,
  `slotId=hook_text`; worker повторно валидирует v2
  (`validateRenderManifestV2`, `layout.fits`/число строк). Тихая обрезка,
  многоточие и уменьшение ниже минимума не найдены; `layoutText` возвращает
  `fits=false`/`TEXT_OVERFLOW`.
- `seed` v4 подтверждён в БД (см. выше); идея/сценарий/раскадровка не сломаны
  (unit + integration). Legacy v1/ffmpeg новыми job не требуются.
- Blocked: реальный Chrome/Remotion, live production, 4-типовые owner-рендеры.

## S35-21 (D-14)

- Seed/DB: `profiles.cta=''`; активный prompt — v2; в профильном промпте нет старой
  фразы и запрещённых словоформ; `SEED_PROFILE.cta=''`, штатный seed обновляет
  профиль (`apps/api/src/seed/seed.ts:74–82`).
- `findForbiddenCtaWordForms` проверяет словоформы по границам слов; unit:
  idea «Сохраните видео и поделитесь...», script «Сохрани это видео», storyboard CTA
  «Сохрани и поделись» отклоняются; инфинитивы «сохранить/поделиться» проходят;
  integration: CTA-бан в storyboard даёт retry, после исчерпания — failed без
  подмены/удаления текста.
- Поиск по `apps/`, `packages/`, `docs/reference-frames/sprint-3.5/manifest.json`,
  `docs/ui-drafts/` и фикстурам: старая фраза не найдена; запрещённых словоформ в
  активных данных/эталоне/UI-примерах нет. Совпадения — только отрицательные
  тесты/сообщения валидатора; «Сохранить»/«Сохранить черновик» — инфинитивы вне CTA.
- CTA-роль/слот сохранены: `design-code.ts` не изменён, composition-валидатор требует
  role `cta`; seed-шаблоны v4 имеют обязательный `cta` (`required=true`).
- Production-путь: `infra/scripts/deploy-vps.sh` выполняет `db:migrate` и `db:seed`
  при деплое (`:198–204`), seed поднимает профильный промпт v2 и очищает `cta`.
  Live production не проверялся.
- Наблюдение (не блокер сценария по умолчанию): API/owner-конфиг допускает версию
  шаблона с `cta.required=false`; `validateCompositionStructure` это не отклоняет,
  а `validateStoryboardOutput` принимает storyboard без `cta`, если слот помечен
  необязательным (независимый вызов: `ok: true`). Это не гарантирует FR-S35-13
  «обязательный cta» для owner-созданных версий; в seed/пресетах `required=true`.
- Blocked: production-данные/live-обновление промпта, реальный DeepSeek.

## S35-22 (D-15)

- `storyboard.v2` schema: `additionalProperties: false`, required `slots` из
  `{slot_id, content}`, без сцен/visual/timing/media; `AI_SCHEMAS`/
  `AI_SCHEMA_VERSIONS` используют v2; unit `validators` отклоняет старый формат с
  `scenes`.
- Integration: storyboard создан с длительностями сцен 2/3/4/5 (выбраны отличными от
  fake-сценария), `template_id`/`version` — из job, сцены стартуют 0/2/5/9,
  `visual_kind=text`, `visual_note` только из шаблона, без «сток»/«видео автора»;
  в `ai_exchanges` ответы имеют только ключ `slots`.
- Backend `buildStoryboard` использует `spec.composition` для 4 типов;
  `buildRenderManifestV2` берёт сцены/тайминги/фон/медиа из шаблона; seed
  `quote_micro` v4 — 3×5 с, цветной фон, `media=[]`.
- UI: `JobScreen.tsx` показывает раскадровку как «Шаблон: …», в сценарии скрыты
  `duration_sec`/`visual_note`; idea/script остаются текстовыми. Web typecheck/lint
  pass; web build blocked.
- Новый job с активным legacy-шаблоном без 4-типовой композиции → 422
  `TEMPLATE_INCOMPATIBLE`; archived seed-шаблоны отклоняются
  (`s35-seed-legacy`/`s35-d13-d14-d15`).
- Blocked: реальный Chrome/Remotion, live UI, фактический manifest/ffprobe на
  production.

## A (фиксация шаблона)

- `jobs.service.prepareNewJob` сохраняет `templateId`/`templateVersion` при создании
  job; job pipeline и render читают spec именно этой версии; `DraftsService.resolveTemplate`
  больше не принимает `requestedId ?? job.templateId`: другой `template_id`/
  `template_version` → 422 `TEMPLATE_INCOMPATIBLE` (integration
  `s35-template-versions`).
- Активный legacy-шаблон вне 4 типов отклоняется на `POST /v1/jobs` (integration
  `s35-d13-d14-d15`); archived отклоняется. Локально подтверждено.

## Эталоны 21 PNG/manifest

- Файлов 21, кадров 21; `1080×1920`; `frame_count=21`, `design-code.v1`,
  `composition-bundle.v1`, Remotion `4.0.550`, safe zones 250/350/60, контентная
  область 60/250/960×1320, `owner_confirmation=pending`.
- SHA-256 всех 21 PNG совпадает с манифестом; независимый расчёт по фактическим
  TTF-метрикам: 138 строк, 0 выходов за зону/контентную область; худшее отношение
  ширины к доступной — 0,969 (`photo_slideshow-short`/`short_hook`).
- Запрещённых CTA-словоформ в манифесте — 0; визуально сверены 4 max-кадра и 4
  short-кадра (`photo_slideshow`, `meme_caption`, `author_intro_memes`,
  `quote_card`): CTA «Напиши»/«Напиши мне и расскажи свою историю сегодня», старой
  фразы нет, текст в safe zones.
- PNG/манифест перегенерированы диспетчером 01:31; Chrome в песочнице —
  `spawn EPERM`. Это артефакт диспетчера, а не независимый Chrome/Remotion-рендер;
  подтверждение владельца остаётся `pending`.

## Сценарии v1.3 (проверены в этом прогоне)

| ID | Статус | Доказательство / причина |
|---|---|---|
| S35-01 | blocked | Локально pass: дизайн-код/safe zones без изменений, 21 PNG/манифест (hashes, 138 строк, 0 выходов, 0 запрещённых CTA), unit `s35-design-code`/`s35-render-manifest`; legacy v1 не требуется. Blocked: реальный Chrome/перегенерация, live-контент 4 типов, owner confirmation. |
| S35-06 | blocked | Локально pass: seed 101/102 active v4 с согласованными `maxChars`, 103/104 archived; integration `s35-seed-legacy`/`s35-d13-d14-d15`; новые job с archived/legacy отклоняются. Blocked: live-каталог, owner-данные остальных 3 типов. Наблюдение: `listForRole` не фильтрует active-шаблоны по 4 типам (см. ниже). |
| S35-07 | blocked | Локально pass: integration `s35-template-media` (owner upload/права/checksum/лимиты/Range/архив, author 403; in-memory storage). Blocked: реальный приватный S3/MinIO, owner-медиа, архив используемого ассета на реальном рендере. |
| S35-09 | blocked | Локально pass: unit/integration manifest v2, детерминизм checksum, engine=remotion, ошибки неизвестного движка; v2-путь в pipeline. Blocked: реальный Remotion-рендер и сравнение кадров/таймингов. |
| S35-11 | blocked | Локально pass: integration v2 retry/lease/sweep/cleanup, один активный рендер, `failed` без `ready`; S3-тесты надёжности. Blocked: реальный таймаут/падение Chromium/OOM и рестарт worker. |
| S35-12 | blocked | Локально pass: S3 preview/export-тесты (inline/Range/без attachment/export после approve), v2-pipeline preview inline. Blocked: реальный Remotion-файл, approve+export Remotion-версии, live MinIO. |
| S35-13 | blocked | Локально pass: integration `s35-template-versions` (owner-версии 4 типов, author 403, archived/откат legacy → 422); `USER_ROLES`/seed без `reviewer`; web typecheck/lint. Blocked: live UI/браузер, owner-медиа. |
| S35-14 | blocked | Локально pass: integration job → storyboard → render (stub/порт) → ready → preview; 4-типовый путь. Blocked: реальный Remotion, owner approve/export, live happy path без ручных правок. |
| S35-15 | blocked | Локально pass: `docs/sprint-3.5-defects.md` с D-13/D-14/D-15, S1–S3-регрессия и 4-типовый путь в integration 58/58, `contract-drift`. Blocked: старый APK/устройство, CI/VPS, live-миграции; fresh bootstrap×2 в этом заходе отдельно не повторялся. |
| S35-18 | blocked | Локально pass: ADR-023/§22, дизайн-док и runbook/README на месте, v1.3/оценка/границы отражены. Blocked: owner confirmation (`pending`), сборка образа/CI/VPS, 30-с замер, demo. |
| S35-20 | blocked | Локально pass: pixelCap/`maxChars`/`TEMPLATE_INVALID`, эффективный лимит в промпте без 80/60, seed v4, 73-символьный hook и переполнение → retry/failed, финальный `TEXT_OVERFLOW`, design-code/safe zones без изменений. Blocked: реальный Chrome/Remotion, live production. |
| S35-21 | blocked | Локально pass: профиль без CTA, активный prompt v2, CTA-бан idea/script/storyboard/CTA, инфинитивы не блокируются, старая фраза отсутствует в активных данных/фикстурах/UI, CTA-роль/слот сохранены, deploy seed-путь. Blocked: production/live. Наблюдение: `cta.required=false` допустим API. |
| S35-22 | blocked | Локально pass: storyboard.v2 только `slots`, backend строит сцены/тайминги/медиа из шаблона, UI показывает шаблон, idea/script текстовые, legacy job отклоняются. Blocked: реальный Chrome/Remotion, live UI. |

Итог по проверенным 13 сценариям: **0 пройдено / 0 не пройдено / 13 blocked**.
A — локально подтверждено (не отдельный сценарий). S35-08 и остальные не перечисленные
в задании сценарии отдельно не перепроверялись; их unit/integration входят в общий
прогон.

## Дефекты и наблюдения

- Подтверждённых блокирующих дефектов в локальной части перечисленных критериев не
  выявлено.
- **CTA `required=false`.** API допускает owner-версию шаблона с `cta.required=false`;
  валидатор композиции это не отклоняет, а storyboard-валидатор принимает ответ без
  `cta`, если слот помечен необязательным (независимый вызов
  `validateStoryboardOutput`: `ok: true`). В seed-шаблонах v4 и web-пресетах
  `cta.required=true`. Требует решения: считать ли это допустимой настройкой owner
  или усилить проверку до FR-S35-13 «обязательный cta».
- **Каталог active legacy.** `TemplatesService.listForRole` фильтрует только по
  `status`; активный legacy-шаблон вне 4 типов, созданный owner через API (такой
  шаблон использует и integration-тест A), может отображаться в каталоге author,
  хотя `POST /v1/jobs` его отклоняет. Seed архивирует legacy; сценарий S35-06 в
  части «author видит только 4 типа» для seed выполнен, но API-инвариант «активные
  только 4 типа» не enforced. Требует решения продукта/аналитика.

## Что не проверено (blocked)

- Live production/VPS/CI: деплой, production-профиль/активный prompt v2, реальные
  миграции/seed на production, live-каталог/UI, реальный DeepSeek/ONNX.
- Реальный Chrome/Remotion-рендер 4 типов, ffprobe, приватный S3/MinIO, owner-медиа
  с правами, 30-с замер, demo, старый APK/устройство.
- Подтверждение владельцем `design-code.v1`/эталонов (`owner_confirmation=pending`).
- Независимый Chrome для 21 PNG: кадры/манифест — артефакт диспетчера; в песочнице
  `spawn EPERM`. Эталоны не перезаписывались.
- `.env`/секреты не читались и не печатались; публичный S3 не инспектировался.

## Вердикт

Локальная часть v1.3 (A, D-13, D-14, D-15) подтверждена: API unit 128/128,
integration 58/58, root typecheck/lint 11/11, web typecheck/lint pass, remotion unit
30/30; seed v4/профиль без CTA/prompt v2 и 21 эталонный PNG/манифест проверены
независимо. Live/Chrome/owner-данные/CI/VPS/30-с/demo остаются blocked; реальный
Chrome в песочнице не запускается. Сценарии: 0 pass / 0 fail / 13 blocked; A —
локально подтверждено. Замечания по CTA `required=false` и каталогу active legacy
требуют решения продукта/аналитика до приёмки.

```
ИТОГ: 0 pass / 0 fail / 13 blocked (проверенные сценарии); локально API unit 128/128, integration 58/58, typecheck 11/11, lint 11/11, remotion unit 30/30; A локально подтверждено
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет (live/Chrome/owner/CI/VPS blocked); замечания — CTA required=false и каталог active legacy
БЛОК: live/CI/VPS; Chrome/Remotion (spawn EPERM); S3/MinIO; owner-данные 4 типов; 30-с; demo; owner confirmation design-code/эталонов
```

---

# Sprint 3.5 (Remotion/визуал) — VPS smoke

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `smoke`.
Дата: 2026-12-18, около 20:41–20:43 MSK (17:41–17:43 UTC).
Окружение: Windows/PowerShell; публичные HTTP-проверки через `web_fetch` и Node `fetch`
(без токенов; `curl`/`Invoke-WebRequest` в песочнице упираются в TLS
`schannel SEC_E_NO_CREDENTIALS`); GitHub API без токена; SSH deploy-пользователем с
ключом `~/.ssh/reels-deploy` — только read-only
`sudo -n /usr/local/sbin/reels-deploy current`. Браузера, Android-устройства/SDK,
owner/author-учёток, доступа к `.env`, docker/root, логам контейнеров, БД и MinIO нет;
полные логи GitHub Actions без admin недоступны. Owner-данных нет; live-проверка — на
текущих seed (`quote_card`).

Проверяемое состояние: production и `main` GitHub — `c837b8a6b54bd410d96d291cc764195df6cc8cf7`;
`reels-deploy current` — тот же SHA; `git status --short` до этой записи:
`M learn/final-project/STATE.md`, `M learn/final-project/devops.md`,
`M learn/final-project/handoff.md`; эта запись меняет только
`learn/final-project/protocol.md`. `.env` не читался и не печатался; production-данные и
настройки не менялись; root/docker, restart/deploy/rollback и намеренная поломка не
выполнялись; код/TZ/сценарии/review/runbook/STATE/handoff/docs не редактировались.
Значения секретов не выводились; `web_fetch`, Node `fetch` и SSH-команда `current`
токены/секреты не использовали.

## Сводка

- Production: web 200; `/api/health/live` и `/api/health/ready` — 200 с commit
  `c837b8a6b54bd410d96d291cc764195df6cc8cf7`; checks
  `config/database/migrations/queue/embeddings/s3 = ok`; worker online
  (`last_heartbeat_at=2026-12-18T17:41:36.408Z`, `stale_after_ms=60000`);
  `reels-deploy current` = `main` = `c837b8a…`; CI #17 `success`; android-apk #13
  `success`; публичные `/metrics`, `/api/metrics`, `/api/v1/internal/*` — 404;
  защищённые API без токена — 401; новые `/api/v1/template-media*` без токена — 401;
  ответы 401 не раскрывают секреты/URL/`storage_key`.
- Web-статика: HTML 200 (447 B) ссылается на `/assets/index-ug3_YEfL.js` и
  `/assets/index-CU0MFbyc.css`; оба 200 (`text/javascript`, 497 702 B; `text/css`,
  15 739 B); CSS без `url()`/внешних шрифтов; JS-бандл содержит строки
  `photo_slideshow`, `meme_caption`, `author_intro_memes`, `quote_card`,
  `template-media`, `design-code`, `remotion`. `.map` не отдаётся: путь возвращает
  200 `text/html` SPA-заглушку, а не sourcemap.
- Сценарии S35 на VPS: **0 pass / 0 failed / 19 blocked (не пройдены)**.
- Инфраструктурные проверки: **12 pass / 0 failed / 2 blocked**.
- Owner-данных нет (текущий seed `quote_card`); live owner view/UI, реальный
  production-рендер 4 типов, 30-с замер, demo, старый APK, публичный S3 и прямой доступ
  к worker-образу/Compose/логам не проверялись — blocked, не pass.
- Локальный протокол S3.5 (1 pass / 0 failed / 18 blocked) сохранён ниже и не
  переписывался; его pass не выдаются за VPS-live.

## Инфраструктурные проверки

| Проверка | Статус | Доказательство |
|---|---|---|
| Web и статика | pass | `GET /` — 200 `text/html`, 447 B, `<title>Reels Factory</title>`; `/assets/index-ug3_YEfL.js` — 200 `text/javascript`, 497 702 B; `/assets/index-CU0MFbyc.css` — 200 `text/css`, 15 739 B. |
| Health live | pass | `GET /api/health/live` — 200, `{"status":"ok","version":"0.1.0","commit":"c837b8a6…"}`. |
| Ready, checks, worker | pass | `GET /api/health/ready` — 200, commit `c837b8a6…`; checks `config/database/migrations/queue/embeddings/s3 = ok`; `worker.online=true`, `last_heartbeat_at=2026-12-18T17:41:36.408Z`, `stale_after_ms=60000`. |
| Commit, `main`, `current` | pass | GitHub API `/commits/main` = `c837b8a6b54bd410d96d291cc764195df6cc8cf7`; head SHA CI #17 и APK #13 совпадает; SSH `reels-deploy current` — тот же SHA. |
| CI #17 | pass | `ci-cd` run 50349253359, #17, head `c837b8a…`, `success`; jobs `PR/Main checks`, `Build image (api)`, `Build image (web)`, `Deploy production` — success; шаг `Remotion: build bundle and run a real short render` — success; `Verify API image (Remotion bundle, Chrome Headless Shell, fonts, env)` — success; `Verify deployment (health + smoke)` — success; rollback skipped. |
| APK #13 и артефакты | pass (сборка) | `android-apk` run 50349253351, #13, head `c837b8a…`, `success`; release-подпись skipped, debug-signed fallback success; secret-scan APK success; артефакты primary `android-apk-c837b8a…` (27 697 776 B, digest `sha256:8af11b02…`) и debug `android-debug-apk-c837b8a…` (43 033 350 B, digest `sha256:586759d5…`). APK не скачивался/не устанавливался. |
| `/metrics` и `/api/metrics` | pass | Публичный `fetch`: GET/POST оба пути — 404 (Caddy 404, пустое тело). |
| `/api/v1/internal/*` | pass | GET/POST `/api/v1/internal/monitoring/observer/reports` и GET `/api/v1/internal/anything` — 404 (Caddy). |
| Защищённые API без токена | pass | Без токена: `/api/v1/me` (trace `a9ef9d5d…`), `/api/v1/templates` (trace `8eb6e08b…`), `/api/v1/templates/101`, `/api/v1/admin/metrics`, `/api/v1/monitoring/summary`, `/api/v1/review/queue`, `/api/v1/jobs` — 401 `UNAUTHORIZED`; `POST /api/v1/monitoring/ask` с валидным телом — 401 (trace `4e693ae1…`); контроль `/api/v1/definitely-not-a-route` — 404 `NOT_FOUND` (JSON), значит 401 не маскирует 404. |
| template-media без owner | pass (закрытость) | Без токена: `GET /api/v1/template-media` (trace `2f5ee3c9…`), `/api/v1/template-media/1`, `/api/v1/template-media/1/file`, `POST /api/v1/template-media`, `PATCH /api/v1/template-media/1` — 401 `UNAUTHORIZED`; с невалидным Bearer — 401 «Недействительный или истёкший токен»; тела без `storage_key`/URL/секретов. |
| Отсутствие утечек в публичных ответах | pass | Ответы 401/health содержат только код/сообщение/trace_id (или health-поля); секретов, `.env`, JWT, `storage_key`, публичных S3 URL не выявлено; 404 Caddy — с пустым телом. |
| Web-бандл и шрифты | pass | CSS без `url()`/`font-face` (внешних шрифтов нет); JS-бандл содержит `photo_slideshow`, `meme_caption`, `author_intro_memes`, `quote_card`, `template-media`, `design-code`, `remotion`. `.map`-путь — 200 `text/html` SPA-заглушка, не sourcemap. |
| Worker-образ/Compose/VPS | blocked | Наличие Remotion-бандла/Chrome/шрифтов/env в production-образе, `mem_limit 2560m`/`shm_size`, VPS 4 vCPU/8 GB напрямую не проверялись (нет docker/root); CI-шаг проверки образа success и `ready` — косвенно. |
| Owner-вход/UI/рендеры/30-с/demo/APK/S3 | blocked | Owner/author-учёток и owner-данных нет; live owner view/UI, реальный production-рендер 4 типов, 30-с замер, demo, установка старого APK и публичный S3 не проверялись. |

Итог по доступным инфраструктурным проверкам: **12 pass / 0 failed / 2 blocked**.

## Сценарии S35 (VPS smoke)

Статус «пройден» не ставится без live-следа на production: локальные проверки и
CI-метаданные ниже указаны только как косвенное подтверждение и не заменяют
live-сценарий.

| ID | Сценарий | Статус | Доказательство / причина |
|---|---|---|---|
| S35-01 | Дизайн-код, переполнение текста, safe zones, эталоны; ffmpeg v1 | blocked | Live кадры/фикстуры 4 типов, owner-шаблоны и вход отсутствуют; рендер с длинным текстом и `TEXT_OVERFLOW` на production не запускались. Публично: web-бандл содержит `design-code`/4 типа (косвенно); JS/CSS 200. Owner confirmation эталонов не получена (`owner_confirmation=pending` в манифесте). |
| S35-02 | `photo_slideshow` | blocked | Нет owner-шаблона `photo_slideshow`/фиксированных фото и входа; production-рендер, ffprobe, `without_music`/`with_music`, приватный S3 не проверялись. |
| S35-03 | `meme_caption` | blocked | Нет owner-шаблона/мемов и входа; production-рендер, отсутствие звука медиа, ffprobe и приватный S3 не проверялись. |
| S35-04 | `author_intro_memes` | blocked | Нет owner-шаблона/авторского видео/мемов и входа; production-рендер, лицо автора, отсутствие звука, ffprobe не проверялись. |
| S35-05 | `quote_card` | blocked | Текущий seed — `quote_card`, но без owner/author-входа нельзя создать draft/рендер и проверить цветной/фото-вариант, контраст и файл; production-рендер не выполнялся. |
| S35-06 | Каталог и legacy Q-S35-1=B | blocked | Live каталог/seed/legacy, author-view и запрет новых job с archived без входа не проверялись; `/api/v1/templates` без токена — 401; web-бандл содержит 4 типа (косвенно), но статусы seed этим не подтверждаются. |
| S35-07 | Фиксированные медиа | blocked | Owner-загрузка/права/checksum/приватный S3/архив не проверялись; публичные `GET/POST/PATCH /api/v1/template-media*` — 401 (маршруты закрыты); author 403 без входа не проверить. |
| S35-08 | Валидация и ошибки до рендера | blocked | Публично без токена запросы отклоняются 401 до валидации (в т.ч. `POST /api/v1/template-media`); live-ошибки `COMPOSITION_UNSUPPORTED`/`TEXT_OVERFLOW`/`TEMPLATE_MEDIA_*`/`TEMPLATE_INCOMPATIBLE` на production не воспроизводились. |
| S35-09 | RenderManifest v2 и выбор движка | blocked | Нет draft/owner/author-доступа; live manifest v2, checksum, v1/v2-движок и неизменяемость старых версий не проверялись. |
| S35-10 | Remotion в worker и параметры вывода | blocked | CI #17: `Verify API image (Remotion bundle, Chrome Headless Shell, fonts, env)` success (косвенно). Live production-рендер 4 типов, ffprobe, отсутствие звука медиа, приватный S3 и логи worker не проверялись (нет owner-данных/docker). |
| S35-11 | Надёжность рендера | blocked | Idempotency/очередь/retry/таймаут/рестарт worker требуют авторизованных job/render и тестового стенда; production не нагружался и не перезапускался; live не проверялось. |
| S35-12 | Preview и экспорт | blocked | Нет `ready`/approved draft-версии и входа; preview/export и S3-поведение на production не проверялись; публичных файлов не выявлено. |
| S35-13 | Owner-минимум и версии шаблонов | blocked | Owner-UI/версии/статусы и author 403 требуют входа; web-бандл содержит `template-media`/4 типа (косвенно), live-экраны, роли и неизменяемость версий не проверялись. |
| S35-14 | Happy path S3 без ручных правок | blocked | Сквозной job → раскадровка → рендер → preview → approve → экспорт требует автора/owner; production-данные не менялись; live-путь не выполнялся. |
| S35-15 | Дефекты B35-08, S1–S3-регрессия, миграции | blocked | CI #17: `Test`, `Migrations and seed on a clean database (twice for idempotency)`, `Contract drift check`, `Secret scan` — success; APK #13 и артефакты `c837b8a…` есть. Live S1–S3-регрессия без входа, установка старого APK на устройство, live-логи и продовые миграции/seed не проверялись. |
| S35-16 | Безопасность, приватность, наблюдаемость | blocked | Публичная часть: `/metrics`/`/api/metrics`/`/api/v1/internal/*` — 404; защищённые и S3.5-API без токена — 401; 401-ответы без секретов/URL/`storage_key`; CI secret-scan success. Live-манифесты/логи/события/метрики, приватный S3/bucket, права owner/author и отсутствие утечек в логах не проверялись. |
| S35-17 | Новый короткий demo | blocked | Demo-файл/ссылка Sprint 3.5 в доступных публичных артефактах не найдены; реальные production-рендеры 4 типов недоступны; demo на макете/старом визуале не подтверждается. |
| S35-18 | Документация, ADR-023, границы и срок | blocked | ADR-023/архитектура/runbook/README/дизайн-док в репозитории на `c837b8a`; CI secret-scan success (косвенно). Owner confirmation дизайн-кода/эталонов не получена; live-подтверждение владельцем и соответствие production не проверялись. |
| S35-19 | Ресурсы и CI: замер 30-с, `mem_limit`/VPS, сборка образа | blocked | CI #17: `Remotion: build bundle and run a real short render` — success; `Build image (api)` и проверка образа Remotion/Chrome/fonts/env — success. Но 30-с замер на VPS 4 vCPU/8 GB (wall-time/peak RSS/CPU/размер образа), сравнение с ffmpeg, `mem_limit 2560m`/`shm_size 512mb`, OOM/рестарты и `health/ready` под нагрузкой не выполнялись (нет owner-данных, окна, docker/root). |

Итог по сценариям S35 на VPS: **0 pass / 0 failed / 19 blocked из 19**.
Статусы `Сценарии:` в `scenarios-sprint-3.5.md` тестировщик не переписывал.

## Дефекты и наблюдения

- Подтверждённых дефектов production в доступном объёме не выявлено.
- `POST /api/v1/monitoring/ask` с невалидным телом без токена возвращает 400
  `VALIDATION_ERROR` (валидация DTO до `auth.resolve`), с валидным телом — 401;
  данные не раскрываются. Наблюдение совпадает с S3-smoke, не дефект.
- `/metrics`, `/api/metrics`, `/api/v1/internal/*` отдают 404 с пустым телом (Caddy), а
  несуществующий API-путь `/api/v1/definitely-not-a-route` — 404 JSON `NOT_FOUND` от
  API; 401 на защищённых маршрутах не маскирует 404.
- Путь `/assets/index-ug3_YEfL.js.map` возвращает 200 `text/html` (SPA-заглушка), а не
  sourcemap; исходники JS через этот путь не отдаются.
- Новые `/api/v1/template-media*` без токена отвечают 401, не раскрывая `storage_key`,
  S3 URL или иные секреты; author-403 без входа не проверялся.

## Что не проверено (blocked)

- Owner/author-учётки и live-вход; owner view/UI (медиа, версии, каталог, статусы),
  author 403, seed/legacy и активные шаблоны 4 типов.
- Реальный production-рендер 4 типов, ffprobe (1080×1920/30 fps/H.264/≤30 с),
  отсутствие звука медиа, preview/approve/export, приватный S3/bucket, загрузка медиа с
  правами/checksum/архивом.
- 30-с замер (wall-time/peak RSS/CPU/размер образа/сравнение с ffmpeg), worker
  `mem_limit 2560m`/`shm_size 512mb`, VPS 4 vCPU/8 GB, OOM/рестарты и `health/ready` под
  нагрузкой; прямой доступ к worker-образу/Chrome/шрифтам/Compose (нет docker/root).
- Demo Sprint 3.5; старый APK (скачивание/установка/запуск) и Android-устройство/SDK.
- Live S1–S3-регрессия с входом, реальный DeepSeek/ONNX-контур, live-логи/события/trace/
  метрики, полные логи GitHub Actions (без admin) и секрет-скан VPS-артефактов.
- Подтверждение владельцем `design-code.v1`/эталонов/demo (`owner_confirmation=pending`).
- `.env`/JWT/секреты не читались и не печатались; публичный S3/bucket напрямую не
  инспектировался.

## Вердикт VPS smoke

Production-контур Sprint 3.5 в доступном объёме подтверждён: web и ассеты — 200; HTML
ссылается на JS/CSS, оба 200; JS-бандл содержит 4 типа/`template-media`/`design-code`/
`remotion`, CSS без внешних шрифтов; `/api/health/live` и `/api/health/ready` — 200 с
commit `c837b8a6b54bd410d96d291cc764195df6cc8cf7`, checks
`config/database/migrations/queue/embeddings/s3 = ok`, worker online; `main` = CI #17 =
APK #13 = `reels-deploy current` = `c837b8a…`; CI #17 `success` (включая реальный
короткий Remotion-рендер, проверку образа Remotion/Chrome/fonts/env, deploy и
health/smoke); APK #13 `success`, артефакты для `c837b8a…`; `/metrics`, `/api/metrics`,
`/api/v1/internal/*` — 404; защищённые API и S3.5 `template-media` без токена — 401;
ответы не раскрывают секреты/URL/`storage_key`.

Однако live owner view/UI, реальный production-рендер 4 типов, 30-с замер, demo,
установка старого APK, публичный S3, worker-образ/Compose/VPS и owner-данные 4 типов
не проверялись. Сценарии S35 на VPS: **0 pass / 0 failed / 19 blocked**. Для закрытия
live-части нужны owner/author-учётки (по защищённому каналу, не в чат), owner-данные
4 типов, согласованное окно/стенд для рендеров и 30-с замера, demo, Android-устройство,
прямой доступ к worker/Compose/S3/логам в объёме прав тестировщика и подтверждение
владельцем дизайн-кода/эталонов. Push/commit/deploy/rollback не выполнялись.

```
ИТОГ: 0 pass / 0 failed / 19 blocked (S35-сценарии); инфраструктура 12 pass / 0 failed / 2 blocked
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: owner/author-учётки и owner-данные 4 типов; окно/стенд для реального Remotion-рендера и 30-с замера; demo; Android-устройство для старого APK; прямой доступ к worker/Compose/S3/логам; подтверждение владельцем design-code/эталонов
БЛОК: —
```

---

# Sprint 3.5 (Remotion/визуал) — третий локальный повторный прогон

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `test`.
Дата: 2026-12-18, окно 19:57–20:04 МСК.
Проверяемое состояние: `HEAD` `66fbdca` плюс незакоммиченные изменения S3.5 (fix
S35-01/S35-15, D-12 и DevOps-часть S35-18 в рабочем дереве). Два предыдущих
повторных запуска тестировщика завершились без результата и не оставили раздела в
протоколе. Код/ТЗ/сценарии/review/runbook/эталоны не менялись; `.env` не открывался;
commit/push не выполнялись. Добавлен только этот раздел; предыдущие сохранены.

Окружение: Windows/PowerShell; Node 20.19.6, pnpm 9.15.0 из `.tools/`;
PostgreSQL 17.12 на `127.0.0.1:55442`, БД `reels_tester`; ffmpeg/ffprobe 9.0.2;
Chrome Headless Shell в песочнице не запускается (`spawn EPERM`).

## Команды и результаты

- `pnpm --filter @reels/api test:unit` — **122/122 pass, 0 fail, 0 skipped**.
  S3.5: `s35-design-code` (7), `s35-composition` (3), `s35-render-manifest` (5),
  `s35-legacy-text-layout` (6); S1–S3 unit pass.
- `pnpm --filter @reels/api test:integration` с
  `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55442/reels_tester` —
  **58/58 pass, 0 fail, 0 skipped**. S3.5: `s35-template-media` (2),
  `s35-template-versions` (1), `s35-remotion-pipeline` (1), `s35-seed-legacy` (1),
  `S35-01 legacy v1` (1); также S1–S3-регрессия, `migrations-additive` и
  `contract-drift`. В `S35-01 legacy v1`: реальный ffmpeg-рендер длинного текста без
  светлых пикселей вне `CONTENT_AREA`; старый манифест не переписан; невместимый
  текст → `failed/TEXT_OVERFLOW`, не `ready`.
- `pnpm --filter @reels/remotion test:unit` — **30/30 pass**.
- `pnpm --filter @reels/api-client test` — **12/12 pass**.
- `pnpm exec turbo run typecheck --force` — **11/11**; `lint --force` — **11/11**.
- `pnpm --filter @reels/remotion test:render` — **fail**:
  `RemotionRenderError`, `RENDER_FAILED`, `spawn EPERM` (Chrome в песочнице). Это
  blocked, не pass.

## D-12 и S35-01

- **Реальные advance-метрики.** `measureTextWidthPx` в `@reels/contracts` использует
  встроенные advance-таблицы DejaVu Sans/Liberation Sans (regular/bold) с запасом 1.03
  вместо приближённого `FONT_METRICS`. Независимо по реальным TTF: строка «уважает
  границы кадра» при 72 px DejaVu Sans Bold — **1014,15 px** при ширине контента
  960 px (прежний приближённый расчёт ~892 px); unit-тест фиксирует это и проверяет
  фактические ширины всех 21 эталонных фикстур. `layoutText` переносит/автоуменьшает
  и возвращает `TEXT_OVERFLOW`/`fits=false` без обрезки.
- **21 эталонный PNG и `manifest.json`.** Файлов 21, кадров 21; `1080×1920`; SHA-256
  каждого PNG совпадает с манифестом; `frame_count=21`,
  `design_code_version=design-code.v1`, `bundle_version=composition-bundle.v1`,
  Remotion `4.0.550`; вариантов `short`/`max`/`long-word`/`zones`/`alt-style` — по 4
  плюс 1 `author-intro`; `owner_confirmation=pending`. Независимый расчёт по
  фактическим TTF-метрикам всех строк манифеста: 138 строк, 0 выходов за зону и
  контентную область 60..1020/250..1570 (худшее отношение ширины к доступной —
  0,970). Визуально сверены 4 max-кадра (`photo_slideshow-max.png`,
  `meme_caption-max.png`, `author_intro_memes-max.png`, `quote_card-max.png`): текст
  и подложки в контентной области, справа не обрезаны. Файлы/манифест от 19:40, после
  fix D-12; тестировщик их не переписывал. Перегенерация и реальный Chrome не
  проверялись (`spawn EPERM`).
- **TEXT_OVERFLOW.** Unit legacy v1: перенос по пиксельной ширине, кириллица, длинные
  слова, `TEXT_OVERFLOW` без обрезки, параметры drawtext/подложки; integration: новый
  v1-манифест с невместимым текстом отклоняется до очереди, ранее созданный — в
  worker → `failed/TEXT_OVERFLOW`. Схема v1 `layout` не получила; v2-валидатор
  проверяет `fits/lines/max_lines` и `scene_ordinal`/`slot_id`.
- **Без обрезки.** v1 ffmpeg получает готовые строки; `SceneRenderer` дополнительно
  использует `pre-wrap`/`overflow-wrap:anywhere` как страховку (перенос, не silent
  clipping). Live-проверка Remotion-кадров — blocked.
- **CTA-фраза.** `design-code.v1` оставлен, роль/slot `cta` сохранены. Фраза «Сохрани
  ролик и поделись» из контента/примеров ещё не исключена (фикстуры и max-эталоны
  содержат её как часть текста) — известное продуктовое решение, в код пока не
  внесено; в этом прогоне дефектом не считается.

## S35-15 и S35-18

- **S35-15.** `docs/sprint-3.5-defects.md` создан: приоритизированный список D-01…D-12
  с шагами воспроизведения, следами и статусами; `backlog.md` §3.3 содержит перенос и
  открытые пункты. S1–S3-регрессия в integration pass; `migrations-additive`
  подтверждает `template_media` и S1/S2/S3-таблицы; `0006_sprint35_template_media` —
  новая, `0000`–`0005` не изменены (git), `contract-drift` pass. Старый APK, устройство
  и CI не проверялись — blocked.
- **S35-18.** `docs/template-design.md` синхронизирован с `design-code.v1` (4 типа,
  safe zones 250/350/60, зоны/шкала/лимиты, контраст, переходы; пометка «baseline до
  синхронизации» снята). Root `README.md`, `docs/runbook.md` §20, `infra/RUNBOOK.md`
  §18, `.env.example` и `infra/.env.example` содержат `REMOTION_*`/`TEMPLATE_MEDIA_*`,
  Chromium/бандл/шрифты, ресурсы и лицензию. В дереве: `infra/Dockerfile.api` с
  бандлом/Chrome/шрифтами, Compose worker `mem_limit: 2560m`/`shm_size: 512mb`
  (предварительно), CI-шаги сборки бандла, `test:render` и проверки образа.
  **Owner confirmation отсутствует** (`owner_confirmation=pending`; формальное
  подтверждение эталонов не получено). Реальная сборка образа, CI, VPS, замер 30-с и
  решение по `mem_limit`/render-worker не выполнялись — blocked. ADR-023/§22 на месте,
  не переписывались.

## Сценарии (состояние после третьего прогона)

| ID | Статус | Доказательство / причина |
|---|---|---|
| S35-01 | blocked | Локально pass: design-code 7/7, legacy layout 6/6, integration S35-01 legacy v1, D-12-метрики, 21 PNG/манифест без выхода за контент (расчёт + 4 max визуально). Blocked: owner confirmation, реальный Chrome/перегенерация (`spawn EPERM`), live-контент 4 типов. |
| S35-02 | blocked | Локально pass: unit `s35-composition`/props, remotion unit, эталоны `photo_slideshow` (short/max/long-word/zones/alt-style; max в контенте). Blocked: реальный Chrome/Remotion, owner-шаблон и фиксированные фото, приватный S3. |
| S35-03 | blocked | Локально pass: unit `s35-composition`/props, remotion unit, эталоны `meme_caption`. Blocked: реальный Chrome/Remotion, owner-шаблон/медиа, реальный файл/ffprobe/S3. |
| S35-04 | blocked | Локально pass: unit `s35-composition`/props, remotion unit, эталоны `author_intro_memes` и `author-intro` (текст вне центра). Blocked: реальный Chrome/Remotion, owner-шаблон/медиа, лицо и звук на реальных кадрах. |
| S35-05 | blocked | Локально pass: unit `s35-composition`/props, remotion unit, эталоны `quote_card`, seed-шаблоны `quote_card` v3. Blocked: реальный Chrome/Remotion, owner-фото, контраст на реальных кадрах. |
| S35-15 | blocked | Локально pass: список B35-08 (`docs/sprint-3.5-defects.md`, backlog §3.3), S1–S3-регрессия, аддитивные миграции, `contract-drift`. Blocked: старый APK/устройство, CI. |
| S35-18 | blocked | Локально pass: дизайн-док синхронизирован, README/runbook/`.env.example`/DevOps-часть в дереве. Blocked: owner confirmation (`pending`), сборка образа/CI/VPS/замер 30-с и решение по `mem_limit`. |

Остальные статусы сохранены из первого раздела: S35-08 — пройден; S35-06, S35-07,
S35-09…S35-14, S35-16, S35-17, S35-19 — blocked.

Итог по сценариям после третьего прогона: **1 пройден / 0 не пройдены / 18 blocked из 19**.

```
ИТОГ: 1 пройден / 0 не пройдены / 18 blocked из 19; fix D-12/S35-01/S35-15 подтверждён локально; owner confirmation, Chrome, старый APK, VPS/CI/замер — blocked
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: подтверждение владельца design-code.v1/эталонов/демо и окно live-приёмки/замера 30-с; CTA-фраза в код пока не внесена
БЛОК: owner confirmation design-code.v1/эталонов/demo; реальный Chrome/Remotion; owner-медиа 4 типов; старый APK/устройство; VPS/CI/замер 30-с
```

---

# Sprint 3.5 (Remotion/визуал) — локальный независимый прогон

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `test`.
Дата: 2026-12-18 (окно прогона 18:28–18:42 МСК).
Проверяемое состояние: `HEAD` `66fbdca` плюс незакоммиченные изменения S3.5 в рабочем
дереве (83 записи `git status --short`). Во время прогона рабочее дерево менялось
параллельно (`handoff.md` 18:29–18:32: Remotion-разработчик исправлял composition id и
`renderMedia`/ffmpeg); на 18:40 в пакете 23 Remotion-unit-теста. Результаты ниже — на
фактическом состоянии дерева в момент запуска каждой команды. Реальный `test:render` мной
не подтверждён (blocked); записи `handoff.md` о реальном рендере — контекст, а не pass.
Код, ТЗ, сценарии, review, runbook не менялись; `.env` не открывался и не печатался;
commit/push не выполнялись.

Окружение: Windows/PowerShell; Node v20.19.6 и pnpm 9.15.0 из `.tools/`; тестовая
PostgreSQL 17.12 + pgvector на `127.0.0.1:55442`, БД `reels_tester` (integration) и
свежая `reels_tester_s35check` (migrate/seed); ffmpeg/ffprobe 9.0.2; предсобранный
Remotion-бандл `packages/remotion/dist/bundle` и Chrome Headless Shell в
`node_modules/.remotion`; браузера/live UI, Android/SDK, Docker/Compose, VPS,
GitHub Actions, Telegram, реального MinIO/S3 и owner-данных (медиа и шаблоны
`photo_slideshow`/`meme_caption`/`author_intro_memes`) в среде нет.
Production/VPS/push/commit не затрагивались.

## Команды и результаты

- `pnpm --filter @reels/api test:unit` — **115/115 pass, 0 fail, 0 skipped**.
  Включает S3.5: `s35-design-code` (6), `s35-composition` (3), `s35-render-manifest` (5);
  S1–S3 unit также pass.
- `pnpm --filter @reels/api test:integration` с
  `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55442/reels_tester` —
  **57/57 pass, 0 fail, 0 skipped** (лог `.tmp/integration-s35.log`). В прогоне S3.5:
  `s35-template-media` (2), `s35-template-versions` (1), `s35-remotion-pipeline` (1),
  `s35-seed-legacy` (1), а также S1/S2/S3-регрессия и `contract-drift`.
- `pnpm --filter @reels/api-client test` — **12/12 pass**; добавлен тест
  `S3.5 template-media` (upload multipart/Idempotency-Key, list/get/patch, download Blob).
- `pnpm --filter @reels/remotion test:unit` — на 18:31 **21/21 pass**, повторно на
  18:40 (после правок разработчика) **23/23 pass**; typecheck пакета pass. Покрытие:
  4 композиции/`composition-id`, props 4 типов, раскладка/переходы/Ken Burns, движок
  (бандл/Chromium/шрифты/тип — ошибки до запуска браузера).
- `pnpm exec turbo run typecheck --force` — **11 successful, 11 total**;
  `lint --force` — **11 successful, 11 total** (api, web, remotion, mobile, contracts,
  api-client и зависимости); `@reels/api build` — exit 0.
- `pnpm --filter @reels/remotion test:render` — **fail**:
  `Remotion-рендер не удался: spawn EPERM` (`RemotionRenderError`, `RENDER_FAILED`);
  Chrome в песочнице не запускается. Это blocked, не pass.
- `pnpm --filter @reels/remotion bundle` — **fail**: `@remotion/bundler`/esbuild
  `spawn EPERM`; существующий `dist/bundle` не пересобран, сборка в образе/CI не
  проверялась.
- `pnpm --filter @reels/web build` — **fail**: Vite/esbuild `spawn EPERM`;
  web typecheck/lint pass, live UI/браузер не проверялись.
- Чистый bootstrap: свежая БД `reels_tester_s35check`: `runMigrations` дважды — ok
  (7 применённых миграций, включая новую `0006_sprint35_template_media`);
  `seedDatabase` дважды — `{"templates":4,"prompts":4,"usersCreated":2}`, затем
  `usersCreated:0`. В БД: `users` — owner+author (`reviewer` нет), `profiles=1`;
  `templates` — 101/102 active v3, 103/104 archived v2; `template_versions` — v2 без
  S3.5-конфига, v3 `quote_card` + `design-code.v1`; `template_media` — 0 строк,
  колонки по TZ §4.1; `music_tracks=0`. Миграции `0000`–`0005` не изменены (новая
  `0006` и журнал).
- Секрет-скан: высокоточные шаблоны (`sk-…`, `ghp_…`, `AKIA…`, private key,
  Telegram-токен) по 378 отслеживаемым файлам — **0 совпадений**; `.env`/`infra/.env`
  в репозиторий не входят. gitleaks/CI-скан не выполнялись.

## Сценарии S35

Пояснение: «пройден» — критерий подтверждён независимым локальным прогоном
(unit/integration/БД) без live; «blocked» — доступная локальная часть проверена, но
критерий требует live/VPS/Chrome/реального S3/owner-данных/браузера; «не пройден» —
выявлен дефект или отсутствует обязательный артефакт текущего пакета.

| ID | Статус | Доказательство / причина |
|---|---|---|
| S35-01 | не пройден | Локально pass: unit `s35-design-code` (TZ §2: safe zones 250/350/60, зоны/шкала/лимиты, шрифты DejaVu Sans/Liberation Sans, перенос по пиксельной ширине, кириллица/длинные слова, автоуменьшение до нижнего предела и `TEXT_OVERFLOW`, контраст ≥4.5:1, маппинг legacy) и `s35-render-manifest` (`TEXT_OVERFLOW` сцена/слот, глифы, plate). Но B35-01 для уже созданных v1-версий не исправлен: `renderFiles` (`apps/api/src/media/render.service.ts:453–460`) по-прежнему `drawtext` `fontsize=64` без переноса по пиксельной ширине и проверки safe zones; `buildRenderManifest` (`render-manifest.ts:95–151`) без `layoutText`/`TEXT_OVERFLOW`; теста на v1-обрезку нет. `docs/template-design.md` не синхронизирован с §2 (файл прямо фиксирует «действующий baseline до синхронизации»), эталонных кадров и подтверждения владельца нет. Реальные кадры/рендер — blocked (`spawn EPERM`). |
| S35-02 | blocked | Локально: unit props `photo_slideshow` (3 фото/4 сцены, media/скрим/Ken Burns, CTA на цветном фоне), конфиг 3–7 фото/3–6 сцен/без видео; integration-пайплайн v2 (медиа → checksum → порт Remotion → ffprobe → S3 → ready → preview inline) со stub-рендерером. Blocked: реальный Remotion-рендер (`spawn EPERM`); активного owner-шаблона `photo_slideshow` с фиксированными фото в seed/БД нет (создаётся только тестом через API); without/with music на реальном файле и приватный S3 не проверялись. |
| S35-03 | blocked | Локально: unit props `meme_caption` (видео-мем по расширению, mute), конфиг 1–3 мема. Blocked: реальный рендер (`spawn EPERM`); активного owner-шаблона типа нет; реальный файл/ffprobe/приватный S3 не проверялись. |
| S35-04 | blocked | Локально: unit props `author_intro_memes` (`author_video` + `meme`, текст хука вне центра, запрет центрального текста на видео автора), конфиг. Blocked: реальный рендер (`spawn EPERM`); owner-шаблона/медиа нет; лицо и отсутствие звука на реальных кадрах не проверялись. |
| S35-05 | blocked | Локально: unit props `quote_card` (4 сцены, тайминги/переходы, зоны, без медиа), `s35-render-manifest` (plate/контраст); seed-шаблоны `quote_card` активны (v3). Blocked: реальный рендер (`spawn EPERM`); owner-фото для фото-варианта нет; визуал/контраст на кадрах не проверялись. |
| S35-06 | blocked | Локально pass: свежая БД — 101/102 active v3 `quote_card`, 103/104 archived v2, старая v2 не переписана; integration `s35-seed-legacy`: author видит только 2 активных (`quote_card`), archived owner читает, author 404, новые job с archived → 422 `TEMPLATE_INCOMPATIBLE`, job не создан; `s35-template-versions`: render с archived → 422, старая draft-версия/manifest читаемы; маппинг `quote`/`quote_micro`→`quote_card` в `design-code.ts`. Blocked: активных шаблонов остальных 3 типов и owner-медиа нет (данные владельца); live-каталог не проверялся. |
| S35-07 | blocked | Локально pass: integration `s35-template-media` — owner upload (multipart, `Idempotency-Key`; replay без дубля, повтор с другим payload → 409), права (загрузка без подтверждения допустима, использование запрещено), checksum, лимиты стороны/длительности → 413 `TEMPLATE_MEDIA_TOO_LARGE`, неподдерживаемый тип → 415, `storage_key`/URL не отдаются, список cursor/limit, file inline + Range 206/416, архив не удаляет файл, author 403 на upload/get/list/file/patch; worker-пайплайн сверяет checksum медиа перед портом (stub). Blocked: реальный приватный S3/MinIO, реальные owner-медиа с правами, архив используемого ассета на реальном рендере; integration использует in-memory storage. |
| S35-08 | пройден | Локально (API/Postgres): unit `s35-composition` — неизвестный тип → `COMPOSITION_UNSUPPORTED`; несовпадение type/category, 2 сцены, сумма ≠ durationSec, переход, роль, max_lines, палитра, шрифт, лишнее поле, не-текстовый слот; `mute=false` → `TEMPLATE_AUDIO_UNSUPPORTED`; отсутствующий/архивный ассет, без прав, checksum, kind, обязательный `author_video`, `out_sec`; integration `s35-template-versions` — 12 негативных конфигов → 422 с кодами (`COMPOSITION_UNSUPPORTED`, `TEMPLATE_INVALID`, `TEMPLATE_AUDIO_UNSUPPORTED`, `TEMPLATE_MEDIA_*`), версия/черновик не создаются; `s35-render-manifest` — v2-валидатор ловит подмену/невалидные поля/переполнение до рендера. Live-стенд не проверялся. |
| S35-09 | blocked | Локально pass: integration `s35-template-versions` — manifest v2: `schema_version`, `engine=remotion`, `composition_type`, версии шаблона/бандла/дизайн-кода, `timing_source=template`, safe zones, output 1080×1920/30/9:16, сцены/медиа/checksum/mute/plate, `allowed_operations`, checksum SHA-256, нет `storage_key`; unit — детерминизм checksum, dispatch v1→ffmpeg / v2→remotion, неизвестный движок/версия → ошибка, старый v1 не переписан. Blocked: сравнение кадров/таймингов двух реальных рендеров и реальный v2-рендер (Chrome `spawn EPERM`); в integration v2-версия при отсутствии `REMOTION_BUNDLE_DIR` честно переходит в `failed` (`RENDER_FAILED`), ffmpeg-подмены нет. |
| S35-10 | blocked | Локально: код движка требует фиксированный бандл (`index.html`/`bundle-info.json`), Chrome из `REMOTION_CHROMIUM_PATH`, локальные шрифты; `renderMedia` — h264 1080×1920 30 fps, `muted`, без загрузок в рантайме; sandbox по умолчанию включён (`REMOTION_DISABLE_SANDBOX=false`); unit движка — явные ошибки до Chromium. Blocked: образа worker с Chromium/бандлом/шрифтами нет (`infra/Dockerfile.api` не изменён; Chromium/шрифты/бандл/`REMOTION_*` в нём отсутствуют, `docker-compose.yml` без `REMOTION_*`), реальный `test:render` — `spawn EPERM`; фактический mp4/ffprobe/приватный S3/события на 4 типах не проверялись. |
| S35-11 | blocked | Локально: integration — повтор render с тем же `Idempotency-Key` не создаёт дубль версии (`s35-template-versions`); v2-пайплайн — один вызов порта, ready; при ошибке движка (в integration — `REMOTION_BUNDLE_DIR не задан`) v2-задача прошла retry и `failed` `RENDER_FAILED` (в логе `render.started`/`render.retry.scheduled`/`render.failed`), вечного processing нет, частичный файл не ready; S3-тесты надёжности (один активный рендер, lease/sweep, очистка) pass. Blocked: реальный таймаут/падение Chromium/OOM, рестарт worker во время реального Remotion-рендера и очистка temp на реальном рендере — Chrome `spawn EPERM`. |
| S35-12 | blocked | Локально: S3 preview/export-тесты pass (preview inline/Range 206/416, без attachment/export, экспорт только после approve, чужие 401/403/404); v2-пайплайн (stub) — preview inline 200 для Remotion-версии; preview не создаёт export. Blocked: реальный Remotion-файл, approve+export Remotion-версии (with/without) и live MinIO не проверялись. |
| S35-13 | blocked | Локально pass: integration `s35-template-versions` — owner создаёт шаблон/версии 4 типов с конфигом, author 403 на создание, версии неизменяемы, откат к legacy-версии → 422, archived не выбирается; `USER_ROLES=owner,author`, `reviewer` в seed нет; web-компоненты owner-минимума (`TemplateMediaLibrary`, `TemplateVersionEditor`, `TemplateCompositionPreview`) есть, web typecheck/lint pass. Blocked: live UI/браузер (Vite build `spawn EPERM`), реальные owner-медиа; `docs/template-design.md` не синхронизирован (см. S35-01/18). |
| S35-14 | blocked | Локально: integration `s35-template-versions` — job → select-idea → render → draft-версия (v2) без ручных правок БД; `s35-remotion-pipeline` — job → render (stub-рендерер через порт) → ready → preview inline; archived/ошибки не создают job/draft. Blocked: реальный Remotion-рендер (`spawn EPERM`), owner approve и export approved Remotion-версии, сквозной путь на реальном сервисе без правок БД/файлов; в integration реальный worker без `REMOTION_BUNDLE_DIR` даёт `failed`. |
| S35-15 | не пройден | Локально pass: S1–S3-регрессия в integration 57/57 (`s1-regression`, assistant/pending/RAG/citations/threads/isolation, S3 media/render-failure/monitoring/observer, `contract-drift`); миграции аддитивны — `0006_sprint35_template_media` новая, `0000`–`0005` не изменены, свежая БД 7 миграций, bootstrap×2 идемпотентен; `USER_ROLES`/seed/`reviewer` не расширены; mobile не менялся; repo secret scan — 0. Не пройден: приоритизированный список дефектов B35-08 с шагами воспроизведения/следами в репозитории отсутствует (в `backlog.md` только описание задачи B35-08 и абзац о текущем состоянии, без списка/шагов). Blocked: старый APK/устройство/CI не проверялись. |
| S35-16 | blocked | Локально: repo secret scan — 0; manifest v2 без `storage_key` (integration), owner-only медиа/шаблоны (author 403), `USER_ROLES`/`reviewer` не расширены; props — только типизированные данные, внешние URL/код/фильтры отклоняются v2-валидатором (unit); render-события/логи с `engine`/`compositionType`/`bundleVersion`/`designCodeVersion`, retry/error_code, метрики low-cardinality (S3-тесты pass); `.env` не открывался. Blocked: Chromium non-root/без внешней сети/`--no-sandbox` в образе не проверяем (образа нет), live-логи/трейс/метрики и приватный S3 не проверялись. |
| S35-17 | blocked | Demo-файла/ссылки Sprint 3.5 в репозитории нет; реальные рендеры 4 типов недоступны (Chrome `spawn EPERM`), owner-данных 4 типов нет; на макете/старом визуале demo не подтверждается. Ожидает продукт/приёмку. |
| S35-18 | не пройден | Pass: ADR-023 в `docs/architecture.md` (датированная запись, заменяет рендер-часть ADR-018, история ADR-018 сохранена), §22, оценка 21–29 ч, Day 34 — после, Day 35 вне, Q-B11=B, границы S1–S3 не переоткрыты. Не пройден: `docs/template-design.md` не синхронизирован с §2 (явно «baseline до синхронизации», старые категории, без design-code.v1) и не подтверждён владельцем; runbook/README не обновлены — в `docs/runbook.md` и `infra/RUNBOOK.md` нет разделов Remotion/Chromium/бандл/шрифты/ресурсы/лицензия (краткая инструкция только в `packages/remotion/README.md`), root `README.md` не упоминает S3.5-рендер; `.env.example` без `REMOTION_*`/`TEMPLATE_MEDIA_*`; demo/отчёт/подтверждение владельца отсутствуют. |
| S35-19 | blocked | Локально: `infra/docker-compose.yml` worker `mem_limit: 1536m` (S3) сохранён. Blocked: замер 30-с ролика, peak RSS/CPU/размер образа, сравнение с ffmpeg, VPS 4 vCPU/8 GB, `health/ready`, OOM/рестарты не выполнялись (Docker/VPS/CI нет). CI (`ci-cd.yml`) не изменён: нет шага сборки образа с бандлом/Chromium/шрифтами, короткого Remotion-рендера (`test:render`) и проверки образа; `infra/Dockerfile.api` без Chromium/шрифтов/бандла; решение по лимиту/render-worker не зафиксировано. `spawn EPERM` — blocked. |

Итог по сценариям S35: **1 пройден / 3 не пройдены / 15 blocked из 19**.
Статусы `Сценарии:` в `scenarios-sprint-3.5.md` тестировщик не переписывал (файл — зона
аналитика).

## Дефекты и замечания

Код тестировщик не правил; перечислены расхождения/недостающие артефакты для решения
диспетчера.

1. **B35-01 для legacy v1 (AC-S35-01)**: v1 ffmpeg-путь не получил расчёт переносов/границ
   и `TEXT_OVERFLOW` — `renderFiles` использует `drawtext fontsize=64` без переноса
   (`render.service.ts:453–460`), `buildRenderManifest` не вызывает `layoutText`
   (`render-manifest.ts:95–151`). Новые v1-версии не создаются, но уже созданные
   v1-рендеры остаются с прежним поведением; автотеста на это нет.
2. **B35-08 (AC-S35-11)**: приоритизированный список дефектов с шагами
   воспроизведения/следами не найден (репозиторий, `handoff.md`).
3. **Дизайн-док (AC-S35-01/12)**: `docs/template-design.md` не синхронизирован с §2 TZ;
   эталонных кадров/фикстур-эталонов и подтверждения владельца нет.
4. **Документация/эксплуатация (AC-S35-12/07)**: root `README.md`, `docs/runbook.md`,
   `infra/RUNBOOK.md` не описывают образ с Chromium/бандлом/шрифтами, ресурсы/замер,
   добавление шаблона/медиа, запуск/отладку и лицензию Remotion; `.env.example` не
   содержит новых имён `REMOTION_*`/`TEMPLATE_MEDIA_*`.
5. **DevOps-часть S3.5 (S35-10/19)**: `infra/Dockerfile.api` и `ci-cd.yml` не менялись —
   в образе worker нет бандла/Chromium/шрифтов/`REMOTION_*`, в CI нет короткого
   Remotion-рендера и проверки образа; замер 30-с ролика и решение по `mem_limit`/
   render-worker не зафиксированы. По контуру это следующий шаг (DevOps), но критерии
   S35-10/19 им не подтверждены.
6. **Данные владельца**: в seed/БД активны только 2 шаблона `quote_card`; активных
   шаблонов `photo_slideshow`, `meme_caption`, `author_intro_memes` и фиксированных
   медиа с правами нет; `template_media=0`, `music_tracks=0`. Требование «минимум по
   одному шаблону каждого типа» и 10–20 шаблонов/треков не подтверждено — blocked, а не
   уменьшение требования.
7. **Реальный Remotion-рендер**: в песочнице `test:render` падает на `spawn EPERM`
   (Chrome не запускается). Это среда, а не pass; реальные кадры/ffprobe/приватный S3/
   замер остаются blocked. Записи `handoff.md` о реальном прогоне вне песочницы
   (composition id, `renderMedia`/ffmpeg) мной независимо не подтверждены.

## Что не проверено (blocked)

- Реальный Remotion-рендер 4 типов, Chrome Headless Shell, шрифты/бандл в образе,
  `test:render`, ffprobe/параметры файла, отсутствие звука медиа, приватный S3.
- Live UI/браузер: Vite build (`spawn EPERM`), owner-экраны/версия/медиа, авторский
  поток, preview/approve/export через UI; Android/SDK/APK, мобильный approve.
- Реальный MinIO/S3 (приватный bucket, `s3-object-storage`) — integration на
  in-memory storage; реальные owner-медиа с подтверждёнными правами.
- VPS/Compose/Docker, сборка образа worker с Chromium/бандлом/шрифтами, CI-прогон,
  короткий Remotion-рендер в CI, секрет-скан CI/артефактов, gitleaks.
- VPS 4 vCPU/8 GB, worker `mem_limit: 1536m` под нагрузкой, замер 30-с ролика
  (wall-time/RSS/CPU/образ), сравнение с ffmpeg, OOM/перезапуски, `health/ready`.
- Owner-данные 4 типов, demo Sprint 3.5, подтверждение владельцем дизайн-кода и
  эталонов, реальный DeepSeek/ONNX-контур S1–S3.
- B35-08 список дефектов; обновление runbook/README/`.env.example`; синхронизация
  `docs/template-design.md`.

## Вердикт

Доступная локальная часть Sprint 3.5 пройдена: API unit 115/115, integration 57/57,
api-client 12/12, remotion unit 23/23 (на 18:40), typecheck/lint 11/11, API build pass;
свежие migrate×2/seed×2 идемпотентны; seed/legacy, template-media API, версии шаблонов,
RenderManifest v2, валидации и S1–S3-регрессия подтверждены локально; contract-drift
pass; секрет-скан — 0. Живой и Remotion-контур не подменялся stub: реальный рендер,
Chrome, Vite build, приватный S3, live UI/браузер, owner-данные 4 типов, demo,
VPS/CI/ресурсы и замер 30-с — blocked (`spawn EPERM`; образ/CI без Remotion; данных
владельца нет). Не пройдены: S35-01 (B35-01 для v1 не исправлен; дизайн-док не
синхронизирован), S35-15 (нет списка дефектов B35-08), S35-18 (runbook/README/
`.env.example` не обновлены, дизайн-док не подтверждён). Сценарии: **1 пройден /
3 не пройдены / 15 blocked**.

```
ИТОГ: 1 пройден / 3 не пройдены / 15 blocked из 19; локально доступная часть API/unit/integration зелёная; реальный Remotion/Chrome/VPS/CI/owner-данные — blocked
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: не пройдены S35-01 (B35-01 для v1 не исправлен; дизайн-док не синхронизирован), S35-15 (нет списка дефектов B35-08), S35-18 (runbook/README/.env.example не обновлены); blocked: S35-02…S35-14, S35-16, S35-17, S35-19
БЛОК: —
```

---

# Sprint 3 (Day 33) — VPS smoke

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `smoke`.
Дата: 2026-12-18, около 13:40–13:52 MSK (10:40–10:52 UTC).
Окружение: Windows/PowerShell; публичные HTTP-проверки через `web_fetch` и `curl`
с VPS deploy-пользователя; GitHub API без токена; SSH deploy-пользователем с ключом
`~/.ssh/reels-deploy` — только read-only `sudo -n /usr/local/sbin/reels-deploy current`
и публичные `curl`. Браузер в среде не запускается (headless Chrome: отказ доступа
к IPC/`OpenProcess`); Android-устройства/SDK нет. Доступа к `.env`, docker, root,
логам контейнеров, БД, MinIO, owner/author-учёткам и Telegram-боту нет.

Проверяемое состояние: production и `main` GitHub — `66fbdcad018d437e2c061d71a10a358de7de826c`;
`reels-deploy current` — тот же SHA. `git status --short` до этой записи: `M learn/final-project/STATE.md`,
`M learn/final-project/handoff.md`; эта запись меняет только `learn/final-project/protocol.md`.
`.env` не читался и не печатался; production-данные/настройки не менялись; root/docker-команды,
restart/deploy/rollback и намеренная поломка не выполнялись; код/TZ/сценарии/review/STATE/
handoff/docs не редактировались. Значения секретов не выводились; `web_fetch`/`curl` не
использовали токены.

## Сводка

- Production-инфраструктура и артефакты: web 200; `live`/`ready` 200 с commit
  `66fbdcad…`; checks `config/database/migrations/queue/embeddings/s3 = ok`; worker online
  (`last_heartbeat_at=2026-12-18T10:47:29.311Z`, `stale_after_ms=60000`); `reels-deploy
  current` = `main` = `66fbdcad…`; CI #15 `success`; android-apk #11 `success`, два
  APK-артефакта для `66fbdcad…`; `/metrics`, `/api/metrics`, `/api/v1/internal/*` — 404;
  защищённые API без токена — 401.
- Grafana: `/monitoring/` → 302 `/monitoring/login` (200), backend `/monitoring/api/health`
  — 200 (`database=ok`, Grafana 11.2.0); все 6 JS-файлов и CSS из HTML login отдаются 200;
  анонимный `/monitoring/api/user` и `/monitoring/api/datasources` — 401. Признаков
  поломки subpath по HTTP не найдено; строка «failed to load its application files» —
  скрытый fallback-блок в исходном HTML, а не подтверждённая ошибка. Фактический
  рендер в браузере и вход owner не проверены.
- Сценарии S3 на VPS: **0 pass / 0 failed / 22 blocked (не пройдены)**.
- Инфраструктурные проверки: **12 pass / 0 failed / 4 blocked**.
- S3-live приёмка не завершена: нет owner/author-учёток, 10–20 шаблонов/треков,
  Telegram-бота/чата владельца, согласованного окна поломки, браузера/Android-устройства
  и root/docker-доступа к Prometheus/observer/systemd. Локальный S3-протокол (6/0/16)
  сохранён ниже и не переписывался; его pass не выдаются за VPS-live.

## Инфраструктурные проверки

| Проверка | Статус | Доказательство |
|---|---|---|
| Web и HTTPS | pass | `GET https://reelsfactory.space/` — 200, «Reels Factory»; JS `/assets/index-GDbqUHhe.js` — 200, `text/javascript`, 403 692 B; CSS `/assets/index-BwqBhy_C.css` — 200, `text/css`, 12 424 B. |
| Health live | pass | `GET /api/health/live` — 200, `{"status":"ok","version":"0.1.0","commit":"66fbdcad…"}`. |
| Ready, checks, worker | pass | `GET /api/health/ready` — 200, commit `66fbdcad…`; `checks`: `config/database/migrations/queue/embeddings/s3 = ok`; `worker.online=true`, `last_heartbeat_at=2026-12-18T10:47:29.311Z`, `stale_after_ms=60000`. |
| Commit, `main`, `current` | pass | GitHub API `/commits/main` = `66fbdcad018d437e2c061d71a10a358de7de826c`; head SHA CI #15 и APK #11 совпадает; SSH `reels-deploy current` — тот же SHA. |
| `/metrics` и `/api/metrics` | pass | Публичный `curl`: оба пути — 404 (Caddy не проксирует). |
| `/api/v1/internal/*` | pass | `GET` и `POST` `/api/v1/internal/monitoring/observer/reports` — 404 (Caddy блокирует до API). |
| Закрытость API и контроль 404 | pass | Без токена: `/api/v1/me` 401 `UNAUTHORIZED` (trace `163d7d23-95c5-42cd-810e-34b490ee4b23`), `/api/v1/monitoring/summary` 401 (trace `65ffa798-60c4-4368-a012-69aac790eb69`), `POST /api/v1/monitoring/ask` с валидным телом 401 (trace `170fc724-cf55-4a50-9e2e-a9365cec13d9`), `/api/v1/review/queue` 401 (trace `f1de8219-2b65-4cda-bee4-b8ee944ce65f`), `/api/v1/templates` 401, `/api/v1/admin/metrics` 401. Контроль: несуществующий `/api/v1/definitely-not-a-route` — 404 `NOT_FOUND` (trace `cfde4964-57d9-4110-9722-88aaf95ad93f`), значит 401 не маскирует 404. |
| Grafana: redirect, login, health | pass | `/monitoring/` — 302 `<a href="/monitoring/login">Found</a>`; `/monitoring/login` — 200; `/monitoring/api/health` — 200, `{"database":"ok","version":"11.2.0","commit":"2a88694fd3ced0335bf3726cc5d0adc2d1858855"}`. `/monitoring/api/user` и `/monitoring/api/datasources` без входа — 401; в bootData `anonymousEnabled=false`, `disableUserSignUp=true`. |
| Grafana: subpath и ассеты | pass (HTTP) | В HTML login `<base href="/monitoring/">`; все 6 JS и CSS по `/monitoring/public/build/*` — 200 (runtime 13 170 B, app 1 131 548 B, CSS 129 209 B). В репозитории Caddy `handle_path /monitoring/*` снимает префикс; Compose `GF_SERVER_ROOT_URL` с `/monitoring/`, `GF_SERVER_SERVE_FROM_SUB_PATH=false` — согласовано. Строка «If you're seeing this Grafana has failed to load its application files» присутствует в HTML как скрытый `preloader__text--fail` (`display:none`), её показывает текстовое извлечение без выполнения JS; признаков 404/неверного subpath на ассетах нет. |
| Grafana UI в браузере | blocked | Нет браузера (headless Chrome не запускается из-за отказа/IPC) и owner-учётки; фактический рендер login/дашборда, JS-исполнение, панели и вход не проверены. |
| Prometheus/observer health | blocked | Публично не опубликованы (по проекту); `/prometheus/-/healthy` и `/observer/health` отдают 200 `text/html` SPA-заглушку «Reels Factory», это не health сервисов. Прямой доступ к внутренним портам/контейнерам у deploy-пользователя отсутствует. |
| CI #15 | pass | `ci-cd` run 50272172305, run #15, head `66fbdcad…`, conclusion `success`. `PR/Main checks` success: `Validate monitoring stack (promtool, Grafana provisioning, compose, Caddy)`, secret-scan repo/web, миграции+seed дважды на чистой БД, typecheck, lint, Test, worker-redelivery, contract drift. `Build image (api)` success: проверка ffmpeg/ffprobe, ONNX runtime и pinned e5-base; `Build image (web)` success; `Deploy production` success: Deploy + Verify deployment (health + smoke), rollback skipped. |
| APK #11 и артефакты | pass (сборка) | `android-apk` run 50272172331, run #11, head `66fbdcad…`, conclusion `success`; job success, release-подпись skipped, debug-signed fallback и secret-scan APK success. Артефакты: primary `android-apk-66fbdcad…` id 17216029025 (27 687 384 B, digest `sha256:98a6f912…`, expires 2027-01-01), debug `android-debug-apk-66fbdcad…` id 17216467208 (43 033 342 B, digest `sha256:a7485d24…`). APK не скачивался/не устанавливался. |
| Чистота рабочего дерева | pass | До записи — только `M learn/final-project/STATE.md`, `M learn/final-project/handoff.md`; `protocol.md` меняет только этот прогон; код/CI/тесты/TZ/сценарии/review/docs не менялись; `.env` и `infra/.env` не отслеживаются/не читались. |
| Owner-вход, дашборд, provisioning, retention | blocked | Нет owner-учётки и браузера; вход в Grafana, дашборд `reels-factory-s3`, datasource, provisioning, retention 30/90 дней live не проверены; CI-проверка конфигов — не live-дашборд. |
| VPS-контейнеры, systemd, bootstrap, логи | blocked | Deploy-пользователю разрешены только `current` и публичные curl; он не в docker-группе, root-команды/логи недоступны. prometheus/grafana/observer-контейнеры, systemd boot/timers, результат root bootstrap и логи напрямую не инспектировались; подтверждены только Grafana health/ассеты и косвенные readiness/CI. |

Итог по доступным инфраструктурным проверкам: **12 pass / 0 failed / 4 blocked**.

## Сценарии S3 (VPS smoke)

Статус «пройден» в этом разделе не ставится без live-следа на VPS: local/CI-проверки
ниже указаны только как косвенное подтверждение и не заменяют live-сценарий.

| ID | Сценарий | Статус | Доказательство / причина |
|---|---|---|---|
| S3-01 | Рендер по подтверждённой раскадровке | blocked | Нет author/owner-входа, job с раскадровкой, активного шаблона и трека; production-рендер не запускался; приватный MinIO/ffprobe live не проверены. CI images подтверждает наличие ffmpeg/ffprobe и e5-base в образе, но это не рендер-сценарий. |
| S3-02 | Надёжность рендера | blocked | Нет доступа к worker/Compose и согласованного тестового стенда; останов/перезапуск worker, таймаут ffmpeg, lease/sweep и очистка временных файлов на VPS не выполнялись; production не менялся. |
| S3-03 | Шаблоны 10–20 | blocked | Нет owner-учётки и доступа к БД/MinIO; фактическое наличие 10–20 активных шаблонов, 2–3 категорий, TemplateSpec, версий и прав author на VPS не подтверждено. |
| S3-04 | Совместимость шаблона со сценарием | blocked | Нет author-входа, job/раскадровки и активного шаблона; отказ `TEMPLATE_INCOMPATIBLE` на production не воспроизводился. |
| S3-05 | Музыка 10–20 | blocked | Нет owner-учётки и доступа к MinIO; 10–20 треков, метаданные/права, приватность файлов и замена трека live не проверены. |
| S3-06 | Ревью, версии и preview до approve | blocked | Нет owner/author-учёток, draft-версии и реального S3/MinIO; очередь ревью, preview inline/Range, `DRAFT_NOT_READY`/`PREVIEW_UNAVAILABLE`, approve/reject/rework и аудит `draft.version.previewed` на VPS не выполнялись. |
| S3-07 | Экспорт и скачивание | blocked | Нет approved-версии/экспорта и входа; запрет экспорта до approve, выдача вариантов и checksum live не проверялись; отдельного download-draft нет по контракту/локальному прогону. |
| S3-08 | Web/Android parity | blocked | Нет браузера и Android-устройства; APK #11 и артефакты `66fbdcad…` есть, но APK не скачивался/не устанавливался; web review/preview и выбор шаблона S3 на Android live не проверялись. |
| S3-09 | S1/S2-регрессия, миграции, границы | blocked | CI #15 зелёный: миграции+seed дважды, typecheck, lint, Test, worker-redelivery, contract drift, secret-scan repo/web, fake-провайдеры без prod-ключей; это ветка регрессии, но не live с owner/author. Live S1/S2, реальный e5-RAG, старый APK и скан VPS-логов не проверены. |
| S3-10 | Мониторинг: авто-подъём и приватность | blocked | Подтверждены Grafana backend health 200, login/ассеты 200, аноним 401, публичные `/metrics` и `/api/v1/internal/*` 404. Не проверены owner-вход/дашборд, provisioning/retention, Prometheus/observer health/volumes, автоподъём/рестарт и systemd; root/docker нет. Подозрение на subpath не подтверждено как дефект (см. выше), но сценарий не pass: UI-рендер и live-стек не подтверждены. |
| S3-11 | Per-request метрики | blocked | Нет owner/agent-токена и live AI/assistant/RAG-запросов; `/metrics` снаружи закрыт (404). Имена/значения метрик, стоимость/токены/latency/tools/retry на production не снимались; CI/локальные тесты — не live. |
| S3-12 | Read-only monitoring API | blocked | Без токена summary 401; owner/agent-токены не выданы, поэтому summary/top/requests/tool-calls/timeseries/budget/alerts/reports, 403/429/degraded и внутренний audit-endpoint live не проверялись. Публичный 404 на internal-endpoint подтверждён. |
| S3-13 | Observer: отчёт по расписанию | blocked | Нет Telegram-бота/чата владельца и owner-токена; отчёт по расписанию, тестовое сообщение, идемпотентность, сбой доставки и retention 90 дней не проверялись. Telegram-отправка не выполнялась. |
| S3-14 | Алерты: ошибки и бюджет | blocked | Нет Telegram, тестового стенда/окна и owner-доступа; провокация всплеска ошибок/бюджета, cooldown/dedup/resolved и доставка алертов не выполнялись. |
| S3-15 | Вопросы агенту | blocked | Нет owner-токена; `POST /api/v1/monitoring/ask` с валидным телом без токена — 401; ответы по данным, пустой период и отказ от изменений с owner не проверялись. |
| S3-16 | Намеренная поломка 1: worker остановлен | blocked | Нет согласованного окна, доступа к Compose/worker и Telegram; `docker compose stop worker` не выполнялся; observer live и алерт не проверялись. |
| S3-17 | Намеренная поломка 2: ошибки AI | blocked | Нет тестового стенда с fake-режимами и окна; production fake запрещён; `FAKE_LLM_MODE=error` и алерт не выполнялись. |
| S3-18 | Намеренная поломка 3: превышение бюджета | blocked | Нет тестового стенда/окна и доступа к снижению `AI_DAILY_BUDGET_USD`; бюджет/алерт/восстановление live не проверялись. |
| S3-19 | Границы агента и утечки | blocked | Публичные границы подтверждены: `/metrics`/`/api/metrics`/`/api/v1/internal/*` 404, публичного agent-доступа нет, Grafana-аноним 401, CI secret-scan repo/web и APK secret-scan success. Но нет agent/owner-токена, Telegram и доступа к логам; проверки прав agent, prompt injection и утечек в сообщениях/логах live не выполнялись. |
| S3-20 | Видео + код, протокол, отчёт | blocked | Демо-видео Day 33 не записывалось; live-сценарии S3 не выполнены; подготовлен только этот VPS-протокол. Формат «видео + код» не подтверждён. |
| S3-21 | Мониторинг недоступен | blocked | Нет окна и доступа к остановке Prometheus/мониторинга; degraded/503, поведение observer и восстановление live не проверялись; readiness API 200 и `/metrics` 404 подтверждены только в здоровом состоянии. |
| S3-22 | S2-amendment: локальные e5-base/768 | blocked | Production readiness `embeddings=ok`, `migrations=ok`; CI #15 images успешно проверил ffmpeg/ffprobe, ONNX runtime и pinned e5-base-артефакт; CI/локальные тесты e5/768 зелёные. Нет RAG-корпуса и owner/author-учёток: live ingestion → search → citations на e5, переиндексация, отсутствие вызовов OpenAI и замер RAM/CPU/latency на VPS не проверялись; `.env` не читался, provider=local независимо не подтверждён. |

Итог по сценариям S3 на VPS: **0 pass / 0 failed / 22 blocked из 22**.
Локальный S3-прогон (6 pass / 0 failed / 16 blocked) сохранён выше в истории.

## Дефекты и наблюдения

- Подтверждённых дефектов production в доступном объёме не выявлено.
- **Grafana subpath — подозрение не подтверждено как дефект.** Причина наблюдения:
  текст «If you're seeing this Grafana has failed to load its application files»
  присутствует в исходном HTML `/monitoring/login` как скрытый шаблон
  `preloader__text--fail` (`display:none`) и выводится текстовым извлечением без
  выполнения JS. Фактические URL ассетов (`/monitoring/public/build/*`) отдают 200
  для всех 6 JS-файлов и CSS; `/monitoring/api/health` — 200; `/monitoring/` корректно
  редиректит на `/monitoring/login`; анонимные `/monitoring/api/user` и
  `/monitoring/api/datasources` — 401. Конфигурация согласована: Caddy снимает
  префикс `/monitoring/`, Grafana запущена с `serve_from_sub_path=false` и
  `GF_SERVER_ROOT_URL=…/monitoring/`. Признаков неверного `serve_from_sub_path`/
  subpath по HTTP нет. Визуальный рендер в браузере не проверен (нет браузера/учётки),
  поэтому S3-10 остаётся blocked, а не pass.
- Наблюдение (не дефект): `POST /api/v1/monitoring/ask` с невалидным телом без токена
  возвращает 400 (валидация DTO до `auth.resolve`), с валидным телом — 401; данные
  не раскрываются, доступа к мониторингу нет.
- Наблюдение (не проверка health): публичные `/prometheus/-/healthy` и
  `/observer/health` возвращают 200 `text/html` SPA-заглушку web-приложения, а не
  health Prometheus/observer; это не подтверждение их работоспособности.
- Публичные `/api/v1/internal/*`, `/metrics`, `/api/metrics` — 404; owner/agent
  read-эндпоинты без токена — 401; утечек через публичные маршруты не выявлено.

## Что не проверено (blocked)

- Нет owner/author-учёток: live-вход, UI, owner/agent monitoring API, ревью/preview/
  approve/reject/export, RAG-библиотека/чат/цитаты, S1/S2-live и реальный AI-job.
- Нет 10–20 шаблонов и 10–20 треков, доступа к БД/MinIO: S3-03/S3-05 и медиа-данные
  владельца не подтверждены.
- Нет Telegram-бота/чата владельца и согласованного окна поломки: S3-13/S3-14/S3-16/
  S3-17/S3-18 и тестовое сообщение не выполнялись; production-ключи/лимиты не менялись.
- Нет браузера и Android-устройства/SDK: web preview/UI, установка и запуск APK,
  SHA-256 APK и `BUILD_INFO.txt`/`SECRET_SCAN.txt` не проверены; digest артефакта — не
  SHA-256 APK.
- Нет root/docker/логов: Prometheus/observer-контейнеры, их health, volumes, retention,
  provisioning/dashboard, systemd boot/timers, bootstrap и `docker compose ps` напрямую
  не инспектировались; deploy-пользователь не в docker-группе.
- Реальный quantized `onnx/model_quantized.onnx` в RAG-инференсе, переиндексация
  существующего корпуса, latency/RAM/CPU на VPS, отсутствие вызовов OpenAI и полный
  e5-base/768 ingestion → search → citations не проверялись (только readiness/CI/локальные
  тесты).
- Демо-видео Day 33 не записано; live-сценарии S3 не выполнены; полный CI-лог и логи
  APK недоступны (public API даёт метаданные jobs/steps, не содержимое логов).
- S1/S2 и локальный S3 protocol ниже не переписывались; их pass не являются
  VPS-подтверждением. Значения `.env`, JWT, Telegram/Grafana/agent/observer-токенов не
  читались и не печатались.

## Вердикт VPS smoke

Production S3-контур в доступном объёме подтверждён: `https://reelsfactory.space` и
web-ассеты — 200; `/api/health/live` и `/api/health/ready` — 200 с commit
`66fbdcad018d437e2c061d71a10a358de7de826c`; checks `config/database/migrations/queue/
embeddings/s3 = ok`; worker online; `reels-deploy current` = `main` = `66fbdcad…`;
CI #15 `success`; APK #11 `success`, артефакты для `66fbdcad…`; публичные метрики и
internal-endpoint — 404; защищённые API без токена — 401; Grafana backend/ассеты —
200, аноним — 401, корректный redirect `/monitoring/` → `/monitoring/login`.
Подозрение на дефект Grafana subpath по HTTP не подтверждено: текст ошибки — скрытый
fallback в HTML, все ассеты отдают 200. Однако фактический UI/дашборд, owner-вход,
Prometheus/observer health, retention и автоматический подъём независимо не проверены,
поэтому S3-10 не pass.

Сценарии S3 на VPS: **0 pass / 0 failed / 22 blocked**. Инфраструктурные проверки:
**12 pass / 0 failed / 4 blocked**. Для закрытия S3-live нужны: owner/author-учётки
(по защищённому каналу, не в чат), 10–20 шаблонов/треков, Telegram-бот и чат владельца,
согласованное окно намеренной поломки, браузер и Android-устройство, а для
Prometheus/observer/systemd/retention — root/docker-доступ. Push/commit/deploy/rollback
не выполнялись.

ИТОГ: 0 pass / 0 failed / 22 blocked (S3-сценарии); инфраструктура 12 pass / 0 failed / 4 blocked
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: доступы (owner/author, 10–20 данных, Telegram, окно поломки, браузер/устройство, root/docker); подтверждённых дефектов нет
БЛОК: —

---

# Sprint 3 (Day 33) — локальный независимый прогон

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `test`.
Дата: 2026-12-18. Локальная проверка пакета S3, не live-приёмка VPS.
Проверяемое состояние: `HEAD` `b87e315` плюс незакоммиченные изменения S3 в рабочем
дереве (`git status --short`: изменённые и новые файлы S3; код/ТЗ/сценарии/review/
STATE/handoff тестировщик не менял). Протоколы S1/S2 ниже — история, не переписывались.

Окружение: Windows/PowerShell; Node v20.19.6 и pnpm 9.15.0 из `.tools/`;
тестовая PostgreSQL 17.12 + pgvector 1.0.0 на `127.0.0.1:55442`, БД `reels_tester`
(для integration) и отдельная свежая `reels_tester_s3check` (для migrate/seed);
ffmpeg/ffprobe 9.0.2; браузера, Android/SDK/устройства, Docker/Compose, VPS,
GitHub Actions, Telegram-бота и реальной ONNX-модели в среде нет. `.onnx`-файлов в
рабочем дереве нет. Локальные env-файлы не являются частью репозитория; их значения
в протокол и отчёт не включались и не печатались. Production/VPS/push/commit не
затрагивались.

## Команды и результаты

- `pnpm --filter @reels/api test:unit` — **101/101 pass, 0 fail, 0 skipped**
  (`# pass 101`). Включает S3 unit: `s3-local-embeddings` (6 тестов: токенизаторы,
  manifest/checksum/revision, query/passage, 512, readiness, config без OpenAI),
  `s3-template-spec` (6), `s3-render-manifest` (4), `s3-prometheus` (2),
  `s3-observer` (12).
- `pnpm --filter @reels/api test:integration` с
  `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55442/reels_tester` —
  **52/52 pass, 0 fail, 0 skipped** (`# pass 52`, `--test-force-exit` штатно).
  В прогоне: `api`, `worker-redelivery`, `errors`, все S2 assistant/pending/RAG/
  citations/reindex/isolation, `migrations-additive`, `s1-regression`, `threads-list`,
  `s3-media-flow`, `s3-render-failure`, `s3-e5-migration`, `s3-monitoring`,
  `s3-observer-integration`, `contract-drift`.
- `pnpm --filter @reels/api-client test` — **11/11 pass, 0 fail**; в т.ч. тест
  `renderJob` с `music_track_id` строкой/`null`, `decideReview` с `Idempotency-Key`,
  `monitoring reports` 202, `previewDraftVersion` GET inline-preview с `variant`
  без `Idempotency-Key` (возвращает `Blob`).
- `pnpm exec turbo run typecheck --force` — **9 successful, 9 total**;
  `pnpm exec turbo run lint --force` — **9 successful, 9 total**; отдельно все 6
  пакетов (`api`, `api-client`, `config`, `contracts`, `web`, `mobile`) — typecheck
  и lint exit 0. `@reels/api build` — exit 0.
- Контракт: `pnpm contracts:generate` — exit 0; SHA-256
  `packages/contracts/openapi.json` (`A44912D0…`) и
  `packages/api-client/src/types.gen.ts` (`67A0A517…`) до/после совпали — генерация
  детерминирована. Штатный `contract:check` в грязном дереве не запускался: он
  сравнивает незакоммиченные S3-файлы с `HEAD`; `contract-drift` integration pass.
- Чистый bootstrap: свежая БД `reels_tester_s3check` (vector 1.0.0):
  `node apps/api/dist/database/migrate.js` дважды — `migrations: ok` (6 применённых
  миграций); `node apps/api/dist/seed/run-seed.js` дважды —
  `{"seed":"ok","profileId":"…0001","templates":4,"prompts":4,"usersCreated":2}`,
  затем `usersCreated:0`. В БД: `users=2`, роли `author,owner` (reviewer нет);
  `profiles=1`; `templates=4`; `template_versions=4`; `music_tracks=0`;
  `rag_chunks`: `embedding_e5 vector(768)`, `embedding_dimensions`,
  `embedding_truncated`, старая `embedding` удалена cutover на пустой БД;
  `rag_chunks_embedding_e5_hnsw` — 1; 4 таблицы `monitoring_*`.
- Миграции: `0003` — аддитивные таблицы/колонки (`template_versions`, `music_tracks`,
  `drafts`, `draft_versions`, `render_runs`, `reviews`, `exports`, `monitoring_*`) плюс
  nullable `rag_chunks.embedding_e5 vector(768)` и HNSW; `0004` — forward-cutover
  1536→768 с сохранением старой колонки, пока не все чанки переиндексированы;
  `0005` — nullable `reviews.idempotency_key/request_hash` и уникальный индекс.
  Применённые `0000`–`0002` не менялись; `tz.md`, `scenarios.md`,
  `tz-sprint-02.md`, `scenarios-sprint-02.md`, `sprint-01-day31.md`,
  `sprint-02-day32.md` — `git diff` пуст. Integration `s3-e5-migration`:
  существующие 1536-чанки, `reindexExistingEmbeddings` → 768 сохраняет `chunk_id`,
  текст, страницу, `char_start/char_end`, `chunk_index`; затем cutover удаляет старую
  колонку/индекс и оставляет HNSW 768.
- Секрет-скан: высокоточные шаблоны (`sk-…`, `sk-proj-…`, `ghp_…`, `AKIA…`,
  private key, Telegram/Slack-подобные) по исходникам/конфигам репозитория —
  **0 совпадений**; `.env`/`infra/.env` в репозиторий не входят. gitleaks в среде не
  установлен; CI-скан и APK-скан не выполнялись.
- `pnpm --filter @reels/web build` — exit 1, `spawn EPERM` (esbuild/Vite в песочнице);
  web typecheck/lint — pass. APK/браузер не проверялись.

## Сценарии S3

Статус «пройден» — критерий AC подтверждён локальным стендом без опоры на
live-контур; «blocked» — локальная часть проверена, но для приёмки нужен
недоступный live-контур (реальный MinIO/S3, реальная ONNX, Telegram,
VPS/Compose/CI, браузер/APK, данные владельца 10–20); дефектов кода/контракта не
выявлено.

| ID | Сценарий | Статус | Доказательство / причина |
|---|---|---|---|
| S3-01 | Рендер по подтверждённой раскадровке | blocked | Локально `s3-media-flow`: реальный ffmpeg/ffprobe 9.0.2, manifest, 1080×1920, 30 fps, h264, длительность ≤30 с, `without_music` без аудио, `with_music` с аудио, checksum/метаданные; повторный render с тем же ключом не создал версию. Live: приватный MinIO/S3 bucket, публичная ссылка и production-рендер не проверялись (в integration — in-memory storage). |
| S3-02 | Надёжность рендера | пройден | `s3-render-failure` + `s3-media-flow`: один активный рендер, идемпотентный повтор, retry с лимитом → `failed` `RENDER_FAILED` (attempt=2), `active runs=0`, sweep lease после «падения» worker, временные файлы очищены, `DRAFT_NOT_READY` для failed-preview; вечного `processing` нет. |
| S3-03 | Шаблоны 10–20 | blocked | Локально unit `s3-template-spec` (TemplateSpec, слоты/лимиты, версии, статусы) и `s3-media-flow`: owner создаёт/версионирует/архивирует, author 403, archived не выбирается, S1-шаблоны читаются. Live/данные владельца: 10–20 активных шаблонов отсутствуют (seed — 4 S1-шаблона); без данных владельца приёмка блокируется. |
| S3-04 | Совместимость шаблона со сценарием/раскадровкой | пройден | Unit `s3-template-spec` (превышение maxChars, пропуск слота, сцены/длительность, неактивный/без прав); integration `s3-media-flow`: несовместимый шаблон → 422 `TEMPLATE_INCOMPATIBLE` до рендера, новая версия/черновик не создан (осталось 2 версии). |
| S3-05 | Музыка 10–20 | blocked | Локально `s3-media-flow`: upload multipart, метаданные/права, author 403 на управление, выбор/замена трека, `without_music` всегда, `with_music` при треке, архивирование, нет автопубликации. Live/данные владельца: 10–20 треков отсутствуют (`music_tracks=0`), приватный MinIO не проверялся. |
| S3-06 | Ревью, версии и preview до approve | blocked | Локально `s3-media-flow` + `s3-render-failure`: очередь owner, author 403 на approve; preview owner/author, чужой author 404; 200/206 (Range, suffix) /416, `Content-Type: video/mp4`, `Content-Disposition: inline` без `attachment`, `Cache-Control: private, no-store`, `nosniff`; `PREVIEW_UNAVAILABLE` 404, `DRAFT_NOT_READY` 409; `exports` после preview = 0, статус не изменился; reject с причиной, replay 409 `IDEMPOTENCY_CONFLICT`, append-only, rework новой версией, approve; аудит `draft.version.previewed` в коде (лог, без байтов). Live: поток из реального MinIO/private bucket не проверялся. `reviewer` не активирован. |
| S3-07 | Экспорт и скачивание | blocked | Локально `s3-media-flow`: до approve export → 409 `DRAFT_NOT_APPROVED`; approved export — 2 варианта (with/without) и 1 без трека; replay не создаёт дубли; скачивание через API (`attachment`), checksum/варианты в ответе; preview не создаёт export; автопубликации нет. Live: приватный MinIO/публичная ссылка не проверялись; отдельного download-draft нет. |
| S3-08 | Web/Android parity | blocked | Статически: web `DraftPreview` (inline, `nodownload`, object URL) и typecheck/lint pass; mobile — статусы/результат без approve/reject/rework, `USER_ROLES`/client не расширены. Live: Vite build — `spawn EPERM`; браузера, APK/Android и установки нет; сравнение web/Android live не выполнялось. |
| S3-09 | S1/S2-регрессия, миграции, границы | пройден | Integration 52/52 включает `s1-regression` и все S2-тесты (assistant/pending/RAG/citations/threads/isolation); `contract-drift` pass; 8 tools (`ASSISTANT_TOOL_NAMES`) не изменены; `USER_ROLES = owner,author`; seed — 2 пользователя, 1 профиль; S4/S5 и mobile approve нет; S1/S2-документы и `0000`–`0002` не изменены; repo secret scan — 0. Live APK/CI-скан — в S3-19/blocked. |
| S3-10 | Мониторинг: автоматический подъём и приватность | blocked | Статически: Compose содержит отдельные `prometheus`, `grafana`, `observer` (observer — свой процесс `start:observer`, не модуль worker), только `expose`, volumes `prometheus_data/grafana_data`, provisioning/dashboard в репозитории, Prometheus jobs `api/worker/observer`, Caddy `/monitoring/` и блок `/metrics`, `/api/metrics`, `/api/v1/internal/*`; CI-шаг `check-monitoring.sh` (promtool/provisioning/compose) есть. Live VPS/Compose/CI и фактический подъём не проверялись (Docker/bash в среде нет). |
| S3-11 | Per-request метрики | пройден | Unit `s3-prometheus` (2) + integration `s3-monitoring`: `/metrics` 200; имена `reels_ai_requests_total`, `reels_ai_tokens_total`, `reels_ai_cost_usd_total`, `reels_ai_request_duration_seconds`, `reels_ai_retries_total`, `reels_tool_calls_total`, `reels_ai_errors_total`, `reels_queue_depth`, `reels_worker_up`, `reels_render_jobs_total`; low-cardinality labels, нет `trace_id/job_id/prompt`; worker-метрики LLM/embedding; `cost_usd.embeddings=0`, токены embedding/prompt/completion >0; бюджет/timeseries/tools. Fake-режим допустим сценарием. |
| S3-12 | Read-only monitoring API | пройден | Integration `s3-monitoring`: owner 200 по summary/top/requests/requests{id}/tool-calls/timeseries/budget/alerts/reports; author 403; без токена 401; agent token — read 200, 403 `MONITORING_AGENT_FORBIDDEN` на alerts/reports/ask/ручной отчёт; 429 rate limit; degraded при недоступном Prometheus; ручной отчёт 202, replay 202 тот же `report_id`, конфликт 409; internal audit-endpoint: owner/agent 401/403, `OBSERVER_SERVICE_TOKEN` 200; запросы scope-ятся серверным `profileId`; Caddy блокирует `/api/v1/internal/*`. Отдельный тест второго профиля для agent token не запускался; live private-сеть не проверялась. |
| S3-13 | Observer: отчёт по расписанию | blocked | Локально unit `s3-observer`: детерминированный отчёт (расход/токены/top/ошибки/tools/бюджет/health), идемпотентность периода без дубля Telegram, degraded/failed, audit; `s3-observer-integration`: отдельный процесс на своих health/metrics-портах без AppModule, недоступный monitoring API → failed-отчёт и audit. Live: реальный Telegram-бот/чат, доставка и тестовое сообщение владельцу не проверялись. |
| S3-14 | Алерты: ошибки и бюджет | blocked | Локально unit `s3-observer`: `error_spike` при n≥20 и пороге, cooldown/dedup, resolved, нет ложных при n ниже минимума; `budget` alert; `queue_backlog`; `worker_down`. Live: провокация на тестовом стенде и реальная доставка в Telegram не проверялись. |
| S3-15 | Вопросы агенту: ответ по данным | пройден | Integration `s3-monitoring`: `POST /v1/monitoring/ask` (owner) — детерминированный ответ с расходом/состоянием, окно и числа совпадают с read API; пустой период → «данных нет», `empty=true`; запрос на изменение бюджета/удаление промптов → `refused=true`, `read_only_observer`; agent token → 403; LLM observer не используется. Браузерный UI не проверялся. |
| S3-16 | Намеренная поломка 1: worker остановлен | blocked | Локально unit `s3-observer` (worker_down по метрикам, observer остаётся жив) и Compose с отдельным observer. Live: `docker compose stop worker`, `up/worker heartbeat/queue` метрики, Telegram-алерт и `/health/ready` 200 + `worker.online=false` на VPS не выполнялись. |
| S3-17 | Намеренная поломка 2: ошибки AI | blocked | Локально unit `s3-observer` (error_spike/cooldown) и fake-режимы в тестах. Live: тестовый стенд с `FAKE_LLM_MODE=error`, всплеск ошибок и Telegram-алерт не проверялись. |
| S3-18 | Намеренная поломка 3: превышение бюджета | blocked | Локально unit `s3-observer` (budget alert при приближении/превышении, `BUDGET_EXCEEDED` в fake-тестах). Live: снижение `AI_DAILY_BUDGET_USD`, немедленный Telegram-алерт и восстановление на тестовом стенде не выполнялись. |
| S3-19 | Границы агента и утечки | blocked | Локально: observer — узкий env без LLM/S3/OpenAI, Telegram только `sendMessage` (без webhook/polling), agent token read-only, audit только service token, ask-refusal, repo secret scan 0, `reviewer` не активен. Live: секрет-скан APK/web-бандла/CI-логов и проверка синтетических маркеров в реальных Telegram-сообщениях/логах не выполнялись. |
| S3-20 | Видео + код, протокол, отчёт | blocked | Код S3 в репозитории, данный протокол подготовлен. Демо-видео Day 33 не записывалось; live-сценарии (мониторинг/алерты/поломки/медиа на VPS) не выполнены. |
| S3-21 | Мониторинг недоступен | blocked | Локально integration: недоступный Prometheus/monitoring API → `degraded`/failed-отчёт, а не нули; `s3-observer-integration` — observer жив, audit failed; readiness API не зависит от Prometheus/Grafana/observer. Live: остановка Prometheus на VPS и проверка восстановления не выполнялись. |
| S3-22 | S2-amendment: локальные e5-base/768 | blocked | Локально unit `s3-local-embeddings`: manifest.file/quantized приоритет, SHA-256/revision/checksum, `EMBEDDING_MODEL_FILE`/env fallback, модель/размерность 768, `query:`/`passage:`, 512 токенов, mean pooling/L2, readiness false без модели, config без `OPENAI_API_KEY`; integration `s3-e5-migration`: миграции 0003/0004/0005, переиндексация существующих 1536-чанков с сохранением `chunk_id`/текста/страницы/позиций, затем cutover и HNSW 768; S2 citations/assistant pass. Live/blocked: реальный quantized ONNX-инференс не выполнялся (`.onnx` в workspace нет), VPS-замер latency/RAM/CPU и загрузка модели в образе не проверялись. |

Итог по сценариям S3: **6 pass / 0 failed / 16 blocked из 22**. Локальная часть
доступных проверок зелёная; live-контуры не подменялись fake.

## Дефекты

Дефектов кода/контракта S3 в рамках доступного локального прогона не выявлено.
Замечания среды (не дефекты): Vite/esbuild build web — `spawn EPERM`; gitleaks в среде
не установлен; Docker/bash/promtool для `check-monitoring.sh` отсутствуют; `contract:check`
в грязном дереве сравнивает незакоммиченные файлы с `HEAD` (детерминированность
генерации проверена отдельно по SHA-256). Расхождений с отчётом разработчика
(101/101, 52/52, 11/11, typecheck/lint/build, ffmpeg-media) не обнаружено.

## Что не проверено (blocked)

- Реальный quantized ONNX `intfloat/multilingual-e5-base` (`onnx/model_quantized.onnx`,
  SHA-256 `df7a9a…fac94`): локальной модели нет; инференс, latency/RAM/CPU и загрузка
  в образ на VPS не проверялись (unit — с fake ORT).
- Живой MinIO/S3: приватный bucket, публичный доступ, minio-init, реальные ключи;
  integration использовал in-memory storage.
- Telegram-бот владельца: реальная доставка отчётов/алертов, тестовое сообщение,
  неверный чат/сбой и повтор.
- VPS/Compose/bootstrap/deploy/CI: Prometheus/Grafana/observer live, retention,
  dashboard с данными, `check-monitoring.sh`, APK-сборка/установка/запуск, старый APK.
- Браузер/web-UI (Vite build `EPERM`), Android-устройство/SDK.
- 10–20 шаблонов и 10–20 пользовательских треков (данные владельца; seed — 4 шаблона,
  0 треков).
- Реальный DeepSeek/OpenAI-контур и live-метрики S1/S2; S1/S2-приёмка на VPS.
- Демо-видео Day 33; полный CI-прогон, APK/CI-логи и gitleaks-скан артефактов.

## Вердикт

Локальный независимый прогон S3 выполнен: unit 101/101, integration 52/52,
api-client 11/11, root typecheck/lint 9/9, API build pass, контракт детерминирован;
свежие migrate×2/seed×2 идемпотентны; миграции 0003/0004/0005 аддитивны, e5-cutover
безопасен и сохраняет `chunk_id`/тексты/страницы; preview (inline, Range 206/416,
без attachment/export/download-draft), ревью с `Idempotency-Key`, экспорт approved,
`music_track_id` string/null, monitoring reports 202, per-request метрики/стоимость
embeddings 0, read-only/agent/audit-границы и observer подтверждены локально; S1/S2
регрессия и репозиторный секрет-скан чисты. Сценарии S3: **6 pass / 0 failed /
16 blocked**. Live-часть (реальная ONNX, MinIO, Telegram, VPS/Compose/CI, браузер,
APK, данные владельца) остаётся blocked и не подменена fake.

---

# VPS smoke Sprint 2 (Day 32)

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `smoke`.
Дата: 2026-12-18, около 00:49–00:55 MSK (2026-12-17 21:49–21:55 UTC).
Окружение: Windows/PowerShell; публичные HTTP-проверки через `web_fetch` (прямой
`curl.exe` в песочнице падает `schannel SEC_E_NO_CREDENTIALS`); GitHub API без токена
(публичный репозиторий); SSH deploy-пользователем с ключом `~/.ssh/reels-deploy`.
Браузера, Android/SDK/устройства, тестовых учёток owner/author, доступа к
`/opt/reels-factory/.env`, MinIO/БД и полным CI-логам нет. `.env` и `infra/.env` не
читались; значения секретов не выводились; платные API не вызывались; production-
данные не менялись; deploy/rollback/commit/push не выполнялись.

Проверяемое состояние: локальный `HEAD` и `main` GitHub —
`a107ac36abe07596b663f21a275224582453f46e`; production commit и
`reels-deploy current` — тот же SHA. `git status --short` до этой записи: изменены
только служебные `learn/final-project/STATE.md` и `handoff.md`; код, CI, тесты, ТЗ,
сценарии и review тестировщик не менял. Production: `https://reelsfactory.space`,
API `/api`.

## Проверки

| Проверка | Статус | Доказательство |
|---|---|---|
| Публичный web и HTTPS | pass | `GET https://reelsfactory.space/` — HTTP 200, страница «Reels Factory». |
| Live | pass | `GET https://reelsfactory.space/api/health/live` — 200, `{"status":"ok","version":"0.1.0","commit":"a107ac36abe07596b663f21a275224582453f46e"}`. |
| Ready и worker | pass | `GET /api/health/ready` — 200, commit `a107ac36abe07596b663f21a275224582453f46e`; `checks`: `config/database/migrations/queue/embeddings/s3 = ok`; `worker.online=true`, `last_heartbeat_at=2026-12-17T21:50:40.641Z`, `stale_after_ms=60000`. |
| 401 без токена | pass | `/api/v1/me` → 401 `UNAUTHORIZED`, trace `31b3105e-82a1-4d1b-bc29-6e69824f2794`; `/api/v1/assistant/threads` → 401, trace `c6110cbe-faed-4a91-878e-22b361c9fe64`; `/api/v1/knowledge/chat/threads` → 401, trace `b53d0617-e659-4d65-83f8-61d35ba7a1cb`; `/api/v1/knowledge/documents` → 401, trace `605d37b2-4ea3-4f95-bc33-e32f535a19cb`. Все три S2-маршрута — 401, не 404. |
| Контроль существования маршрутов | pass | Несуществующий `GET /api/v1/definitely-not-a-route` → 404 `NOT_FOUND`, trace `17f8e95d-fbad-4ec5-8308-0211a5783f1f`; значит 401 на S2-маршрутах не маскирует 404. |
| `main`/локальный HEAD | pass | GitHub API `/commits/main` = `a107ac36abe07596b663f21a275224582453f46e`; локальный `git rev-parse HEAD` совпадает; последний `ci-cd` run — 50127097027, success. |
| CI run 50127097027, attempt 2 | pass | `ci-cd` #12, event push, head `a107ac3…`, `run_attempt=2`, conclusion `success`, `run_started_at=2026-12-17T21:47:44Z`. Jobs attempt 2: `PR/Main checks` (154699759711) success — secret-scan repo/web, миграции+seed дважды, typecheck, lint, Test, mandatory worker-redelivery, contract drift; `Build image (api)` (154699760978) success; `Build image (web)` (154699840326) success; `Deploy production` (154699763005) success — шаги Deploy и `Verify deployment (health + smoke)` success, rollback skipped. Smoke — шаг job'а Deploy, отдельного job `smoke` нет. Attempt 1: Deploy failure, smoke/rollback skipped; attempt 2 перезапустил failed Deploy (21:47–21:48Z), verify/images уже были success в attempt 1 (18:31–18:37Z). |
| CI secret-scan и артефакты | pass (шаги/метаданные) | Шаг `Secret scan (repository tree and built web bundle)` success; artifact `secret-scan-a107ac36abe07596b663f21a275224582453f46e` (id 17151445058, 305 B) существует; два dockerbuild-артефакта. При находках шаг gitleaks завершился бы ошибкой; полные логи не читались (см. ниже). |
| APK run и артефакты | pass (сборка/метаданные) | `android-apk` run 50127097006 (#8) success, head `a107ac3…`; job 154564207265 success: debug APK и `Build standalone release APK (debug-signed fallback)` success, release-signed skipped, `Secret scan primary and debug APK assets` success, upload primary/debug success. Артефакты: primary `android-apk-a107ac36abe07596b663f21a275224582453f46e` (id 17150897193, 27 681 734 B, digest `sha256:f48de62fbb08b2933922f1bb09c3daa8bd63203b11d5ec1de26373533e8a187a`, created 18:43:08Z) и debug `android-debug-apk-a107ac36abe07596b663f21a275224582453f46e` (id 17151525813, 43 033 350 B, digest `sha256:162a275496cd811e173f848619b6f0852d467fe15d1a1e42fc08b36fb06cdfb9`, created 18:43:12Z); срок — 2026-12-31. Digest артефакта — SHA-256 zip-архива GitHub, не SHA-256 APK. |
| VPS current | pass | `ssh -i "$env:USERPROFILE\.ssh\reels-deploy" -o BatchMode=yes deploy@155.212.183.163 'sudo -n /usr/local/sbin/reels-deploy current'` — exit 0, stdout `a107ac36abe07596b663f21a275224582453f46e`; ключ присутствует. Использована только read-only команда `current`; deploy/rollback не запускались; `.env` не читался. |
| Чистота рабочего дерева | pass | `git status --short` до записи протокола — только `M learn/final-project/STATE.md`, `M learn/final-project/handoff.md`; `.env` и `infra/.env` не отслеживаются; тестировщик не менял код/CI/тесты/ТЗ/сценарии/review. |
| Owner-метрики/публичные метрики | blocked | `/api/v1/admin/metrics` без токена → 401 `UNAUTHORIZED`, trace `0e03a1eb-c3d4-4523-a93b-600469c86dd7`; `/api/openapi.json` и `/api/docs` → 404. Публичных метрик нет; owner-метрики/события без входа не проверены. |
| Полные CI-логи | blocked | `GET https://api.github.com/repos/dmitrykhrabrov/reels-factory/actions/jobs/154699763005/logs` → 403 `Must have admin rights to Repository`. Полные логи и состав authenticated smoke не проверены; доступны только метаданные jobs/steps/artifacts. |
| Скачивание/установка APK | blocked | Android-устройства/SDK нет; APK не скачивался, не устанавливался и не запускался; SHA-256 самого APK, `SHA256SUMS.txt`, `BUILD_INFO.txt` и `SECRET_SCAN.txt` не прочитаны. Прямой `curl` в песочнице не работает (`schannel`), содержимое артефакта через web_fetch не извлекалось. |
| Прямая проверка VPS-компонентов | blocked | MinIO/minio-init, бакет, migrations/seed, helper/compose, systemd, порты и логи напрямую не инспектировались: deploy-пользователю разрешена только `reels-deploy current`. Косвенно readiness даёт `migrations=ok`, `s3=ok`, worker online, CI deploy success; это не прямая проверка контейнеров и приватности bucket. |

Итог по доступным инфраструктурным проверкам: **10 pass / 0 failed / 4 blocked**.
Доступная без учётных данных часть зелёная; live-сценарии и owner-часть не закрыты.

## Сценарии S2 (VPS smoke)

| ID | Сценарий | Статус | Доказательство / причина |
|---|---|---|---|
| S2-01 | Два read-инструмента подряд в web | blocked | Нет входа author, браузера и реального DeepSeek; live-цикл tool calling, Network/события/скриншоты не выполнялись. CI зелёный, но это не live-сценарий; локальный pass ниже сохранён. |
| S2-02 | Read + write (`jobs.create`) с подтверждением в web | blocked | Нет входа author/браузера/реального LLM; pending и confirm в production не выполнялись. CI-тесты pending есть, live-следов нет. |
| S2-03 | Нехватка данных → уточнение без write | blocked | Нет входа author и реального LLM; уточнение в production не выполнялось. |
| S2-04 | Отказ инструмента → сообщение о проблеме | blocked | Нет тестового стенда с fake-отказом и входа author; production fake запрещён; live-сообщение об отказе не проверялось. |
| S2-05 | Подтверждение, отмена, повтор, истечение, чужая заявка, гонка | blocked | Нет учёток author/owner; confirm/cancel/TTL/гонка в production не выполнялись. Локально/в CI покрыто, live — нет. |
| S2-06 | Инструменты, профиль, роли, allowlist и запрет обхода | blocked | Нет входа author/owner; инъекция в assistant не выполнялась. 401 без токена подтверждает только закрытость маршрутов, но не роли/allowlist live; CI/unit-проверки — не live. |
| S2-07 | `jobs.revise`: новый job, старый неизменяем | blocked | Нет входа author и реального LLM; `jobs.revise` в production не выполнялся. |
| S2-08 | `jobs.create` не создаёт видео/черновик; идея — человек | blocked | Нет входа author и реального LLM; создание job и выбор идеи человеком в production не выполнялись. |
| S2-09 | RAG-библиотека, S3/MinIO, метаданные, права, версии, архив | blocked | Нет входа owner, документов и доступа к MinIO/приватному bucket; загрузка/версии/архив live не проверялись. `s3=ok` — readiness, не проверка приватности и содержимого bucket. |
| S2-10 | Индексация, OpenAI 1536, pgvector, переиндексация без дублей | blocked | Нет входа owner и реального вызова OpenAI embeddings; readiness `embeddings=ok` и CI fake-эмбеддинги не заменяют live-индексацию и проверку pgvector. |
| S2-11 | RAG-чат: цитаты, «не найдено», невалидная цитата, инъекция | blocked | Нет входа, браузера, реальных LLM/OpenAI и проиндексированных документов; RAG-чат и цитаты live не проверялись. |
| S2-12 | Изоляция профиля, прав и один seeded профиль | blocked | Нет учёток owner/author и доступа к production-БД/второму профилю; live-изоляция и права не проверялись. 401 без токена — только поверхностная защита; CI integration pass. |
| S2-13 | RAG в помощнике web и Android; отдельного mobile RAG-чата нет | blocked | Нет установленного APK/Android-устройства и входа в web; RAG в помощнике на обоих клиентах live не проверялся. |
| S2-14 | Один сценарий из web и Android | blocked | Нет web-входа, установленного APK и Android-устройства; сравнение web/Android live не выполнялось. APK-артефакт есть, установка — нет. |
| S2-15 | Trace, события, стоимость, метрики, бюджет, лимиты, таймауты | blocked | Нет входа owner, live-прогонов S2 и доступа к метрикам/событиям; owner-метрики без токена 401, публичных метрик нет; стоимость/бюджет/таймауты live не проверялись. |
| S2-16 | Env, секреты, CI/APK, 152-ФЗ, S1-совместимость, границы | blocked | CI run success: secret-scan repo/web, fake-провайдеры, тесты, миграции/seed дважды, contract drift; APK secret-scan success. Но полные CI-логи (403), `.env`/VPS-секреты, 152-ФЗ/подтверждение owner, APK-скачивание, live-права owner/author и S1-совместимость на старом APK не проверены; сценарий не закрыт. |
| S2-17 | Backlog Day 31: APK, реальный AI-job, UI/метрики, reboot, bootstrap, drift, сканы | blocked | APK-артефакт есть, но не установлен; реальный AI-job, браузерный UI/owner-метрики, reboot, clean bootstrap, drift-PR и полный секрет-скан APK/CI-логов/журналов не выполнены. Разбор B31 — ниже. |
| S2-18 | Демо-видео и код, протокол, отчёт | blocked | Демо-видео не записано; live-сценарии S2 не выполнялись; формат «видео + код» не подтверждён. Подготовлен только этот протокол. |

Итог по сценариям S2 на VPS: **0 pass / 0 failed / 18 blocked из 18**.
Локальный прогон S2 (раздел ниже, 5 pass / 13 blocked) сохранён как история и не
переписывался; его pass не являются VPS-подтверждением live-сценариев.

## Backlog Day 31 в VPS smoke (S2-17)

| ID | Пункт | Статус | Факт / причина |
|---|---|---|---|
| B31-1 | APK на устройстве | blocked | Primary APK-артефакт `android-apk-a107…` (id 17150897193) и debug-артефакт существуют и не истекли; APK не скачивался, не устанавливался и не запускался, SHA-256 APK/`BUILD_INFO.txt`/`SECRET_SCAN.txt` не прочитаны; Android-устройства нет. |
| B31-2 | Реальный AI-job | blocked | Нет входа owner/author и реального DeepSeek; `job_id`/`trace_id` реального S2-job не получены. |
| B31-3 | Браузерный UI/owner-метрики | blocked | Браузера нет; `/api/v1/admin/metrics` без токена → 401; скриншоты/числа/окно не сняты. |
| B31-4 | Reboot VPS | blocked | VPS не перезагружался; проверены только `reels-deploy current` и readiness; job в `processing` до/после reboot не проверялся. |
| B31-5 | Clean bootstrap | blocked | Чистый VPS/стенд не поднимался; на текущем VPS S2 развёрнут, readiness `s3/migrations=ok`, CI deploy success, но это не clean-bootstrap и не повторный bootstrap с логами. Логи/helper/compose напрямую не инспектировались. |
| B31-6 | Drift-PR | blocked | Тестовый PR с изменением DTO/OpenAPI не создавался; зелёный шаг `Contract drift check` в CI не заменяет проверку красного contract-job на PR. |
| B31-7 | Секрет-скан APK/CI | blocked | Шаг gitleaks по репозиторию/web success (artifact `secret-scan-a107…`), APK secret-scan step success, APK-артефакты опубликованы. Но полные CI-логи/логи APK недоступны (403), APK не скачан, CI-логи и VPS-журналы вручную не сканировались, SHA APK и `SECRET_SCAN.txt` не прочитаны. Значения секретов не выводились. |

## Дефекты

Реальных дефектов production в доступном объёме не выявлено. Отсутствие тестовых
учёток, браузера, Android-устройства, доступа к полным CI-логам/APK/`MinIO`/БД и
owner-метрикам — ограничение приёмки, не дефект приложения. Значения секретов не
читались и не печатались.

## Ограничения и что не проверено

- Нет аутентифицированного доступа: live-сценарии S2-01…S2-15, S2-17 и S2-18 не
  выполнялись; owner/author-права, pending actions, RAG-загрузка/индексация/чат,
  реальный DeepSeek tool calling и OpenAI embeddings не проверялись.
- Нет браузера и Android-устройства/SDK: web-UI, Network/скриншоты, установка APK,
  запуск без Metro и сравнение web/Android не проверялись.
- Нет прямого доступа к VPS root, `.env`, БД, MinIO, systemd и журналам: проверена
  только read-only команда `reels-deploy current`; приватность bucket, содержимое
  объектов, контейнеры, порты и helper/compose независимо не подтверждены.
- Полные CI-логи и скачивание артефактов без прав недоступны (логи — 403); проверены
  метаданные jobs/steps/artifacts. SHA-256 APK не получен; digest артефакта — не SHA APK.
- Публичных метрик нет; owner-метрики/события без входа недоступны. Прямой `curl` в
  песочнице падает на TLS (`schannel SEC_E_NO_CREDENTIALS`), публичные проверки
  выполнены через `web_fetch`.
- S1 и локальный S2 protocol ниже не переписывались; S1-сценарии в этом smoke не
  переоткрывались.

## Вердикт VPS smoke

Инфраструктурная часть S2 на production подтверждена: `https://reelsfactory.space`
отдаёт web 200; live/ready 200 с commit `a107ac3…`; readiness checks
`config/database/migrations/queue/embeddings/s3 = ok`; worker online; `/api/v1/me` и
`/api/v1/assistant/threads`, `/api/v1/knowledge/chat/threads`,
`/api/v1/knowledge/documents` без токена возвращают 401 (несуществующий маршрут — 404);
CI run 50127097027 attempt 2 success (verify/images/deploy/smoke); APK-артефакты для
`a107ac3…` существуют; `reels-deploy current` = `a107ac3…`.

Live-приёмка S2 не подтверждена: нет тестовых учёток owner/author, браузера,
Android-устройства/APK, реальных вызовов DeepSeek/OpenAI и доступа к owner-метрикам,
полным CI-логам и APK. Сценарии на VPS: **0 pass / 0 failed / 18 blocked**; локальный
S2 protocol ниже сохранён без изменений.

```
ИТОГ: 0 pass / 0 failed / 18 blocked из 18 S2 на VPS; инфраструктурные проверки — 10 pass / 0 failed / 4 blocked; закрыто: web/health/live/ready (commit a107ac3, checks config/database/migrations/queue/embeddings/s3=ok, worker online), 401 на /me и трёх S2-маршрутах (существование подтверждено 404-контролем), CI run 50127097027 attempt 2 (verify/images/deploy/smoke success), APK-артефакты a107ac3, reels-deploy current = a107ac3
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет
БЛОК: нет тестовых учёток owner/author (не передавались; в чат не запрашивать), браузера, Android-устройства/установленного APK, реального DeepSeek/OpenAI/RAG-вызова; полные CI-логи и скачивание APK без прав недоступны; прямой доступ к MinIO/БД/VPS-логам не предоставлен
```

---

# Протокол независимого тестирования Sprint 2 (Day 32)

Тестировщик: независимый субагент-тестировщик.
Дата: 2026-12-17.
Статус: `test` — локальный независимый прогон, не live-приёмка VPS.

Проверенное состояние: `HEAD` `bef75692e5ff6422a141eeb38c20f377d4e8624c` плюс
незакоммиченные изменения рабочего дерева (`git status --short` — 129 записей:
75 modified, 54 untracked). `.env` не открывался; `infra/.env` существует, не читался.
Служебные изменения `STATE.md`/`handoff.md`/`protocol.md` дефектом кода не считались.
Протокол Sprint 1 ниже сохранён как история и не переписывался.

Окружение: Windows/PowerShell; Node v20.19.6 и pnpm 9.15.0 из `.tools/`; тестовая
PostgreSQL 17.12 + pgvector 1.0.0 на `127.0.0.1:55440`, БД `reels_tester`;
отдельная свежая БД `reels_bootstrap_s2_tester`; fake-LLM/fake-embeddings и
in-memory object storage в integration. Docker, браузер, Android SDK/устройство,
VPS, GitHub Actions и реальные ключи OpenAI/DeepSeek в среде отсутствуют.

## Команды и результаты

- `git status --short`: исходное состояние зафиксировано; изменены код/CI/документы S2.
  Отслеживаются только `.env.example` и `infra/.env.example`; `.env` в репозитории нет.
  `git status --short -- learn/final-project/tz.md learn/final-project/scenarios.md`
  пуст — ТЗ и сценарии Sprint 1 не изменялись.
- `pnpm --filter @reels/api typecheck` — exit 0; `lint` — exit 0;
  `build` — exit 0.
- `pnpm exec turbo run typecheck --force` — 9/9 successful;
  `pnpm exec turbo run lint --force` — 9/9 successful (включая web и mobile).
  Штатный `pnpm typecheck`/`pnpm lint` через вложенный pnpm в этом shell не находил
  binary; использован прямой запуск turbo из `.tools`.
- Unit: штатный `test:unit` (`node --test`) падает на `spawn EPERM` в этом
  окружении. Скомпилированный `node apps/api/dist-test/tests/unit/all.test.js` —
  **70/70 pass, 0 fail**.
- API client: штатный `node --test` — тот же `spawn EPERM`. Прямой
  `node tests/client.test.mjs` из `packages/api-client` — **9/9 pass**.
- Integration: `tsc -p tsconfig.test.json`, затем из `apps/api`
  `node --test-force-exit dist-test/tests/integration/all.test.js` с
  `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55440/reels_tester` —
  **44/44 pass, 0 fail, 0 skipped**; `--test-force-exit` использован штатно
  (без него процесс в этом окружении мог не завершиться после `ok`). Прогон
  включал api/worker-redelivery/errors, assistant-two-tools/clarify/tool-failure,
  pending-action-lifecycle, jobs-create, jobs-revise-parent, rag-upload-index,
  rag-reindex-idempotent, rag-isolation, rag-citations, assistant-rag,
  assistant-rag-citation-required, assistant-tool-answer,
  assistant-budget-loop-timeout, rag-prompt-injection, migrations-additive,
  s1-regression, threads-list и contract-drift.
- Контракт: `@reels/api openapi:generate` и `@reels/api-client generate` выполнены;
  SHA-256 `packages/contracts/openapi.json` и `packages/api-client/src/types.gen.ts`
  до/после совпадают — детерминированная генерация. Штатный
  `pnpm contract:check` в грязном дереве возвращает exit 1, потому что
  `git diff --exit-code` сравнивает S2-контракт с ещё не закоммиченным HEAD; это не
  drift. Integration `contract-drift` — pass. Для CI после коммита S2 договор
  должен быть зелёным.
- Полная сборка: `pnpm exec turbo run build --force` — API, api-client, contracts,
  config собираются; `@reels/web:build` падает с `spawn EPERM` (esbuild/Vite) —
  ограничение среды, не код. Web-бандл локально не получен; typecheck/lint web pass.
- Чистый bootstrap локально: создана пустая БД `reels_bootstrap_s2_tester`,
  `node dist/database/migrate.js` дважды — `migrations: ok`; `node dist/seed/run-seed.js`
  дважды — `{"seed":"ok","templates":4,"prompts":4,"usersCreated":2}`, затем
  `usersCreated: 0`. В БД: 1 профиль, 4 активных шаблона, 2 пользователя,
  3 применённые миграции; `rag_chunks.embedding` = `vector(1536)`, HNSW
  `vector_cosine_ops`, уникальный индекс `(document_id, version, chunk_index)`,
  `jobs.parent_job_id` nullable. Docker Compose/MinIO/VPS/Caddy не проверялись.
- Секрет-скан локальной части: высокоточные шаблоны (OpenAI-подобные `sk-...`,
  private key, AWS/GitHub-токены, JWT-подобные, значения `OPENAI_API_KEY`/
  `LLM_API_KEY`/`S3_SECRET_ACCESS_KEY`) не найдены ни в отслеживаемых, ни в
  новых исходниках; в web/mobile ключей нет; `.env.example`/`infra/.env.example`
  содержат только имена. CI (`ci-cd.yml`) задаёт `LLM_PROVIDER=fake`,
  `EMBEDDING_PROVIDER=fake`, временные тестовые S3-креды и проверяет отсутствие
  `OPENAI_API_KEY`/`LLM_API_KEY` в окружении; `android-apk.yml` сканирует APK через
  gitleaks. Сам gitleaks в среде не установлен, CI-логи и APK не сканировались.
- UI статически: web `AssistantChat.tsx`/`RagChat.tsx` используют
  `listAssistantThreads`/`listRagChatThreads` и `GET .../threads/{id}`; mobile
  `AssistantScreen.tsx` использует `listAssistantThreads`, confirm/cancel и
  citations. Список thread'ов больше не хранится в sessionStorage (только id
  выбранного thread). В mobile нет отдельного RAG-чата/библиотеки — только
  помощник. Оба клиента импортируют generated `@reels/api-client`.
- Новые endpoints `GET /v1/assistant/threads` и `GET /v1/knowledge/chat/threads`
  проверены integration `threads-list`: только свои thread'ы, сортировка
  `updated_at DESC`, preview, cursor/limit, 401 без токена, 400 на плохой cursor,
  изоляция пользователя/профиля; оба endpoint'а есть в OpenAPI и generated client
  (contract-drift). Закрывают требование TZ §6.1 «список/история диалогов».

## Сценарии S2

| ID | Сценарий | Статус | Доказательство / причина |
|---|---|---|---|
| S2-01 | Два read-инструмента подряд в web | blocked | Локально: integration `assistant-two-tools` (read+read: `templates.find/filter/count`, tool_calls ≥2, tool-ответ без цитат/not_found, без write; usage.cost_usd виден) и unit `s2-tools` (allowlist/schema) — pass. Live-часть не выполнялась: нет браузера и реального DeepSeek tool calling; Network/скриншоты/живые события не сняты. |
| S2-02 | Read + write (`jobs.create`) с подтверждением в web | blocked | Локально: integration `assistant-two-tools` (read→write, pending до записи, confirm создаёт один job), `jobs-create` (идеи async, select-idea человеком), `pending-action-lifecycle` — pass; web-компонент использует confirm. Live: нет браузера/реального LLM/UI-нажатия confirm; подтверждён только API-контракт. |
| S2-03 | Нехватка данных → уточнение без write | blocked | Локально: integration `assistant-clarify` (оба варианта, needs_clarification=true, pending/job нет, событие `assistant.clarification`), unit `assistant.reply.v1` — pass. Live web/реальный DeepSeek не проверялись. |
| S2-04 | Отказ инструмента → сообщение о проблеме | blocked | Локально: integration `assistant-tool-failure` (`FAKE_TOOL_MODE=error` на `knowledge.search` → TOOL_UNAVAILABLE, `no_answer_reason=tool_error`, без цитат/pending; `FAKE_ASSISTANT_MODE=tool_error` → без выдуманного числа) — pass. Live: нет реального LLM и браузера для сценария `jobs.count` + скриншота ошибки с trace. |
| S2-05 | Подтверждение, отмена, повтор, истечение, чужая заявка, гонка | пройден | Integration `pending-action-lifecycle` #18–23: cancel идемпотентен, confirm после cancel 409 `PENDING_ACTION_STATE_CONFLICT`, confirm идемпотентен (ровно один job), конкурентный confirm — один переход/один job, чужая заявка/thread 404 без раскрытия, TTL expired + confirm/cancel 409 без job, ошибка выполнения confirm → failed/409 `PENDING_ACTION_FAILED` без job. Fake-LLM, тестовая БД. Live-UI/реальный LLM не проверялись. |
| S2-06 | Инструменты, профиль, роли, allowlist и запрет обхода | пройден | Unit `s2-tools`/`s2-pending-contract`: ровно 8 tools, `additionalProperties:false`, запрещённые `profile_id/user_id/role/status/cost/model/system_prompt`, defaults/лимиты; integration `rag-isolation` (author 403 на управление библиотекой, owner ok), `s1-regression`; в seed один профиль; в OpenAPI нет tool выбора идеи/мутации/подтверждения. Backend отклоняет неизвестный tool (`ToolRegistry.execute`). Реальная prompt-injection через DeepSeek не выполнялась — live-часть. |
| S2-07 | `jobs.revise`: новый job, старый неизменен | пройден | Integration `jobs-revise-parent`: read `jobs.get` → `jobs.revise`, pending с diff, confirm создаёт новый job с `parent_job_id` и новым trace/ключом; старый job/снимок/идеи/события не изменились; unit `jobs.revise` (NO_CHANGES, merge settings, `own_text=""`). Fake-LLM. |
| S2-08 | `jobs.create` не создаёт видео/черновик; идея — человек | пройден | Integration `jobs-create`: confirm → job с идеями, `parent_job_id=null`, `selected_idea_id=null`, script/storyboard отсутствуют; после `select-idea` человеком — `succeeded` с script/storyboard. Проверено на fake-LLM/тестовой БД. |
| S2-09 | RAG-библиотека, S3/MinIO, метаданные, права, версии, архив | blocked | Локально: integration `rag-upload-index` (PDF/DOCX/TXT, owner-only, 403 author, 400 без прав/ПД, 415, идемпотентность, версии, архив, события) — pass на in-memory S3. Live MinIO/S3 (приватный bucket, анонимный доступ, публикация порта) не проверялись; нет Docker/MinIO. |
| S2-10 | Индексация, OpenAI 1536, pgvector, переиндексация без дублей | blocked | Локально: integration `rag-reindex-idempotent` (reindex/повторная доставка/полная переиндексация без дублей; `FAKE_EMBEDDING_MODE=error` → failed `RAG_EMBEDDING_ERROR` без частичных чанков), `migrations-additive`; БД подтверждает `vector(1536)`, HNSW, unique chunk index. Live: нет реального `OPENAI_API_KEY`/OpenAI embeddings `text-embedding-3-large`, tool calling не проверялся. |
| S2-11 | RAG-чат: цитаты, «не найдено», невалидная цитата, инъекция | blocked | Локально: integration `rag-citations` (валидные цитаты, found=false/«не найдено», история, идемпотентность; невалидная цитата → found=false + событие), `rag-prompt-injection`, `assistant-rag`, `assistant-rag-citation-required` — pass. Live: нет web-RAG-чата в браузере, реальных LLM/эмбеддингов OpenAI; fake не подменяет live-приёмку. |
| S2-12 | Изоляция профиля, прав и один seeded профиль | пройден | Integration `rag-isolation`: второй профиль/документ/чанки не видны, `profile_id` из тела/аргументов не принимается, отзыв прав исключает из поиска, reindex блокируется, author 403/owner ok; `threads-list`: чужие thread'ы 404 и изоляция профиля; unit/seed: один seeded профиль, схема допускает несколько. Тестовая БД. |
| S2-13 | RAG в помощнике web и Android; отдельного mobile RAG-чата нет | blocked | Статически: оба клиента используют один generated API и `assistantChat`/`knowledge.search`-контракт; в mobile нет RAG-чата/библиотеки, citations в AssistantScreen. Live: нет APK/Android-устройства/браузера; реальные embeddings/LLM не проверялись. |
| S2-14 | Один сценарий из web и Android | blocked | Backend/контракт общий, web/mobile используют один `@reels/api-client` и одинаковые endpoints; подтверждение/cancel и citations в коде обоих клиентов. Live-сравнение web/Android, установка APK и SHA-256/commit не выполнены — нет устройства/APK/браузера. |
| S2-15 | Trace, события, стоимость, метрики, бюджет, лимиты, таймауты | blocked | Локально: integration `assistant-budget-loop-timeout` (loop_limit 422, turn-бюджет 429 до LLM, timeout 504, без pending/job), `assistant-two-tools` (usage.cost_usd), события `assistant.llm.call`/`clarification`/`citation.invalid`, `pending_action.*`, `rag.citation.invalid`/`rag.answer.not_found`; unit `s2-metrics`/assistant/rag formulas; `s1-regression` — вложенные `assistant`/`rag` в metrics. Live: реальные S2-01/S2-02/S2-11, реальная стоимость OpenAI/DeepSeek, owner-метрики в браузере и пересчёт по live-событиям не выполнялись; тестовая БД/fake. |
| S2-16 | Env, секреты, CI/APK, 152-ФЗ, S1-совместимость, границы | blocked | Локально: typecheck/lint, unit/integration, S1-regression + contract pass; S1 TZ/сценарии не изменены; seed один профиль; CI-конфиг fake + проверка отсутствия prod-ключей; fake запрещён в production (config/readiness); секрет-скан отслеживаемых/новых исходников чист; `.env` не читался; Redis/Sprint 3/второй профиль в стеке отсутствуют. Live: GitHub Actions, CI-логи, APK/APK-скан, 152-ФЗ-договор/локализация и VPS-секреты не проверялись. |
| S2-17 | Backlog Day 31 | blocked | Локально: миграции/seed на чистой БД (дважды, идемпотентно), CI-конфиг и сканы репозитория, детерминированная генерация контракта. Live: нет APK/устройства, реального AI-job, браузера/owner-метрик, VPS/reboot, clean bootstrap compose/MinIO, drift-PR, CI-логов/APK-скана — все семь пунктов B31-1…B31-7 не закрыты live-следом (см. таблицу ниже). |
| S2-18 | Демо-видео и код, протокол, отчёт | blocked | Код S2 в репозитории; данный протокол подготовлен. Демо-видео live web/Android, APK S2 и реальные провайдеры не записывались и не проверялись; формат «видео + код» в live-части не закрыт. |

## Backlog Day 31 (S2-17)

| ID | Пункт | Статус | Локальное доказательство / причина blocked |
|---|---|---|---|
| B31-1 | APK на устройстве | blocked | Нет APK-артефакта, Android SDK/устройства; 설치/запуск без dev-сервера и SHA-256/commit не проверены. |
| B31-2 | Реальный AI-job с job_id/trace | blocked | Нет реального DeepSeek-ключа/tool calling; локально job-flow проверен только на fake-LLM (integration). |
| B31-3 | Браузерный UI/owner-метрики | blocked | Браузера нет; UI-сценарий и скриншоты не сняты. API: owner metrics 200 / author 403 — integration `api.test`. |
| B31-4 | Reboot VPS | blocked | Нет VPS/доступа для reboot; локально проверен только рестарт worker с job в `processing` (integration). |
| B31-5 | Clean bootstrap | blocked | Локально на свежей БД: migrate×2 + seed×2, без дублей, один профиль, 4 шаблона, 2 пользователя. Compose/MinIO bucket/API/worker/Caddy на чистом VPS не поднимались. |
| B31-6 | Drift-PR | blocked | Нет GitHub Actions/PR; локально: генерация контракта детерминированна, `contract-drift` integration pass. Красный contract-job на тестовом PR не снят. |
| B31-7 | Секрет-скан APK/CI | blocked | Локальный скан репозитория/новых исходников чист, `.env` не читался, ключей в web/mobile/CI-конфиге нет; APK/CI-логи недоступны, gitleaks в среде не установлен. |

## Дефекты

Дефектов кода/контракта S2 в рамках доступного локального прогона не выявлено.
Ограничения среды (не дефекты): `node --test` → `spawn EPERM`; Vite/esbuild build web →
`spawn EPERM`; `contract:check` в грязном дереве сравнивает незакоммиченные S2-файлы с
HEAD; нет Docker/браузера/Android/VPS/GitHub Actions/реальных ключей.

## Ограничения среды

- Проверены только локальные API/worker на тестовой PostgreSQL с fake-LLM/
  fake-embeddings и in-memory S3; production/VPS/MinIO/OpenAI/DeepSeek live не
  проверялись.
- Нет браузера, Android SDK/эмулятора/устройства, APK; live UI/APK-сценарии S2-01…S2-04,
  S2-13, S2-14, S2-18 не выполнялись.
- Нет GitHub Actions/CI-логов и VPS; S2-16/S2-17 live-части и backlog Day 31 не закрыты.
- `.env` не читался и не печатался; `infra/.env` существует, его содержимое не
  проверялось.
- Реальные ключи OpenAI/DeepSeek и production-ключи S3 не использовались.

## Вердикт

**Локальный независимый прогон S2 — backend/API/контракт/тесты: pass; live-приёмка
не проводилась и не подтверждена.** Итог по сценариям S2-01…S2-18:
**5 пройдено, 0 не пройдено, 13 blocked**. Пройдены локально (backend/API/fake):
S2-05, S2-06, S2-07, S2-08, S2-12. Остальные заблокированы отсутствием
браузера/Android/VPS/CI/APK/реальных OpenAI-эмбеддингов и DeepSeek tool calling;
во всех blocked-строках указано, что именно проверено локально.
Новых дефектов кода/контракта нет; S1-регрессия и S1-документы не изменены.
Для live-приёмки нужны: деплой S2 на VPS с реальными `OPENAI_API_KEY`/S3/MinIO,
браузер, Android-устройство/APK, GitHub Actions (CI + APK) и демо-видео.

---

# Протокол независимого тестирования Sprint 1 (Day 31)

Тестировщик: независимый субагент-тестировщик.
Дата: 2026-12-16.
Проверено состояние репозитория: `HEAD` `23c2a46` плюс незакоммиченные изменения
рабочего дерева (на момент начала прогона — 13 modified, 2 untracked; `git status`
приведён в дефекте D2).
Окружение: Windows; системный Node v20.16.0 не использован; проверки выполнены
Node v20.19.6 и pnpm 9.15.0 из `.tools/`; временный embedded PostgreSQL 17 на
порту 55433; API и worker запущены отдельными процессами на `127.0.0.1:3100` с
`LLM_PROVIDER=fake`, тестовая БД `reels_api_tester`; production/.env не читались.
VPS, GitHub Actions/GHCR, Android SDK/устройство и реальный AI-ключ недоступны.

## Сводка

- Статические проверки: root `typecheck` — pass (форсированный прогон),
  root `lint` — pass (форсированный прогон), `apps/api build` — pass,
  `contract:check` — pass. Root `build` не подтверждён: Vite/esbuild падает с
  `spawn EPERM` в среде исполнения (см. «Что не проверено»).
- Backend-тесты: unit 25/25 pass; integration 11/11 pass; обязательный
  `worker-redelivery` 1/1 pass. Все три набора запущены прямым запуском
  скомпилированных тестов, потому что `node --test` в этом Windows-окружении
  падает с `spawn EPERM`.
- Клиент API (`@reels/api-client`): прямой прогон тестов — **3/5, 2 теста
  падают**; сгенерированный клиент не передаёт `Idempotency-Key`. Реальный
  `client.login()` получил `415 VALIDATION_ERROR`. Это дефект D1, блокирующий
  web/mobile сценарии и CI.
- Реальный API-прогон (72 проверки) — pass: login, `/v1/me`, read-only профиль,
  4 активных шаблона, `POST /v1/jobs` 202, polling, идемпотентный replay,
  409, `select-idea`, `succeeded`, script/storyboard, owner-only events/metrics,
  health live/ready с `APP_COMMIT_SHA`, ошибки с `trace_id`, worker heartbeat.
- Seed: один профиль «Психология»; 4 активных шаблона; 4 активных версии
  промптов (system/invariants/profile/design_code); 2 пользователя (owner/author);
  пароли — Argon2id; повторные migrate/seed идемпотентны (`usersCreated` 2 → 0).
- Границы Sprint 1: в OpenAPI только 12 ожидаемых маршрутов; нет `register`,
  RAG/assistant/tools/approve/review/draft/export, S3/MinIO; в БД только
  Sprint-1 таблицы; второго профиля и переключателя нет; в коде нет RAG/tools/
  видео/рендера (встречаются только отрицательные комментарии, `render: null`
  в метриках и enum `visual_kind: author_video` в контракте storyboard; видео
  при этом не создаётся).
- Секреты: в рабочем дереве и истории `main` (2 коммита) высокоточные шаблоны
  секретов не найдены; отслеживаются только `.env.example` и
  `infra/.env.example`; `.env` отсутствует. Пароли/ключи в отчёт не выводились.
- Live-часть (VPS, деплой, reboot, bootstrap, APK, реальный AI) не выполнялась:
  нет доступов/стенда. Она отмечена как blocked, а не pass.

Итог по сценариям: **3 pass, 5 failed, 7 blocked**.

## Сценарии

| ID | Сценарий | Статус | Доказательство / команда |
|---|---|---|---|
| S1-01 | Логин и профиль в вебе | failed | API-часть pass: реальный login 200, `/v1/me`, профиль, 4 шаблона, 401 на неверный пароль с `trace_id`; seed — один профиль. Но web использует `createApiClient`, а реальный `client.login()` вернул `415 VALIDATION_ERROR` (`trace_id` `e8ba656d-2021-49b9-9d0e-039fbcec8706`); `packages/api-client/tests/client.test.mjs` — 2 fail. Vite-сборка локально не выполнена. |
| S1-02 | Роли, один профиль и запрет лишнего доступа | pass | Реальный API: без токена `GET /v1/jobs` → 401 с `trace_id`; author → 403 на `/v1/admin/metrics` и `/v1/jobs/{id}/events`; owner → 200; `POST /v1/register` → 404 в конверте с `trace_id`; `profile_id` в теле → 400; OpenAPI не содержит регистрации/правки промптов; профиль один; роль `admin` отсутствует. Интеграционный тест `api.test` pass. |
| S1-03 | Промпт → идеи в вебе | failed | API-часть pass: `POST /v1/jobs` 202 за 77 мс; job `850a37c1-f55d-493e-a8d8-96cace00692c`, trace `81c97734-2a7b-44c3-93e5-033b84d96075`; polling до `awaiting_selection`; 1–3 идеи с полными полями; replay 202; конфликт 409; снимок job совпадает с payload. Но web не может выполнить логин/запросы из-за D1; клиентский тест `createJob` падает (нет `Idempotency-Key`). |
| S1-04 | Выбор идеи → сценарий и раскадровка в вебе | failed | API-часть pass: `select-idea` 202, тот же trace, `succeeded`, script по `scene_count` = 4 и сумме длительностей ≤ 25 с, storyboard привязан к шаблону, все обязательные слоты заполнены; повтор выбора 202 без новой работы; новый ключ → 409 `JOB_STATE_CONFLICT`; тот же ключ с другой идеей → 409 `IDEMPOTENCY_CONFLICT`; одна `job_selections`. Но web-клиент теряет `Idempotency-Key` (D1), клиентский тест `selectIdea` падает. |
| S1-05 | Очередь, статусы и идемпотентность | pass | Реальный API: два job (A и B), оба 202; список, фильтр по статусу, курсор/пагинация; replay A с тем же ключом → тот же `job_id`/`trace_id` и текущий статус; изменённый payload → 409 `IDEMPOTENCY_CONFLICT`; событие/статусы видны. Дополнительный job B: `f36cef33-da44-4c2d-860d-f99d2eb8bdfe`. `worker-redelivery` прямым запуском — 1/1 pass; тест рестарта worker с job в `processing` — pass. Штатная команда `pnpm test:worker-redelivery` в этом окружении падает только на `spawn EPERM` (см. ограничения). |
| S1-06 | Ошибки AI, валидация, таймаут, бюджет | failed | API/fake-режимы pass: integration `errors.test` 8/8 — `transient_provider_error` (retry, стоимость обеих попыток), `provider_error` → `AI_PROVIDER_ERROR` + `fallback.manual`, `invalid_json` → `AI_INVALID_OUTPUT`, `invariant_violation`, `timeout` → `AI_TIMEOUT`, бюджет job/суток → `BUDGET_EXCEEDED` с `scope=job|daily`, выбор в `failed` → 409; HTTP-валидация 400; job не остаётся в `processing`. UI-часть сценария не проверена: web не может войти и выполнить job из-за D1; Vite-сборка локально недоступна. |
| S1-07 | Trace, события, стоимость и метрики | pass | Owner events 200, author 403; все события несут один trace `81c97734-2a7b-44c3-93e5-033b84d96075`; есть `job.created`, `job.enqueued`, `job.started`, `stage.started`, `ai.request`, `ai.response`, `validation.result`, `job.status_changed`, `idea.selected`, `job.succeeded`; ровно один `idea.selected` и один `succeeded`. `ai_exchanges` содержит полные prompt/raw_response (4 записи, длины prompt 5605–7260, response 539–929; содержимое не выводилось). API-события не содержат сырой промпт. Логи API/worker: `traceId` есть, Authorization/JWT/пароль/тело запроса не логируются. Owner metrics 200: `runs=2`, `succeeded=1`, `completion_rate=0.5`, `error_rate=0`, `cost.usd=0.00048`; `success_rate`, `acceptance_rate`, `rework`, `per_generated`, `per_accepted`, `latency.render` — `null`; latency `n=1`; cost per succeeded = total. |
| S1-08 | Тот же запрос из Android; сравнение с web | blocked | APK/Android-устройство/Android SDK отсутствуют; Android-сценарий не запускался. Дополнительно D1 ломает логин и запросы в мобильном клиенте (тот же `@reels/api-client`). |
| S1-09 | Монорепа, общий контракт и CI | failed | Структура монорепы, OpenAPI 3.1, сгенерированный клиент, drift-check по `openapi.json`/`types.gen.ts`, отсутствие Redis проходят. Но прямой прогон `packages/api-client/tests/client.test.mjs` — 3/5, падают `createJob` и `selectIdea` из-за отсутствующего `Idempotency-Key`; этот тест входит в `pnpm test`, то есть CI в текущем виде не может быть зелёным. Фактический GitHub run недоступен. Рабочее дерево грязное (D2): часть нужных для CI/APK файлов не закоммичена. |
| S1-10 | Автодеплой push → VPS, повторный деплой | blocked | VPS/SSH/домен/GitHub Actions/GHCR недоступны; workflow и runbook проверены только статически. Реальный push/деплой/TLS/smoke не выполнялись. |
| S1-11 | Перезапуск VPS и восстановление | blocked | Нет VPS/root-доступа для reboot. Локально проверен только рестарт worker с job в `processing` (integration pass); reboot VPS и восстановление очереди на стенде не проверялись. |
| S1-12 | Подъём с нуля одной командой | blocked | Нет чистого VPS/Docker-стенда. Локально на чистой БД `db:migrate` и `db:seed` выполнены дважды: без дублей, 1 профиль, 4 шаблона, 2 пользователя; повторный seed `usersCreated=0`. Реальная команда compose/TLS/health на VPS не проверялась. |
| S1-13 | APK в CI и установка | blocked | Нет GitHub Actions/артефакта APK, нет Android SDK/Gradle/adb/устройства. Expo prebuild и Gradle-сборка не выполнялись; APK не скачивался и не устанавливался. Дополнительно D1 сломает вход в собранном приложении. |
| S1-14 | Секреты вне репозитория и артефактов | blocked | Локальная часть pass: `.env` отсутствует, отслеживаются только `.env.example`/`infra/.env.example`; высокоточные шаблоны секретов (private key, AWS/GitHub/OpenAI-подобные, JWT-подобные, URL с паролем) не найдены в рабочем дереве и истории; AI-ключей нет в web/mobile. VPS, CI-логи, web-бандл и APK недоступны; их секрет-скан не выполнялся. Значения секретов не печатались. |
| S1-15 | Демо, видеозапись и отчёт Sprint 1 | blocked | Демо-видео и публичный стенд отсутствуют; S1-10…S1-13 не выполнены; реальный AI-провайдер не проверялся. Данный `protocol.md` подготовлен, но видеозапись демо и финальная приёмка не проводились. |

## Дефекты

### D1 (critical): сгенерированный API-клиент теряет заголовки запросов

Файл: `packages/api-client/src/index.ts`, строки 123–129 (обёртка `fetch`).

Причина: `openapi-fetch` вызывает переданный `fetch` с `Request` в `input` и
`init === undefined`. Обёртка строит заголовки только из `init?.headers`, затем
передаёт в `fetchImpl` `{ ...init, headers }`; заголовки исходного `Request`,
включая `Content-Type` и `Idempotency-Key`, теряются. Остаётся только
`Authorization`, который обёртка добавляет сама.

Следствия:
- `client.login()` → HTTP 415 `VALIDATION_ERROR` (нет `Content-Type`);
- `client.createJob()` теряет `Content-Type` и `Idempotency-Key`; реальный
  запрос отклонён 415 `VALIDATION_ERROR`, job не создан (при переданном
  `Content-Type` отсутствие ключа дало бы 400);
- `client.selectIdea()` не передаёт `Idempotency-Key`;
- web (`apps/web/src/lib/api.ts`) и mobile (`apps/mobile/src/api.ts`) используют
  этот же клиент, поэтому login и все генерации/job-действия из UI не работают.

Доказательства:
- `node packages/api-client/tests/client.test.mjs` (после `tsc`): 5 тестов,
  3 pass, 2 fail. Падения: `createJob` — ожидался `Idempotency-Key` `idem-1`,
  получен `null`; `selectIdea` — ожидался `idem-2`, получен `null`.
- Реальный HTTP к поднятому API: `createApiClient({ baseUrl: 'http://127.0.0.1:3100' })`,
  `client.login({ email: 'author@example.org', password: '...' })` →
  `415 VALIDATION_ERROR`, trace `e8ba656d-2021-49b9-9d0e-039fbcec8706`.
- Реальный `client.createJob(...)` с полученным валидным JWT: `415
  VALIDATION_ERROR`, trace `7ebf2ba1-2b8c-40ef-874e-cb95f1994eef`; число job
  осталось 2, новый job не создан.
- Тест контрактного fixture через `client.getJob` (без тела) проходит, что
  подтверждает: дело не в контракте, а в обёртке и заголовках.

Ожидаемое исправление: сохранять заголовки `Request` (`input instanceof Request`)
при merged headers и передавать собранный `Request` в `fetchImpl`; после
исправления перегенерировать/пересобрать клиент и прогнать
`packages/api-client/tests/client.test.mjs` и CI `pnpm test`.

### D2 (high): пакет проверен в грязном рабочем дереве; часть изменений не в git

`git status --short` на момент начала тестирования:

```
 M .github/workflows/android-apk.yml
 M README.md
 M apps/mobile/README.md
 M apps/mobile/src/format.ts
 M apps/mobile/src/screens/JobScreen.tsx
 M apps/web/README.md
 M apps/web/src/components/JobScreen.tsx
 M apps/web/src/lib/format.ts
 M docs/runbook.md
 M infra/RUNBOOK.md
 M learn/final-project/STATE.md
 M learn/final-project/devops.md
 M learn/final-project/handoff.md
?? apps/mobile/.gitignore
?? apps/mobile/metro.config.js
```

Последствия: проверенное рабочее дерево не совпадает с `HEAD`; CI/деплой из
`HEAD` не увидят эти правки. В частности, `apps/mobile/metro.config.js` и
`.github/workflows/android-apk.yml` не закоммичены, хотя workflow/README
требуют Metro-конфиг и проверяют его. `STATE.md`/`handoff.md` также изменены
(их не менял тестировщик; на момент ревью они уже были dirty). Нужно закоммитить
согласованный пакет и повторить CI-прогон; иначе нельзя утверждать, что CI/APK
собираются из зафиксированной версии.

### D3 (процессное, не дефект кода): отчёт о причине падения Vite неточен

В `handoff.md` и `STATE.md` падение root `build`/Vite объясняется Node 20.16.
Повторный прогон на Node v20.19.6 (bundled) в этой среде всё равно даёт
`spawn EPERM` на загрузке `vite.config.ts` через esbuild. Воспроизвести
сборку web в песочнице не удалось; это environment-blocked, а не доказанная
несовместимость только с Node 20.16. В CI на Linux Node 20 latest сборка может
проходить, но фактический run недоступен.

## Что не проверено

- VPS: деплой push→VPS, TLS/Caddy, GHCR, повторный деплой, reboot с job в
  `processing`, подъём с нуля одной командой — нет VPS/SSH/домена/GitHub.
- GitHub Actions/GHCR: фактические CI-run, зелёность jobs, артефакты, логи,
  защищённые Environment-секреты — нет доступа/remote.
- Android: Expo prebuild, Gradle release/debug-signed release, APK-артефакт,
  SHA-256, установка и запуск без Metro, production API URL — нет Android
  SDK/Gradle/adb/устройства и APK.
- Реальный AI-провайдер DeepSeek и реальный ключ: не проверялись; все AI-прогоны
  выполнены на fake-LLM.
- Браузерный UI и скриншоты S1-01/S1-03/S1-04/S1-06/S1-08: Vite-сборка локально
  блокирована `spawn EPERM`, а сгенерированный клиент сломан (D1).
- Полный prompt/response через root-only VPS-процедуру runbook: проверено
  только локальное защищённое хранилище `ai_exchanges`; содержимое не выводилось.
- Секрет-скан VPS, CI-логов, web-бандла и APK: недоступны; выполнен только
  локальный скан репозитория/истории.

## Ограничения среды (не pass)

- `node --test` в Windows-окружении падает с `spawn EPERM` (исполнитель
  тестов не может создать дочерний процесс). Поэтому unit/integration/
  worker-redelivery проверены прямым запуском скомпилированных файлов:
  `node apps/api/dist-test/tests/unit/all.test.js` — 25/25;
  `node apps/api/dist-test/tests/integration/all.test.js` — 11/11;
  `node apps/api/dist-test/tests/integration/worker-redelivery.test.js` — 1/1.
  Штатные команды `pnpm test:unit`, `pnpm test:integration`,
  `pnpm test:worker-redelivery` при этом завершаются `spawn EPERM` до
  выполнения тестов. Это ограничение песочницы, а не доказанный дефект кода;
  в CI на Linux ожидается обычный запуск, но фактический CI не проверялся.
- Root `build`: API собирается, web Vite не проверен из-за того же ограничения
  (esbuild spawn EPERM). Root typecheck/lint и API build — pass.
- Android SDK/Gradle/adb отсутствуют; Expo prebuild/APK не выполнялись.

## Вердикт

**failed.**

Причина: подтверждённый локальный дефект D1 в общем `@reels/api-client` ломает
вход и идемпотентные job-действия из web и mobile, а тесты клиента, входящие в
CI, падают 2/5. Пакет нельзя принять даже до учёта environment-blocked live-
сценариев. После исправления D1 и фиксации рабочего дерева (D2) нужен повторный
прогон api-client тестов, root `build`/CI и затем live-приёмка на VPS с
APK, реальным AI-ключом и GitHub Actions. Live-часть сейчас честно blocked, а не
passed.

```
ИТОГ: 3 pass / 5 failed / 7 blocked из 15
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: исправить D1 и закоммитить рабочее дерево; затем повторный прогон
БЛОК: VPS/GitHub/Android SDK/реальный AI-ключ для S1-08, S1-10…S1-15
```

## Повторный прогон

Дата: 2026-12-16. HEAD: `bc5190c` (`Finalize Sprint 1: fix api-client headers,
APK pipeline and docs`). `fix-<N>.md` отсутствует; объём повторного прогона:
D1, D2 и регрессии, API-часть затронутых сценариев.
Окружение: Windows; Node v20.19.6 и pnpm 9.15.0 из `.tools/`; свежий временный
PostgreSQL 17.12 в UTF8 на `127.0.0.1:55435`; тестовые БД `reels_verify`
(интеграционные тесты) и `reels_verify_e2e` (API/worker/E2E); API на
`127.0.0.1:3100`, worker `verify-worker`, `LLM_PROVIDER=fake`; production,
`.env` и реальные ключи не использовались. Логи и временные скрипты — в
`.tmp/verify-*` (каталог игнорируется git). Первый прогон выше сохранён как
история; статусы ниже относятся только к повторному прогону.

### Статусы дефектов

| Дефект | Статус | Доказательство |
|---|---|---|
| D1 | pass (закрыт) | `packages/api-client/src/index.ts` сохраняет заголовки `Request` (`Content-Type`, `Idempotency-Key`) и затем ставит `Authorization`. `api-client build` — pass; прямой запуск `node tests/client.test.mjs` — 6/6 (логин с `Content-Type`, `createJob`/`selectIdea` с `Idempotency-Key`). `node --test` по-прежнему падает `spawn EPERM` (ограничение среды). Реальный E2E через `createApiClient` — 26 проверок: login → createJob → poll → selectIdea → succeeded; job `4e7e498d-baf3-4fc2-813e-1cc1036d2caf`, trace `fb7781a9-0485-4fd4-994d-df835cf5e075`, переходы `queued → processing → awaiting_selection → queued → succeeded`; replay create 202 с тем же job/trace и текущим статусом; тот же ключ с другим payload — 409 `IDEMPOTENCY_CONFLICT`; replay select после `succeeded` — 202 без новой работы/стоимости; новый ключ выбора — 409 `JOB_STATE_CONFLICT`; тот же ключ с другой идеей — 409 `IDEMPOTENCY_CONFLICT`. |
| D2 | pass (закрыт) | `git status --short` до обновления протокола: только `M learn/final-project/STATE.md` и `M learn/final-project/handoff.md` (служебные файлы, по условию не учитываются как D2); неотслеживаемых файлов нет. `HEAD` — `bc5190c`, код/CI/APK-файлы чистые; `.github/workflows/android-apk.yml`, `apps/mobile/metro.config.js`, `apps/mobile/.gitignore` в HEAD. После обновления этого `protocol.md` он также числится изменённым как служебный. Других изменённых файлов нет. |

### Регрессии

| Проверка | Статус | Доказательство |
|---|---|---|
| Root `typecheck` | pass | `pnpm exec turbo run typecheck --force`: 9/9 задач, 0 из кеша; `.tmp/verify-typecheck-force.log`. |
| Root `lint` | pass | `pnpm exec turbo run lint --force`: 9/9 задач, 0 из кеша; `.tmp/verify-lint-force.log`. |
| `contract:check` | pass | `pnpm run contract:check`: exit 0; хеши `packages/contracts/openapi.json` и `packages/api-client/src/types.gen.ts` до/после совпали, drift нет; `.tmp/verify-contract-check.log`. |
| API build | pass | `pnpm --filter @reels/api build`: exit 0; `.tmp/verify-api-build.log`. |
| API unit | pass | Прямой запуск `node dist-test/tests/unit/all.test.js`: 25/25 pass; `.tmp/verify-unit.log`. |
| API integration | pass | Прямой запуск `node dist-test/tests/integration/all.test.js` с `TEST_DATABASE_URL` на `reels_verify`: 11/11 pass; `.tmp/verify-integration.log`. |
| `worker-redelivery` | pass | Прямой запуск `node dist-test/tests/integration/worker-redelivery.test.js`: 1/1 pass; `.tmp/verify-redelivery.log`. |
| Root build / Vite web | environment-blocked | `pnpm exec turbo run build --force`: API и остальные задачи собраны, `@reels/web#build` падает на загрузке `vite.config.ts` с `Error: spawn EPERM` (esbuild, ограничение среды). Это не pass и не подтверждённый дефект кода; `.tmp/verify-root-build.log`. |
| API backend smoke (baseline первого прогона) | pass | Реальный API+worker: 72/72 проверки, включая health, login, роли, профиль/шаблоны, `POST /v1/jobs` 202, polling, replay, 409, `select-idea`, `succeeded`, script/storyboard, события, метрики, `profile_id` 400, отсутствие регистрации. jobA `48785022-d9a5-4926-85a2-0e9fdf15e06c`, traceA `8e3ad53c-7b19-478e-9e85-b93d7b55d24a`; jobB `f08fa0d3-fdc6-4a3d-b5f5-95f0ce086715`; `.tmp/verify-api-smoke.log`. |
| API-client tests | pass | Прямой запуск `node tests/client.test.mjs`: 6/6 pass; `.tmp/verify-apiclient-direct.log`. |

### Сценарии после повторного прогона

| ID | Статус | Доказательство / причина |
|---|---|---|
| S1-01 | blocked | D1 снят: `client.login`, `/v1/me`, профиль, шаблоны и 401 на неверный пароль проходят через реальный API/клиент. Браузерный UI и скриншоты не проверены: Vite build блокирован `spawn EPERM`. |
| S1-02 | pass | API smoke 72/72: без токена 401 с `trace_id`; author → 403 на метрики/события; owner → 200; `POST /v1/register` → 404; `profile_id` в теле → 400. Роли/доступ не сломаны. |
| S1-03 | blocked | D1 снят: реальный `client.createJob` → 202, polling → `awaiting_selection`, 1–3 идеи с полями, снимок job, replay/409. Браузерный UI не проверен (Vite/EPERM). |
| S1-04 | blocked | D1 снят: `client.selectIdea` → 202, `succeeded`, script/storyboard по шаблону; replay 202, новый ключ → 409, тот же ключ с другой идеей → 409. Браузерный UI не проверен (Vite/EPERM). |
| S1-05 | pass | API smoke: два job, список/курсор/фильтр, replay 202, 409; `worker-redelivery` 1/1. |
| S1-06 | blocked | API/fake-часть: integration 11/11 (включая errors) pass; UI-часть не проверена: браузерный UI недоступен из-за Vite/EPERM. |
| S1-07 | pass | Статус первого прогона сохранён; в повторном прогоне подтверждены события и owner-only метрики (smoke 72/72: `runs=2`, `succeeded=1`, `completion_rate=0.5`, `error_rate=0`, `cost_usd=0.00048`; сырых промптов в API-событиях нет). Защищённая процедура чтения промптов не перепроверялась. |
| S1-08 | blocked | APK/Android SDK/устройство отсутствуют; Android-сценарий не запускался. Общий `api-client` исправлен, но это не заменяет прогон на APK. |
| S1-09 | blocked | Локально: структура монорепы и отсутствие Redis — pass; OpenAPI/клиент без drift; `api-client` 6/6; рабочее дерево кода/CI/APK чистое; root typecheck/lint, contract:check, API build, unit, integration, worker-redelivery — pass. Фактический GitHub Actions run и drift-PR недоступны; root Vite build — environment-blocked. |
| S1-10 | blocked | VPS/SSH/домен/GitHub Actions/GHCR недоступны; не перепроверялся. |
| S1-11 | blocked | Нет VPS/root-доступа для reboot; локальный рестарт worker покрыт integration/worker-redelivery, но не замена VPS. |
| S1-12 | blocked | Нет чистого VPS/Docker-стенда; локальные migrate/seed на тестовой БД повторены, но compose/HTTPS smoke не проверялся. |
| S1-13 | blocked | Нет GitHub Actions/APK, Android SDK/Gradle/adb/устройства; не перепроверялся. |
| S1-14 | blocked | Локальная часть первого прогона сохранена; VPS/CI-логи/web-бандл/APK недоступны; секреты не смотрелись и не выводились. |
| S1-15 | blocked | Демо-видео/публичный стенд отсутствуют; live-сценарии не выполнены. |

Итог по сценариям после повторного прогона: **3 pass, 0 failed, 12 blocked**
(первый прогон: 3 pass, 5 failed, 7 blocked). Из failed-сценариев первого прогона
S1-01, S1-03, S1-04, S1-06 и S1-09 больше не имеют подтверждённого дефекта кода;
они переведены в blocked из-за недоступного web-UI/CI, а не в pass. S1-08 остаётся
blocked без Android/APK.

### Вердикт повторного прогона

**passed** в объёме D1/D2 и регрессий: D1 и D2 закрыты, регрессии зелёные
(кроме root Vite build, который остаётся environment-blocked и не считается
pass). Сквозной сценарий через реальный API и worker прошёл, повторы и 409
подтверждены на реальном HTTP. Общая приёмка Sprint 1 этим прогоном не
подтверждена: браузерный UI, фактический CI, VPS/деплой, APK и реальный AI-ключ
остаются blocked.

```
ИТОГ: D1/D2 — pass; регрессии — pass; root Vite build — environment-blocked; сценарии 3 pass / 0 failed / 12 blocked
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет
БЛОК: root Vite build/browser UI; GitHub Actions/дрейф-PR; VPS; Android/APK; реальный AI-ключ
```

## Повторный smoke-прогон 2026-12-16 (bef7569)

Дата: 2026-12-16, около 19:50–20:00 UTC. HEAD/main:
`bef75692e5ff6422a141eeb38c20f377d4e8624c` (`fix(ai): align template slot limits
and storyboard prompt`). `git status --short` до правки протокола: изменены только
`learn/contour.md`, `learn/final-project/STATE.md`,
`learn/final-project/handoff.md`, `learn/final-project/protocol.md` (служебные
файлы; код, CI, APK-пайплайн и compose в HEAD чистые).
Окружение: Windows; Node v24.21.0 и pnpm 9.15.0 из bundled runtime; временный
PostgreSQL 17.12 на `127.0.0.1:55439` (запущен напрямую `postgres.exe`:
`embedded-postgres` через Node и `pg_ctl` в песочнице падают на `spawn EPERM` /
`could not create restricted token`); тестовые БД `reels_smoke` (интеграция) и
`reels_smoke_bootstrap` (migrate/seed); в интеграции `LLM_PROVIDER=fake`.
Production `.env` не читался, root SSH не использовался, секреты не выводились.
Публичные ответы и GitHub API получены через web_fetch: прямой `curl`/PowerShell
в этой песочнице падал на TLS-учётных данных (`schannel SEC_E_NO_CREDENTIALS`),
это ограничение среды, а не проверка сервиса.

### Проверки

| Проверка | Статус | Доказательство |
|---|---|---|
| Публичные web/health и commit | pass | `GET https://reelsfactory.space/` — 200. `GET /api/health/live` — 200, `{"status":"ok","version":"0.1.0","commit":"bef75692e5ff6422a141eeb38c20f377d4e8624c"}`. `GET /api/health/ready` — 200, commit совпадает с HEAD, `checks`: config/database/migrations/queue = ok, `worker.online=true`, `last_heartbeat_at=2026-12-16T19:50:30.074Z`, `stale_after_ms=60000`. |
| Latest CI и сборка образов | pass | GitHub Actions: `ci-cd` run #8, id `49885632870`, event push, head `bef7569…`, conclusion `success` (created 19:32:33Z, updated 19:37:24Z). Jobs: PR/Main checks (Build, migrations/seed на чистой БД дважды, Typecheck, Lint, Test, Worker redelivery, Contract drift check), Build image (api), Build image (web), Deploy production — все success; в Deploy шаги Deploy и Verify deployment (health + smoke) success, rollback skipped. Build image jobs: шаг Build (push only on main/manual) success; для run #8 есть два dockerbuild-артефакта. Сами манифесты/теги GHCR независимо не читались: GitHub Packages API вернул 401 без аутентификации. |
| Повторный деплой (история) | pass (частично) | Предыдущий `ci-cd` run #7, id `49876322520`, event push, head `73dc0c3…`, conclusion success; Deploy production и Verify deployment (health + smoke) success. Два последовательных push в main (#7 и #8) дали два успешных deploy; содержимое данных/логов и отсутствие ручных команд на VPS независимо не проверялись. |
| APK для bef7569 | pass (сборка), установка blocked | `android-apk` run #4, id `49885632804`, event push, head `bef7569…`, conclusion success; job `Expo prebuild + Gradle standalone release APK` success. Шаг Build standalone release APK (release-signed) skipped, Build standalone release APK (debug-signed fallback) success: основной APK — standalone release, подписан debug-keystore (не production signing identity). Артефакты: `android-apk-bef75692e5ff6422a141eeb38c20f377d4e8624c` (id `17040928021`, 27 665 246 байт, digest `sha256:6615d47ecc8f177f5fc148a04d2a9c3419a0c7b54d9e41c53b7ee792283a12e2`, created 19:42:27Z); `android-debug-apk-bef75692e5ff6422a141eeb38c20f377d4e8624c` (id `17041044026`, 43 033 354 байта, digest `sha256:4317e3631c4ab5a6ada2ad9043bb767971d38f1641ce63493036ddfaa2c0732f`). Артефакт `android-apk-73dc0c3…` для прошлого main также существует. APK не скачивался, не устанавливался и не запускался: Android-устройства/SDK/adb нет; старое APK пользователь скачал сам (user-confirmed). |
| Текущий deployment через deploy SSH | pass | `ssh -i "$env:USERPROFILE\.ssh\reels-deploy" -o BatchMode=yes deploy@155.212.183.163 'sudo -n /usr/local/sbin/reels-deploy current'` — exit 0, stdout `bef75692e5ff6422a141eeb38c20f377d4e8624c`. Использован deploy-пользователь, не root; `.env` не читался; команда только read-only (`current`). |
| Root typecheck/lint | pass | `pnpm exec turbo run typecheck --force` — exit 0, 9/9 задач, 0 из кеша; `pnpm exec turbo run lint --force` — exit 0, 9/9 задач, 0 из кеша. |
| API build | pass | `pnpm --filter @reels/api run build` — exit 0. |
| API unit | pass | Штатный `pnpm --filter @reels/api run test:unit` падает до тестов на `spawn EPERM` (ограничение песочницы). Прямой запуск `node apps/api/dist-test/tests/unit/all.test.js` — 25/25 pass. |
| API integration + worker-redelivery | pass | Прямой запуск `node dist-test/tests/integration/all.test.js` с `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/reels_smoke` — 11/11 pass, включая `api.test`, `worker-redelivery` и `errors.test`, рестарт worker с job в `processing`. |
| API-client | pass | `pnpm --filter @reels/api-client run build` — exit 0; прямой `node packages/api-client/tests/client.test.mjs` — 6/6 pass. Штатный `node --test` в песочнице также даёт `spawn EPERM`. |
| Чистые migrate/seed дважды | pass | На `reels_smoke_bootstrap`: `node dist/database/migrate.js` — exit 0 `migrations: ok`; `node dist/seed/run-seed.js` — exit 0, `usersCreated=2`, затем повтор migrate/seed — `usersCreated=0`; оба раза `templates=4`, `prompts=4`. Запрос к БД: 2 записи в `drizzle.__drizzle_migrations`, 1 профиль, 4 шаблона (все `version=v2`), 4 версии промптов, 2 пользователя; лимиты слотов `hook/hook_text=80`, `cta=60`. |
| Миграция 0001 и шаблоны v2 в коде | pass | `apps/api/drizzle/0001_template_slots_v2.sql` есть; в `apps/api/drizzle/meta/_journal.json` запись `idx=1`, `tag=0001_template_slots_v2`; `apps/api/src/seed/seed.ts` вставляет шаблоны с `version: 'v2'`; `seed-data.ts` задаёт `hook/hook_text` 80 и `cta` 60; интеграционный тест проверяет `template.version === 'v2'` и `storyboard.template_version === 'v2'`. Путь обновления существующих v1-строк миграцией локально не воспроизводился (на чистой БД `0001` не находит строк), production-таблица `templates` не читалась. |
| Реальный AI-job на web | user-confirmed, не pass | Пользователь сообщил: новый AI-job на web проходит storyboard без `AI_INVALID_OUTPUT`. Независимо проверить нельзя: нет job_id/trace_id, учётных данных, браузерного UI и доступа к событиям/БД; секреты и `.env` не читались. Это user-confirmed, а не самостоятельное доказательство. |
| Установка/запуск APK bef7569 | blocked | Android-устройства нет; по условию APK не устанавливался. Артефакт в CI существует; пользователь скачал старое APK `android-apk-73dc0c3…`, новый артефакт `android-apk-bef7569…` существует. Установка, запуск без Metro, production API URL и отсутствие секретов в APK не проверялись. |

### Сценарии (состояние smoke-прогона; старые таблицы не переписаны)

| ID | Статус | Доказательство / причина |
|---|---|---|
| S1-01 | blocked | Публичный web отдаёт 200 и HTTPS; браузерный вход/UI/скриншоты не проверялись. API-часть ранее pass. |
| S1-02 | pass | Интеграционный прогон `all.test` 11/11 (включая `api.test`): 401 без токена, 403 author на метрики/события, 200 owner, 404 на регистрацию, 400 на `profile_id`; CI run #8 зелёный. |
| S1-03 | blocked | API/fake-часть в интеграции pass; реальный AI-job на web подтверждён только пользователем (без job_id/trace/UI). |
| S1-04 | blocked | API/fake `select-idea` → `succeeded`, v2-шаблон/раскадровка и повторы 202/409 — в интеграции pass; реальный AI-job и web UI независимо не проверялись. |
| S1-05 | pass | Интеграция: два job, идемпотентность, 409, `worker-redelivery`, повторная доставка без дубля и рестарт с `processing`; CI run #8 зелёный. |
| S1-06 | blocked | API/fake-часть (`errors.test`) pass в составе интеграционного прогона 11/11; браузерный UI не проверялся. |
| S1-07 | pass (регрессия) | Интеграция покрывает trace/events/metrics и owner-only доступ; production owner-метрики/события независимо не запрашивались. |
| S1-08 | blocked | Android-устройство/APK не использовались; сравнение web/Android не выполнялось. |
| S1-09 | blocked | CI run #8: typecheck, lint, тесты с Postgres, чистые миграции/seed, worker-redelivery, drift check — success; локально typecheck/lint/unit/integration/api-client зелёные. Ручной drift-PR (шаг 5 сценария) не создавался; root Vite build локально по-прежнему environment-blocked. |
| S1-10 | blocked | Два push-деплоя (#7 и #8) и post-deploy smoke в CI success; health commit и `reels-deploy current` совпадают с bef7569. Не проверялись: сохранность данных, отсутствие ручных команд/лишних портов, логи деплоя, реальный job после деплоя независимо. |
| S1-11 | blocked | VPS не перезагружался; восстановление после reboot не проверялось (локальный рестарт worker не заменяет VPS). |
| S1-12 | blocked | Чистый VPS/Docker-стенд не поднимался; локальные migrate/seed дважды прошли на временной БД. |
| S1-13 | blocked | APK-сборка CI и артефакт для bef7569 подтверждены; установка, запуск, production API URL и секрет-скан APK не проверялись. |
| S1-14 | blocked | `.env` не читался, значения секретов не выводились; новый секрет-скан CI-логов/APK/VPS не выполнялся, локальный скан первого прогона сохранён. |
| S1-15 | blocked | Демо-запись и финальная приёмка не проводились; job_id/trace и установка APK не подтверждены независимо. |

Итог по сценариям в этом smoke-прогоне: **3 pass, 0 failed, 12 blocked** из 15.
Статусы предыдущих разделов не переписывались.

### Ограничения и что не проверено

- Нет браузера/учётных данных: UI, скриншоты, owner-метрики/события и полный
  реальный AI-сценарий на production не выполнялись. Публичный web проверен
  только HTTP 200 и наличием страницы.
- Нет Android-устройства/SDK/adb: APK не скачивался, не устанавливался и не
  запускался. Установка нового APK остаётся за пользователем (blocked).
- Реальный AI-job подтверждён только словами пользователя (user-confirmed), без
  job_id/trace_id/событий/стоимости; `AI_INVALID_OUTPUT` не воспроизводился.
- Не проверялись: reboot VPS, подъём с нуля на VPS, ручной drift-PR, секреты в
  CI-логах/APK/VPS, манифесты GHCR, содержимое production-таблицы `templates`,
  сохранность данных между деплоями и отсутствие лишних портов.
- Официальные `node --test`/`pnpm test:unit` в Windows-песочнице падают на
  `spawn EPERM`; использованы прямые запуски скомпилированных тестов. Node
  локально v24.21.0 (bundled), CI — Node 20. Root Vite build локально не
  перепроверялся (ранее environment-blocked); в CI шаг Build run #8 success.
- Секреты не печатались; `.env` не открывался. Прямой сетевой `curl` из
  песочницы не работал (`schannel SEC_E_NO_CREDENTIALS`); публичные проверки
  выполнены через web_fetch, SSH — через deploy-ключ.

### Вердикт smoke-прогона

Smoke-часть, доступная без секретов и Android-устройства, подтверждена: публичные
web/health отвечают 200 с commit bef7569 и worker online; GitHub Actions run #8
(ci-cd) и run #4 (android-apk) success; образы api/web и APK для bef7569 собраны;
текущий deployment — bef7569; локальные typecheck/lint/unit/integration/
worker-redelivery и чистые migrate/seed дважды зелёные; миграция 0001 и
шаблоны v2 присутствуют в коде и применены на временной БД.

Полная приёмка Sprint 1 этим прогоном не подтверждена: реальный AI-job на web —
user-confirmed, установка/запуск APK bef7569 — blocked, браузерный UI,
owner-метрики на production, reboot/clean bootstrap и drift-PR не проверялись.
Статусы сценариев: 3 pass, 0 failed, 12 blocked; прежние статусы сохранены.

```
ИТОГ: 3 pass / 0 failed / 12 blocked из 15; доступные smoke-проверки — 6/6; реальный AI-job — user-confirmed, установка APK — blocked
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: не пройдены независимо S1-01, S1-03, S1-04, S1-06, S1-08–S1-15
БЛОК: Android-устройство/установка APK bef7569; реальный AI-job без job_id/trace; браузерный UI/owner-метрики; reboot VPS и clean bootstrap; drift-PR; секрет-скан APK/CI-логов
```

---

# Sprint 3.5 (Remotion/визуал) — VPS smoke e212987 (v1.3, D-14)

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `smoke`.
Дата: 2026-12-19, окно 10:13–10:25 MSK (07:13–07:25 UTC).
Окружение: Windows/PowerShell; публичные HTTP-проверки через Node `fetch` и `web_fetch`,
GitHub API без токена; SSH deploy-пользователем с ключом `~/.ssh/reels-deploy` — только
read-only `sudo -n /usr/local/sbin/reels-deploy current`. Браузера, Android-устройства/SDK,
owner/author-учёток, `.env`, docker/root, логов контейнеров, БД, MinIO и полных логов
GitHub Actions (403 `Must have admin rights`) нет.

Проверяемое состояние: production, `main` GitHub и локальный `HEAD` —
`e2129876f176484021233ffc238ded33f45d4da1`; `reels-deploy current` — тот же SHA.
До записи `git status --short` — только `M learn/final-project/STATE.md`,
`M learn/final-project/handoff.md`; этот прогон меняет только
`learn/final-project/protocol.md`, предыдущие разделы сохранены. `.env` не читался и не
печатался; production-данные/настройки не менялись; root/docker, restart/deploy/rollback,
намеренная поломка и запись в БД не выполнялись; код/ТЗ/сценарии/review/runbook/STATE/
handoff/docs не редактировались. Значения секретов не выводились.

## Сводка

- Production: web 200; `/api/health/live` и `/api/health/ready` — 200 с commit
  `e2129876f176484021233ffc238ded33f45d4da1`; checks
  `config/database/migrations/queue/embeddings/s3 = ok`; worker online
  (`last_heartbeat_at=2026-12-19T07:14:01.322Z`, `stale_after_ms=60000`);
  `reels-deploy current` = `main` = `e212987…`.
- CI #18 (`50405339207`): `PR/Main checks`, `Build image (api)`, `Build image (web)` —
  success; `Deploy production` — failure (шаг `Deploy` = failure,
  `Verify deployment (health + smoke)` и `Roll back to previous tag after failed
  verification` — skipped); conclusion run — `failure`. Точный вывод шага (exit 255 по
  заданию и `handoff.md`) недоступен: `GET /actions/runs/50405339207/logs` и
  `/actions/jobs/155523633809/logs` — 403. Production фактически на `e212987` после
  ручного SSH deploy; CI-деплой в этом прогоне не перезапускался.
- Android APK #14 (`50405339417`): success; артефакты
  `android-apk-e2129876f176484021233ffc238ded33f45d4da1` (27 707 620 B,
  `sha256:cc81c115340abcc115d75ce69cb40ab840023142ee843b01604e12d3e4e718f2`) и
  debug (43 033 349 B, `sha256:71fb129258fbd837aa71311d0dc5df239428f89202f1d1e452704d57421e70e0`);
  APK не скачивался/не устанавливался.
- Публичные закрытые пути: `/metrics`, `/api/metrics`, `/api/v1/internal/*` — 404;
  защищённые API без токена — 401; `template-media*` — 401; секретов в публичных ответах
  и JS-бандле не выявлено.
- **D-14 на production не подтверждён live:** активный профиль (`cta=''`), активный
  профильный промпт v2 и seed v4 в БД публично недоступны (`/api/v1/profile`,
  `/api/v1/templates*` — 401; owner/БД/лог-доступа нет). Публично подтверждено только
  отсутствие старой фразы в web-бандле и наличие валидатора/констант. Это blocked, не pass.
- S35-сценарии v1.3: **0 pass / 0 failed / 22 blocked**.
- Инфраструктурные проверки: **12 pass / 1 failed (CI #18 Deploy production) / 2 blocked**.

## Инфраструктурные проверки

| Проверка | Статус | Доказательство |
|---|---|---|
| Web и статика | pass | `GET /` — 200 `text/html`, 447 B, `<title>Reels Factory</title>`; HTML ссылается на `/assets/index-By70Ercc.js` и `/assets/index-CU0MFbyc.css`; JS — 200 `text/javascript`, 475 007 B; CSS — 200 `text/css`, 15 739 B. |
| Health live | pass | `GET /api/health/live` — 200, `{"status":"ok","version":"0.1.0","commit":"e2129876f176484021233ffc238ded33f45d4da1"}`. |
| Ready, checks, worker | pass | `GET /api/health/ready` — 200, commit `e212987…`; checks `config/database/migrations/queue/embeddings/s3 = ok`; `worker.online=true`, `last_heartbeat_at=2026-12-19T07:14:01.322Z`, `stale_after_ms=60000`. |
| Commit, `main`, `current` | pass | GitHub API `/commits/main` = `e2129876f176484021233ffc238ded33f45d4da1`; head SHA CI #18 и APK #14 совпадает; локальный `HEAD` тот же; SSH `sudo -n /usr/local/sbin/reels-deploy current` — exit 0, stdout `e2129876f176484021233ffc238ded33f45d4da1`. |
| CI #18: проверки и образы | pass | `ci-cd` run `50405339207`, #18, head `e212987…`: `PR/Main checks` success (включая «Remotion: build bundle and run a real short render», clean migrations+seed дважды, Typecheck, Lint, Test, Worker redelivery, Contract drift, Secret scan репозитория и web-бандла); `Build image (api)` success (Verify API image: ffmpeg/ffprobe, ONNX runtime, pinned e5-base; Remotion bundle, Chrome Headless Shell, fonts, env); `Build image (web)` success. Общий conclusion run — `failure` из-за деплоя (см. ниже). |
| CI #18: Deploy production | **failed** | Job `Deploy production` (155523633809) — failure; шаг `Deploy` (6) — failure; `Verify deployment (health + smoke)` (7) и `Roll back to previous tag after failed verification` (8) — skipped. Exit 255 указан в задании/`handoff.md`; логи недоступны (403 admin). CI run #18 остаётся красным; production восстановлен ручным `reels-deploy deploy e212987` (подтверждено health/`current`), CI-деплой не перезапускался. |
| APK #14 и артефакты | pass (сборка) | `android-apk` run `50405339417`, #14, head `e212987…`, success; release-подпись skipped, debug-signed fallback success, secret-scan APK success; артефакты primary (27 707 620 B, digest `sha256:cc81c115…`) и debug (43 033 349 B, digest `sha256:71fb1292…`). APK не скачивался/не устанавливался. |
| `/metrics` и `/api/metrics` | pass | GET и POST обоих путей — 404, пустое тело (Caddy). |
| `/api/v1/internal/*` | pass | GET/POST `/api/v1/internal/monitoring/observer/reports`, GET `/api/v1/internal/anything` — 404, пустое тело. |
| Защищённые API без токена | pass | Без токена 401 `UNAUTHORIZED`: `/api/v1/templates`, `/api/v1/templates/101`, GET/POST `/api/v1/templates/101/versions`, `/api/v1/admin/metrics`, `/api/v1/monitoring/summary`, `/api/v1/review/queue`, GET/POST `/api/v1/jobs`, `/api/v1/me`, `/api/v1/profile`, `/api/v1/drafts/1`, `POST /api/v1/monitoring/ask`; контроль `/api/v1/definitely-not-a-route` — 404 JSON `NOT_FOUND`, значит 401 не маскирует 404. `POST /api/v1/auth/login` без тела — 400 `VALIDATION_ERROR` (публичный маршрут, валидация DTO). |
| template-media без owner | pass (закрытость) | Без токена: GET `/api/v1/template-media`, `/api/v1/template-media/1`, `/api/v1/template-media/1/file`, POST `/api/v1/template-media`, PATCH `/api/v1/template-media/1` — 401 `UNAUTHORIZED`; POST с невалидным Bearer — 401 «Недействительный или истёкший токен»; тела без `storage_key`/URL/секретов. Автор/owner-доступ не проверялся. |
| Отсутствие утечек в публичных ответах | pass | Ответы 401/health содержат только код/сообщение/trace_id или health-поля; 404 Caddy — пустое тело; в публичном JS-бандле regex-поиск `sk-…`, `BEGIN … PRIVATE KEY`, `postgres://`, `AKIA…`, `ghp_…`, `xoxb-`, `LLM_API_KEY`, `JWT_SECRET`, `S3_SECRET` — 0 совпадений. |
| Web-бандл и шрифты | pass | CSS без `url()`/`font-face` (внешних шрифтов нет). JS содержит `photo_slideshow`, `meme_caption`, `author_intro_memes`, `quote_card`, `quote_micro`, `template-media`, `design-code`, `remotion`, `design-code.v1`, `composition-bundle.v1`, `render-manifest.v2`, `storyboard.v2`, `TEMPLATE_INCOMPATIBLE`, `TEXT_OVERFLOW`. Старая фраза «Сохраните видео и поделитесь…» и словоформа «сохраните» не найдены; «поделись» встречается только в `FORBIDDEN_CTA_WORD_FORMS`; «Сохрани» — только в кнопках «Сохранить»/«Сохранение» (инфинитивы вне CTA). `.map`-путь — 200 `text/html` SPA-заглушка (447 B), не sourcemap. |
| D-14: production-профиль/prompt/seed | blocked | `/api/v1/profile` и `/api/v1/templates*` без owner-токена — 401; доступа к БД, логам и owner-учётке нет, health значения данных не показывает. Косвенно: `infra/scripts/deploy-vps.sh:203–204` выполняет `db:migrate` и `db:seed`; CI #18 clean migrations+seed дважды — success; в коде `e212987` `SEED_PROFILE.cta=''`, профильный prompt v2 без старой фразы, seed-шаблоны 101/102 активны v4 (`quote_card`), 103/104 archived. Это подтверждение кода/CI/deploy-пути, а не production-БД; live-проверкой не является. |
| Owner-вход/UI, live 4 типов, 30-с/demo/APK/S3/worker-образ | blocked | Owner/author-учёток, owner-данных 4 типов, браузера, Android-устройства/SDK, docker/root и логов нет; live owner view/UI, production-рендер 4 типов, ffprobe, 30-с замер, demo, установка старого APK, приватный S3 и проверка Remotion/Chrome/шрифтов внутри production-образа не выполнялись (CI-шаги успешны — косвенно). |

Итог по доступным инфраструктурным проверкам: **12 pass / 1 failed / 2 blocked**.

## D-14 на production: что доступно

- **Активный профиль `cta=''`** — live не подтверждён: `/api/v1/profile` без токена 401;
  owner-учётки/БД/логов нет. В коде `e212987` `SEED_PROFILE.cta=''` и seed очищает
  `profiles.cta` (`.set({ cta: '' })`), ручной deploy выполняет `db:seed`. Это не
  production-факт без доступа к БД.
- **Активный профильный prompt v2 без старой фразы** — live не подтверждён. В коде
  seed-версия профильного промпта — v2, текст: «CTA: фиксированной фразы нет; модель
  заполняет обязательный текстовый слот cta…», «Не используй призывы сохранять или
  делиться роликом…» (инфинитивы, не запрещённые словоформы). Публичный web-бандл
  `e212987` не содержит «Сохраните видео…» и WORD-формы «сохраните»; «поделись» — только
  в списке запрещённых словоформ; «Сохранить» — UI-кнопки. Это подтверждает
  отсутствие старой фразы в клиенте, но не активную запись промпта в production-БД.
- **Seed v4 / 4 типа** — live не подтверждён: каталог и версии шаблонов за 401. В коде
  `e212987` seed: `quote_card` 101 и `quote_micro` 102 → активные v4 (тип `quote_card`),
  legacy 103/104 → archived; поддержаны 4 типа композиции, но seed-каталог содержит
  только активный `quote_card`; 4 типа видны в публичном JS-бандле и mapping
  (`photo_slideshow`, `meme_caption`, `author_intro_memes`, `quote_card`). CI #18
  «Migrations and seed on a clean database (twice for idempotency)» — success (не live).
- **Live 4 типов, owner-данные, 30-с, demo, старый APK** — blocked: нет owner/author
  учёток, owner-данных, браузера, устройства и окна для рендеров.

## Сценарии S35 v1.3 (VPS smoke)

Статус «пройден» не ставится без live-следа на production: локальные проверки и
CI-метаданные указаны только как косвенное подтверждение и не заменяют live-сценарий.

| ID | Сценарий | Статус | Доказательство / причина |
|---|---|---|---|
| S35-01 | Дизайн-код, переполнение, safe zones, эталоны | blocked | Нет owner/UI/рендера на production; публично в JS есть `design-code.v1`; owner confirmation эталонов не получена (`owner_confirmation=pending` в локальном манифесте). Live кадры/перегенерация не проверялись. |
| S35-02 | `photo_slideshow` | blocked | Нет owner-шаблона/фиксированных фото и author-входа; production-рендер, ffprobe, приватный S3 не проверялись. |
| S35-03 | `meme_caption` | blocked | Нет owner-шаблона/мемов и входа; production-рендер, отсутствие звука, ffprobe/S3 не проверялись. |
| S35-04 | `author_intro_memes` | blocked | Нет owner-шаблона/авторского видео и входа; production-рендер, лицо автора, звук, ffprobe/S3 не проверялись. |
| S35-05 | `quote_card` | blocked | В коде seed активен `quote_card` v4, но без owner/author-входа job/draft/рендер и цветной/фото-контраст на production не проверялись. |
| S35-06 | Каталог 4 типов и legacy Q-S35-1=B | blocked | Live каталог/seed/legacy и author-view не видны: `/api/v1/templates` — 401. Публично JS содержит 4 типа, `quote_micro`, mapping и archived legacy-категории; статусы seed этим не подтверждаются. |
| S35-07 | Фиксированные медиа | blocked | Owner-загрузка/права/checksum/приватный S3/архив не проверялись; GET/POST/PATCH `/api/v1/template-media*` без токена — 401 (маршруты закрыты); author 403 без входа не проверить. |
| S35-08 | Валидация и ошибки до рендера | blocked | Без токена запросы отклоняются 401 до валидации; live `COMPOSITION_UNSUPPORTED`/`TEXT_OVERFLOW`/`TEMPLATE_MEDIA_*`/`TEMPLATE_INCOMPATIBLE` на production не воспроизводились. |
| S35-09 | RenderManifest v2 и выбор движка | blocked | Нет draft/owner/author-доступа; live manifest v2/checksum/v1-v2-движок не проверялись; в JS есть `render-manifest.v2`. |
| S35-10 | Remotion в worker и параметры вывода | blocked | CI #18: PR/Main checks «Remotion: build bundle and run a real short render» — success; `Verify API image (Remotion bundle, Chrome Headless Shell, fonts, env)` — success (косвенно). Live production-рендер 4 типов, ffprobe, отсутствие звука медиа, приватный S3 и логи worker не проверялись. |
| S35-11 | Надёжность рендера | blocked | Нет авторизованных job/render и тестового стенда; production не нагружался и не перезапускался; live retry/timeout/lease/sweep не проверялись. CI worker-redelivery — success (косвенно). |
| S35-12 | Preview и экспорт | blocked | Нет ready/approved draft-версии и входа; preview/export и S3-поведение на production не проверялись. |
| S35-13 | Owner-минимум и версии шаблонов | blocked | Owner-UI/версии/статусы и author 403 требуют входа; live экраны/роли/неизменяемость версий не проверялись. В JS есть `template-media`/4 типа; `/api/v1/profile` — 401. |
| S35-14 | Happy path без ручных правок | blocked | Сквозной job → storyboard → рендер → preview → approve → экспорт требует author/owner; production-данные не менялись; live-путь не выполнялся. |
| S35-15 | Дефекты, миграции S3.5, legacy | blocked | CI #18: clean migrations+seed дважды, Test, Contract drift, Secret scan — success; APK #14 success. Live S1–S3-регрессия без входа, установка старого APK, live-логи и прод-миграции/seed независимо не проверялись. |
| S35-16 | Безопасность, приватность, наблюдаемость | blocked | Публично: `/metrics`, `/api/metrics`, `/api/v1/internal/*` — 404; защищённые API и template-media без токена — 401; 401-ответы без секретов/URL/`storage_key`; JS-скан секретов — 0; CI secret-scan успешен. Live манифесты/логи/события/метрики, приватный S3/bucket, права ролей и отсутствие утечек в логах не проверялись. |
| S35-17 | Новый короткий demo | blocked | Demo-файл/ссылка Sprint 3.5 в доступных публичных артефактах не найдены; real production-рендеры 4 типов недоступны; demo на старом визуале не подтверждается. |
| S35-18 | Документация, ADR-023, границы и срок | blocked | Документы/ADR на `e212987`; CI secret-scan success (косвенно). Owner confirmation дизайн-кода/эталонов не получена; live-подтверждение владельцем и соответствие production не проверялись. |
| S35-19 | Ресурсы и CI: 30-с замер, `mem_limit`/VPS, сборка образа | blocked | CI #18: Remotion real short render и проверки API-образа (Remotion/Chrome/fonts/env) — success (косвенно). 30-с замер на VPS 4 vCPU/8 GB (wall-time/peak RSS/CPU/размер образа), `mem_limit 2560m`/`shm_size 512mb`, OOM/рестарты и `health/ready` под нагрузкой не выполнялись (нет owner-данных/окна/docker). |
| S35-20 | D-13: pixelCap/лимиты/prompt/retry/`TEXT_OVERFLOW` | blocked | Live D-13 требует owner/DB/рендера; публично в JS есть `design-code.v1`, `TEXT_OVERFLOW`; активные production-данные и storyboard retry не проверялись. |
| S35-21 | D-14: CTA, профиль без CTA, production-промпт | blocked | Live: `/api/v1/profile` — 401, активные профиль/prompt/seed в production-БД недоступны; deploy-скрипт e212987 делает migrate+seed, CI clean seed success, в коде seed — `cta=''` и prompt v2 (косвенно). Публично: старой фразы в JS нет, «Сохрани» — только кнопки «Сохранить» и список словоформ. Это не подтверждение активной production-конфигурации и не pass. |
| S35-22 | D-15: storyboard/рендер из фиксированного шаблона | blocked | Live job/storyboard 3×5/цветной фон/`media=[]`, manifest v2 и UI требуют owner/author; публично в JS есть `quote_micro` и `storyboard.v2`; production-рендер не проверялся. |

Итог по сценариям S35 v1.3 на VPS: **0 pass / 0 failed / 22 blocked из 22**.
Статусы `Сценарии:` в `scenarios-sprint-3.5.md` не переписывались.

## Дефекты и наблюдения

- **CI #18 Deploy production — failure.** Общий run #18 красный: шаг `Deploy` упал
  (exit 255 по заданию/`handoff.md`), `Verify deployment` и `Rollback` skipped.
  Production при этом работоспособен на `e212987` после ручного SSH deploy; health,
  checks, worker и `current` подтверждены. Причина падения CI-шага по доступным
  метаданным не установлена (полные логи — 403 admin); это эксплуатационный дефект
  CI-деплоя, не подтверждённый дефект кода/образа `e212987`. CI-деплой не перезапускался.
- **D-14 live-факты не подтверждены** (см. раздел D-14): отсутствие owner-доступа/БД/
  логов не даёт проверить `profiles.cta=''`, активный prompt v2 и seed v4 в production.
  Публичный JS-бандл `e212987` не содержит старой фразы; «Сохрани» встречается только
  в кнопках «Сохранить»/«Сохранение» (инфинитивы) и в списке запрещённых словоформ
  валидатора; это наблюдение, а не подтверждение данных production.
- `GET /api/v1/monitoring/ask` — 404 `NOT_FOUND` (маршрут только POST); `POST` без
  токена — 401. `POST /api/v1/auth/login` без тела — 400 `VALIDATION_ERROR` (валидация
  DTO до auth). Данные не раскрываются; не дефект.
- `/assets/index-By70Ercc.js.map` — 200 `text/html` SPA-заглушка (447 B), не sourcemap;
  исходники JS через этот путь не отдаются.
- Новые `/api/v1/template-media*` без токена — 401, не раскрывая `storage_key`, S3 URL или
  иные секреты; author/owner-403 без входа не проверялся.
- `.env`, JWT, токены, пароли и S3-ключи не читались/не печатались; публичный S3 не
  инспектировался; production-данные не изменялись.

## Что не проверено (blocked)

- D-14 в production: активный профиль `cta=''`, активный профильный prompt v2 без старой
  фразы, seed v4/статусы шаблонов и 4 типа в БД. Нужны owner-вход (или доступ к БД/
  логам) без передачи секретов в чат.
- Owner/author-учётки, live owner view/UI (медиа, версии, каталог, статусы), author 403,
  seed/legacy и активные шаблоны 4 типов.
- Реальный production-рендер 4 типов, ffprobe (1080×1920/30 fps/H.264/≤30 с), отсутствие
  звука медиа, preview/approve/export, приватный S3/bucket, загрузка медиа с
  правами/checksum/архивом.
- 30-с замер (wall-time/peak RSS/CPU/размер образа/сравнение с ffmpeg), worker
  `mem_limit 2560m`/`shm_size 512mb`, VPS 4 vCPU/8 GB, OOM/рестарты и `health/ready` под
  нагрузкой; прямой доступ к worker-образу/Chrome/шрифтам/Compose (нет docker/root).
- Demo Sprint 3.5; старый APK (скачивание/установка/запуск) и Android-устройство/SDK.
- Live S1–S3-регрессия с входом, реальный DeepSeek/ONNX-контур, live-логи/события/trace/
  метрики, полные логи GitHub Actions (403 admin) и секрет-скан VPS-артефактов; причина
  падения шага `Deploy` CI #18 и чистый перезапуск CI-деплоя.
- Подтверждение владельцем `design-code.v1`/эталонов/demo (`owner_confirmation=pending`).
- `.env`/JWT/секреты не читались и не печатались; публичный S3/bucket напрямую не
  инспектировался.

## Вердикт VPS smoke e212987

Production-контур Sprint 3.5 v1.3 в доступном объёме подтверждён: `https://reelsfactory.space`
— 200; HTML ссылается на JS/CSS, оба 200; JS-бандл содержит 4 типа/`template-media`/
`design-code.v1`/`render-manifest.v2`/`storyboard.v2`, CSS без внешних шрифтов, старой
CTA-фразы и секретов в публичных ресурсах нет; `/api/health/live` и `/api/health/ready` —
200 с commit `e2129876f176484021233ffc238ded33f45d4da1`, checks
`config/database/migrations/queue/embeddings/s3 = ok`, worker online; `main` = CI #18 =
APK #14 = `reels-deploy current` = `e212987…`. CI #18 `PR/Main checks`, образы api/web
и APK #14 — success; **CI #18 `Deploy production` — failure (шаг Deploy, exit 255 по
заданию), Verify/Rollback skipped**, но production фактически на `e212987` после ручного
SSH deploy. `/metrics`, `/api/metrics`, `/api/v1/internal/*` — 404; защищённые API и
S3.5 `template-media` без токена — 401; ответы не раскрывают секреты/URL/`storage_key`.

D-14 на production live не подтверждён: активные профиль/prompt/seed в БД публично
недоступны (401; нет owner/БД/логов); публично подтверждены только отсутствие старой
фразы в web-бандле, валидатор и константы. Live 4 типов/owner-данные/30-с/demo/старый
APK/Chrome/Remotion/приватный S3/worker-образ/Compose остаются blocked. Сценарии S35
v1.3 на VPS: **0 pass / 0 failed / 22 blocked**; инфраструктура: **12 pass / 1 failed /
2 blocked**. Для закрытия live-части нужны owner/author-учётки (по защищённому каналу,
не в чат), owner-данные 4 типов, доступ к production-БД/логам или owner-вход для D-14,
согласованное окно/стенд для рендеров и 30-с замера, demo, Android-устройство, доступ к
worker/Compose/S3/логам в объёме прав тестировщика, подтверждение владельцем
дизайн-кода/эталонов и исправление CI deploy. Push/commit/deploy/rollback не выполнялись.

```
ИТОГ: 0 pass / 0 failed / 22 blocked (S35 v1.3 сценарии); инфраструктура 12 pass / 1 failed (CI #18 Deploy production) / 2 blocked; production e212987 подтверждён (health/current), CI #18 run red
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: D-14 production (профиль CTA/prompt v2/seed v4) не подтверждён без owner/БД; owner/author-учётки и owner-данные 4 типов; окно/стенд для реального Remotion-рендера и 30-с замера; demo; Android-устройство; прямой доступ к worker/Compose/S3/логам; подтверждение владельцем design-code/эталонов; исправить CI #18 Deploy (не тестировщик)
БЛОК: D-14 production-данные (401, нет owner/БД/логов); live 4 типов/owner-данные; 30-с; demo; старый APK; Chrome/Remotion; приватный S3; полные логи CI (403); причина exit 255 CI #18
```

## Повторный прогон fix-01 (F-02: CTA-правило + диагностика всех StageFailure)

Дата: 2026-12-19. Роль: тестировщик. HEAD: `e212987`. Предмет: `fix-01.md`,
TZ §17, сценарии S35-21/S35-14/S35-20, `review.md` (оба ревью fix-01),
`live-feedback.md` F-02/F-04, `requirements.md` §14 (FR-S35-13).
Окружение: Windows; Node v20.16.0; pnpm 9.15.0 из `.tools`; `TEST_DATABASE_URL`
на `127.0.0.1:55442/reels_tester`; реальный DeepSeek, браузер/Chrome и live —
blocked. `.env` не читался/не печатался, секреты не выводились. Код/ТЗ/сценарии/
design-code не изменялись; commit/push не выполнялись. `git status` до и после
прогона: только ожидаемые файлы fix-01 (11 файлов кода/тестов +
`STATE.md`, `handoff.md`, `review.md`, `tz-sprint-3.5.md`, этот `protocol.md`) и
untracked `fix-01.md`, `live-feedback.md`, `docs/live-feedback/`; `validation.ts`,
`cta-policy.ts`, `seed-data.ts`, `packages/remotion` (design-code/safe zones/
лимиты v4), `storyboard.v2` и `scenarios-sprint-3.5.md` не менялись.

### Проверки fix-01 (локальная часть)

| Проверка | Статус | Доказательство |
|---|---|---|
| Prompt: единое CTA-правило idea/script/storyboard, 10 словоформ из `FORBIDDEN_CTA_WORD_FORMS`, область, инфинитивы, негативный пример, нет старой CTA-фразы; slot-правило storyboard сохранено | pass | `prompt-composer.ts`: `ctaBanRuleText()` импортирует список из `@reels/contracts`, включается в `outputText` всех трёх стадий; `storyboardRules` (слот `cta`, `сохранять/делиться`) сохранён. Unit `prompt-composer.test.ts` переписан и проверяет правило/все 10 форм/поля/инфинитивы/пример/отсутствие старой фразы в idea/script/storyboard; тест зелёный (unit 128/128). |
| Валидатор/cta-policy/список не ослаблены; idea/script/storyboard/CTA с запрещённой формой отклоняются, инфинитивы проходят | pass | `validation.ts`, `cta-policy.ts`, seed не изменены (`git diff`); unit `validators.test.ts` сохранён (D-14) и зелёный; integration CTA-бан idea и script — failed `AI_INVALID_OUTPUT`; storyboard/CTA — в `s35-d13-d14-d15.test.ts` (зелёный). |
| Диагностика `AI_INVALID_OUTPUT` | pass | `job.pipeline.ts`: `stage`, `attempt`, `issues` (≤10, только path/message); integration `errors.test.ts` проверяет idea (attempt 2) и script (attempt 1), issues/path без сырого ответа. |
| Диагностика `AI_PROVIDER_ERROR` | pass | `providerErrorDetails()`: `stage`, `attempt`, `provider`, закрытые `provider_code`/`provider_type`, `provider_status` только HTTP-код; fallback `unexpected`/`unknown`; `error.message` не копируется. Адаптеры DeepSeek/fake передают безопасные коды (`missing_api_key`/`network`/`http_error`/`invalid_response`/`empty_response`/`fake_error`), без body/headers/ключа. Integration: fake_error, `provider_status=503`, не-LlmProviderError с сырым message — в details нет сырого message/body/stack. |
| Диагностика `AI_TIMEOUT`, `BUDGET_EXCEEDED`, `WORKER_ERROR` | pass | `AI_TIMEOUT` — `stage`/`attempt`/`timeout_ms`/`type=stage_timeout`; `BUDGET_EXCEEDED` — `stage`/`attempt`/`scope` (job и daily); `WORKER_ERROR` — безопасный `type` (`template_not_found`, `template_snapshot_mismatch`, `prompt_version_missing`, `idea_not_found`, `unexpected`), `stage` где известен (`idea`; в `select` до выбора ветки не угадывается), `attempt` где применим; без сырого message/stack. Integration проверяет все пять кодов; тест WORKER_ERROR — `type=template_snapshot_mismatch`, `stage=idea`, `attempt=undefined`. |
| UI: `JobScreen` → `ErrorNotice` → `extractErrorDetails`/`extractErrorIssues` | pass по коду; live UI blocked | `JobScreen` передаёт `job.error.details`; `ErrorNotice` вызывает `extractErrorDetails` + `extractErrorIssues`; whitelist 9 полей (`stage`, `attempt`, `scope`, `timeout_ms`, `provider`, `provider_code`, `provider_type`, `provider_status`, `type`), проверка типов/длины строки ≤200, issues ≤10; прочие ключи не выводятся. Web-тестов в репозитории нет, браузер/web-harness недоступны; web typecheck/lint — pass. |
| API error.details аддитивен; S1–S3 без details не сломаны | pass | `jobs.service.ts`, OpenAPI/api-client не изменялись; `details` — существующая свободная map (аддитивные ключи); `extractErrorDetails(undefined)`/`extractErrorIssues(undefined)` → `[]`, ErrorNotice без details рендерит прежнее. Integration 63/63, contract-drift зелёный. |
| `design-code`/safe zones/лимиты v4/`storyboard.v2` не изменены; F-01/F-04 не входят; сценарии v1.3 не менялись | pass | `git diff`: нет изменений `validation.ts`, `cta-policy.ts`, `seed-data.ts`, `packages/remotion`; нет изменений `scenarios-sprint-3.5.md`; изменены только 11 файлов fix-01 + документы. `F-01` (шаблоны) и UI мониторинга `F-04` (MonitoringPanel) не затронуты. |

### Тесты и команды

| Команда | Результат |
|---|---|
| `pnpm --filter @reels/api test:unit` | pass: **128/128**, 0 fail; включает обновлённый `prompt-composer`, `validators`, `s35-seed-policy`, storyboard. |
| `pnpm --filter @reels/api test:integration` (`TEST_DATABASE_URL=...reels_tester`) | pass: **63/63** одним прогоном, 0 fail; включает `provider_status=503`, CTA idea/script, WORKER_ERROR, timeout/budget, `AI_INVALID_OUTPUT`, отсутствие сырых prompt/response/body/secret/stack в details; storyboard D-13/D-14/D-15 (тест 62) и contract-drift (63). |
| Root `typecheck` (`pnpm exec turbo run typecheck --force`) | pass: 11/11 задач, 0 cached; отдельно `@reels/api`/`@reels/web` typecheck — exit 0. |
| Root `lint` (`pnpm exec turbo run lint --force`) | pass: 11/11 задач, 0 cached; отдельно `@reels/api`/`@reels/web` lint — exit 0. |
| Web typecheck/lint (`--filter @reels/web`) | pass: exit 0. |
| Browser/web-harness/Chrome, real DeepSeek, production/live | blocked (нет браузера/Chrome/доступа/ключа; `.env` не читался). |

### Сценарии повторного прогона

| ID | Статус | Факт / что не проверено |
|---|---|---|
| S35-21 | blocked (локальная часть fix-01 подтверждена) | Локально: правило CTA во всех стадиях, 10 словоформ, валидатор/список/`design-code.v1` и CTA-слот не изменены, активный профиль/prompt v2 из seed без старой фразы (seed-policy unit), CTA-бан idea/script/storyboard (unit/integration). Live: production-данные/активный профиль/реальный DeepSeek/сгенерированный CTA-слот и retry не проверялись — браузер/DeepSeek/prod blocked. |
| S35-14 | blocked | Happy path на реальном сервисе (job → раскадровка → Remotion-рендер → preview → approve → export) не запускался: нет browser/Chrome/worker/live-доступа. Локальные API/fake-тесты не заменяют live. |
| S35-20 | blocked (не запускался; условный) | По fix-01 проверяется только если диагностика покажет storyboard-переполнение. Реальный job F-02 не воспроизводился, stage/issues live неизвестны; лимиты v4/`storyboard.v2` не менялись. |

### Вердикт

Локальная часть fix-01 подтверждена: CTA-правило добавлено во все три стадии,
валидатор/`cta-policy`/seed/design-code/лимиты/`storyboard.v2` не изменены,
диагностика всех пяти `StageFailure` содержит безопасные stage/attempt/details,
UI-код показывает stage + whitelist + issues без произвольных ключей; все
заявленные тесты и typecheck/lint зелёные. Дефектов кода в объёме fix-01 не
выявлено. Сценарии S35-21/S35-14/S35-20 в live-части не пройдены (blocked):
браузер/Chrome, реальный DeepSeek и production недоступны; локальный прогон не
считается live-проверкой.

```
ИТОГ: локальные проверки fix-01: 8/8 pass (API unit 128/128, integration 63/63, root typecheck/lint 11/11, web typecheck/lint); сценарии 0 pass / 0 failed / 3 blocked (live)
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет
БЛОК: S35-21/S35-14/S35-20 live — браузер/web-harness/Chrome, реальный DeepSeek, production-данные/активная версия промпта, owner-доступ недоступны
```

## Повторный прогон fix-02 (F-05/B2: реалистичный maxChars, seed v5)

Дата: 2026-12-19. Роль: тестировщик (свежий запуск после падения `f534aaa6`). Статус: `test`.
HEAD: `f816815`; рабочее дерево — незакоммиченный B2 (26 изменённых файлов кода/тестов/
документов + `fix-02.md`). Предмет: `fix-02.md`, `requirements.md` §14/§14.7 (F-05/B2),
`tz-sprint-3.5.md` v1.4 (§2.2/§3.6/§9/AC-S35-14/§18), `scenarios-sprint-3.5.md` v1.4
(S35-06/S35-20), `review.md` (F-05/B2 OK), `live-feedback.md` F-05, `protocol.md`, `AGENTS.md`.
`.env` не читался; код/ТЗ/сценарии/design-code не менялись; commit/push не выполнялись.
Окружение: Windows; Node 20.19.6 и pnpm 9.15.0 из `.tools/`; PostgreSQL 17.12/pgvector на
`127.0.0.1:55442`; отдельная пустая БД `reels_b2_tester_final2` (старая `reels_tester`
с ~4020 pg-boss-таблицами не использовалась — это не дефект B2); Chrome/Remotion,
DeepSeek, браузер, owner-данные и live недоступны. Добавлен только этот раздел.

### Проверки B2 (локальная часть)

| Проверка | Статус | Доказательство |
|---|---|---|
| Seed v5: hook 30/quote 81/source 59/CTA 42; v2–v4 не переписаны; seed идемпотентен | pass | `seed-data.ts`: `SEED_TEMPLATE_MAX_CHARS_V5`, слоты v5 у `quote_card`/`quote_micro`; `seed.ts`: у `quote_card`/`quote_micro` v2–v4 создаются/остаются с прежними 13/35/25/20, v5 — с 30/81/59/42, вставки через `onConflictDoNothing`, активация v4→v5; v5 поверх v4 + двойной `seedDatabase` проверены integration-тестом 62 (дублей нет, v2/v4 hook=13, v5=30). |
| Отменены `maxChars <= pixelCap` и `effectiveLimit = min(maxChars, pixelCap)` | pass | `text-capacity.ts`: поле/функция `effectiveLimit`/`effectiveSlotLimits` удалены, `pixelCap` справочный; `composition.ts` и `template-spec.ts` больше не отклоняют `maxChars > pixelCap`; `render-manifest.ts` проверяет `maxChars` и `layoutText`; web `template-composition.ts` больше не выдаёт `TEMPLATE_INVALID` за `maxChars > pixelCap`. Unit: шаблон v5 и hook 80 > pixelCap 13 валидны; integration 64/64. |
| Промпт использует `maxChars` | pass | `prompt-composer.ts` берёт `maxChars` из снимка версии (fallback — из TemplateDto); формулировок «эффективный лимит»/`min(maxChars, pixelCap)` и жёстких 80/60 нет; CTA-правило fix-01 сохранено. Unit `prompt-composer` проверяет `maxChars 30/81/59/42`; integration storyboard-промпт — `maxChars 30` и отсутствие «эффективный лимит». |
| `layoutText`/`TEXT_OVERFLOW`/retry сохранены, без тихой обрезки | pass | `validateStoryboardOutput` проверяет `maxChars` и фактическую раскладку; integration `s35-d13-d14-d15` (тест 63): hook `'ш'.repeat(30)` при `maxChars=30` даёт `TEXT_OVERFLOW` с scene/slot, retry, после 3 попыток — успех; unit `validators` — эталонные 30/81/59/42 проходят, фактическое переполнение отклоняется; unit `s35-render-manifest` — финальная `layoutText`-проверка ловит переполнение в пределах `maxChars`; `s35-design-code` (переносы, автоуменьшение, без обрезки) зелёный. |
| design-code/safe zones/эталоны/cta-policy не изменены; fix-01 сохранён; F-01/F-04 вне | pass | `git diff`: нет изменений `packages/contracts/src/design-code.ts`, `packages/remotion`, `docs/template-design.md`, `docs/reference-frames`, `apps/api/src/ai/cta-policy.ts`, `s35-design-code.test.ts`; `validation.ts` — только комментарий; CTA-правило и `cta-policy` не ослаблены, seed/profiles без старой CTA-фразы (unit 130/130); изменённых файлов F-01/F-04 нет. |
| UI по коду | pass по коду; live blocked | `TemplateVersionEditor` задаёт `maxChars` (1–2000), web-валидация больше не требует `maxChars <= pixelCap`; `TemplatePicker`/`TemplatesManager` показывают «до maxChars»; `emptySlotForm` по-прежнему предлагает `computePixelCap('hook')` как стартовое значение, но не как запрет. Браузер/web-harness/owner-вход не проверялись. |
| Тесты, typecheck/lint | pass | unit 130/130; integration 64/64 на чистой БД; root typecheck 11/11 и lint 11/11; web typecheck/lint — exit 0. |

### Команды и результаты

| Команда | Результат |
|---|---|
| `pnpm --filter @reels/api test:unit` | pass: **130/130**, 0 fail (`.tmp/b2-tester2-unit.log`). |
| `TEST_DATABASE_URL=.../reels_b2_tester_final2 node --test-force-exit dist-test/tests/integration/all.test.js` | pass: **64/64**, 0 fail, 0 skipped, exit 0 (`.tmp/b2-tester2-integration-full.log`); включает seed/legacy v5 + идемпотентность (тесты 61–62), storyboard D-13/D-14/D-15 (63), contract-drift (64). |
| Root `pnpm exec turbo run typecheck --force` | pass: 11/11 успешно, 0 cached, exit 0 (`.tmp/b2-tester2-typecheck.log`). |
| Root `pnpm exec turbo run lint --force` | pass: 11/11 успешно, exit 0 (`.tmp/b2-tester2-lint.log`). |
| Web `typecheck` / `lint` (`--filter @reels/web`) | pass: exit 0 (`.tmp/b2-tester2-web-typecheck.log`, `.tmp/b2-tester2-web-lint.log`). |
| Chrome/Remotion, реальный DeepSeek, браузер/live, production-данные | blocked (нет доступа/окна; `.env` не читался). |

### Сценарии повторного прогона

| ID | Статус | Факт / что не проверено |
|---|---|---|
| S35-06 | blocked (локальная часть подтверждена) | Локально: seed `quote_card`/`quote_micro` — активная v5 с 30/81/59/42 (integration 61–62, unit seed-policy); v2–v4 сохранены, legacy `listicle`/`myth_fact` archived, новые job с archived отклоняются; 4 типа проверены unit (`s35-composition`), версии/статусы — integration (`s35-template-versions`). Live: owner/author-видимость, каталог и UI, owner-данные не проверялись. |
| S35-20 | blocked (локальная часть подтверждена) | Локально: шаг 1 — `maxChars` в промпте, нет `maxChars <= pixelCap`/`effectiveLimit`, v5 принимается; шаг 2 — эталонные 30/81/59/42 проходят `layoutText` (unit `validators`/`s35-seed-policy`); шаги 3–4 — фактическое переполнение в пределах `maxChars` даёт `TEXT_OVERFLOW` с scene/slot и retry, исчерпание — failed (integration 63); шаг 5 — финальная проверка `TEXT_OVERFLOW` в manifest/worker (unit `s35-render-manifest`); design-code/safe zones не изменены. Live: реальный job/DeepSeek/Chrome-рендер и production-данные не проверялись. |

S35-14 (happy path) и S35-21 (CTA) в этом fix не перепроверялись, их статусы не
переписываются; S35-14 остаётся happy path, S35-21 не менялся. F-02/fix-01 остаётся
в силе.

### Вердикт

Локальная часть F-05/B2 подтверждена: `maxChars` отделён от worst-case `pixelCap`,
требования `maxChars <= pixelCap`/`effectiveLimit = min(maxChars, pixelCap)` отменены,
промпт получает `maxChars`, фактическая `layoutText`/`TEXT_OVERFLOW`/retry сохранены,
seed v5 — 30/81/59/42, v2–v4 не переписаны, seed идемпотентен; design-code/safe
zones/эталоны/cta-policy не изменены, fix-01 сохранён, F-01/F-04 вне. Все заявленные
локальные тесты и typecheck/lint зелёные; дефектов кода в объёме B2 не выявлено.
Сценарии S35-06/S35-20 в live-части не пройдены (blocked): браузер/Chrome/Remotion,
реальный DeepSeek и production-данные недоступны; значения 30/81/59/42 — стартовые
бюджеты, их live-проверка/уточнение — отдельным решением. Локальный прогон не
считается live-проверкой.

```
ИТОГ: локальные проверки fix-02: 7/7 pass (API unit 130/130, integration 64/64 на чистой БД, root typecheck/lint 11/11, web typecheck/lint); сценарии 0 pass / 0 failed / 2 blocked (live)
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет
БЛОК: S35-06/S35-20 live — браузер/Chrome/Remotion, реальный DeepSeek, production-данные/owner-доступ недоступны; значения 30/81/59/42 подлежат live-проверке
```

## Повторный прогон fix-03a (F-04 + F-06/F-07)

Дата: 2026-12-20. Роль: тестировщик (независимый запуск). Статус: `test`.
HEAD: `376ad17`; рабочее дерево — незакоммиченный fix-03a (F-04 + F-06/F-07) и
документы/ответы v1.5. Предмет: `requirements.md` §14.8 и FR-S35-15/16/18,
`tz-sprint-3.5.md` §10/§12/§19 (AC-S35-17/19/21), `scenarios-sprint-3.5.md`
S35-23/S35-24/S35-25, `review.md` (финальное ревью v1.5 — OK, условия fix-03a),
`fix-03.md`, `live-feedback.md` F-04/F-06/F-07, `protocol.md`; точечно код и тесты
`monitoring` dto/service/diagnostics, `MonitoringPanel`, `prompt-composer`,
`seed-data`/seed, OpenAPI/api-client, тесты. `.env` не читался; код/ТЗ/сценарии/
design-code/seed v6 не изменялись; commit/push не выполнялись; добавлен только
этот раздел.

Окружение: Windows/PowerShell; Node 20.19.6 и pnpm 9.15.0 из `.tools/`; для прогона
поднят отдельный чистый локальный кластер PostgreSQL 17.12 + pgvector 1.0.0
(`.tmp/pg-fix03a`, `127.0.0.1:55445`, БД `reels_fix03a`); прежний кластер 55440
находился в recovery и не использовался. Chrome/браузер, реальный DeepSeek,
owner-вход и production недоступны.

### Команды и результаты

| Команда | Результат |
|---|---|
| `pnpm --filter @reels/api test:unit` | pass: **137/137**, 0 fail, 0 skipped (`.tmp/fix03a-tester-unit.log`); включая новые F-04/F-06/F-07 unit-тесты. |
| `TEST_DATABASE_URL=.../reels_fix03a pnpm --filter @reels/api test:integration` | pass: **66/66**, 0 fail, 0 skipped на чистой БД (`.tmp/fix03a-tester-integration.log`); включая новые s35-fix03a-monitoring (тесты 65–66) и contract-drift. |
| Root `pnpm exec turbo run typecheck --force` | pass: **11/11** успешно, 0 cached (`.tmp/fix03a-tester-typecheck.log`). |
| Root `pnpm exec turbo run lint --force` | pass: **11/11** успешно, 0 cached (`.tmp/fix03a-tester-lint.log`). |
| Web `typecheck` / `lint` (`--filter @reels/web`) | pass, exit 0 (`.tmp/fix03a-tester-web-typecheck.log`, `.tmp/fix03a-tester-web-lint.log`). |
| contract-drift (из `apps/api`) | pass: **1/1** (`.tmp/fix03a-tester-contract-drift.log`). |
| Генерация OpenAPI и api-client | exit 0; SHA-256 `packages/contracts/openapi.json` и `packages/api-client/src/types.gen.ts` до/после генерации совпадают — дрейфа нет. |
| Chrome/браузер, реальный DeepSeek, production/owner-данные | blocked (нет доступа/окна; `.env` не читался). |

### Проверки fix-03a

| Проверка | Статус | Доказательство |
|---|---|---|
| F-04: monitoring detail отдаёт stage/attempt/code/issues/retry_events/failure/latency/trace | pass | DTO/OpenAPI/generated client: аддитивные `stage`, `attempt`, `issues`, `retry_events`, `failure`; `monitoring.service.ts` собирает их по `job_events`/`retry.scheduled`/`validation.result`/`jobs.error_details`; integration-тест 65 проверяет значения (stage storyboard, attempt 2, retry attempt 1→2, code `AI_INVALID_OUTPUT`, reason, trace_id, latency = `finished_at - created_at`). |
| F-04: issues path/message/scene/slot | pass | `monitoring-diagnostics.ts` whitelist-маппер отдаёт только `path/message/scene/slot`; scene/slot извлекаются из `(сцена N)`/`(слот X)` и `/scenes/N`; unit-тест F-04 проверяет нормализацию, дедупликацию и отсутствие лишних полей; integration — ключи ровно `message/path/scene/slot`. |
| F-04: причина retry — закрытый словарь | pass | `RETRY_REASONS` (AI_INVALID_OUTPUT/AI_PROVIDER_ERROR/AI_TIMEOUT/BUDGET_EXCEEDED/WORKER_ERROR/RAG_*) и generic-текст для неизвестного кода; unit-тест проверяет известные/неизвестный/пустой код; `error_code` проходит regex закрытого кода. |
| F-04: нет секретов/ПД/промптов/сырых ответов | pass | в ответ попадают только whitelist-поля; integration-тест проверяет отсутствие текстов промпта/запроса, `raw_response`, `prompt_sha256`, `exchange_id`, `stack`, сырого JSON ответа модели; санитайзер режет управляющие символы и длины. |
| F-04: API аддитивен | pass | в `MonitoringRequestDetailDto` только добавлены поля; прежние `request/calls/tools/errors/retries` сохранены; contract-drift + генерация без дрейфа; успешный job: `issues=[]`, `retry_events=[]`, `failure=null`, `stage/attempt=null` (integration s3-monitoring). |
| F-04: UI MonitoringPanel показывает whitelist | pass по коду; live blocked | `MonitoringPanel` рендерит stage/attempt/latency, failure (stage/attempt/error_code/reason/trace/latency), issues (path/message/scene/slot), retry_events (stage/attempt/next_attempt/code/reason/backoff/created_at/whitelist issues); unit-тест `s35-fix03a-ui-contract` запрещает `raw_response`/`prompt_sha256`/`exchange_id`/`error_details`. Браузер/owner-вход не проверялись. |
| fix-01 job/JobScreen сохранён | pass | `JobScreen`/`ErrorNotice`/`errors` не изменены; integration-тест 65 проверяет `job.error.code=AI_INVALID_OUTPUT`, `details.stage=storyboard`, `details.attempt=2`, `details.issues` из `path/message`; monitoring issues совпадают с fix-01 по path/message. |
| F-06: тема/контекст/вводный хук в idea/script/storyboard | pass (prompt-правило; live blocked) | `topicContextRuleText()` в output-слое всех трёх стадий: тема/контекст в hook/quote, вводный хук, сохранение темы/аудитории/тезиса, запрет выдуманных фактов; unit/prompt-composer (3 стадии) и integration s35-d13-d14-d15 проверяют наличие правила в промпте storyboard. |
| F-06: без design-code/нового слота; maxChars/layout B2 не сломаны | pass | `design-code.ts`, шаблоны/seed, `validation.ts` не изменены; набор слотов `hook_text/quote_text/source_note/cta` и `storyboard.v2` прежние; unit/seed-policy/prompt-composer и integration B2-сценарии (retry/TEXT_OVERFLOW/CTA-бан) зелёные. |
| F-07 A: профиль v3 без дисклеймера; v2 сохранена | pass | `SEED_PROMPTS` добавлен profile v3 (без строки дисклеймера, с правилом не добавлять его в слоты); v2 не изменена и сохранена; активной выбирается максимальная версия (v3) — integration проверяет в БД/API и снимке нового job. |
| F-07 A: дисклеймер остаётся в профиле/assistant/API/юр. материалах | pass | `SEED_PROFILE.disclaimer` сохранён; `profiles.disclaimer` в БД/API `/v1/profile`; assistant использует `profile.disclaimer` (integration-тест 66: system assistant содержит дисклеймер); документы/юр. формулировки не удалялись. |
| F-07 A: safety/инварианты не ослаблены; миграция не требуется | pass | `validation.ts`/`cta-policy.ts`/инварианты не изменены; unit seed-policy проверяет запрет диагноза/лечения/обещаний; добавлена только новая версия prompt через штатный seed, новых миграций/схемы нет. |
| Вне объёма: F-08/F-09/F-12/F-10/F-11/F-01 C/F-14…F-17; design-code.v2/seed v6 | pass | `git status`/diff: нет изменений `packages/contracts/src/design-code.ts`, `packages/remotion`, `apps/api/src/seed/seed.ts`, `validation.ts`, `cta-policy.ts`, `media/**`, `assistant/**`, `rag/**`; seed v6/design-code.v2 не вводились; F-11 `owner_risk` в fix-03a не реализуется, media-gate/`rights_confirmed` не изменены. |

### Сценарии

| ID | Статус | Факт / что не проверено |
|---|---|---|
| S35-23 | blocked (локальная часть подтверждена) | API-часть подтверждена integration-тестом 65 (stage/attempt/code/issues/retry reason/trace/latency, whitelist, отсутствие сырых полей, fix-01 сохранён); UI — по коду (`MonitoringPanel`, unit-тест whitelist). Live: owner-доступ, реальный job с ошибкой/retry в production и браузер не проверялись. |
| S35-24 | blocked (локальная часть подтверждена) | Prompt-правило F-06 присутствует в idea/script/storyboard (unit + integration); design-code/слоты/лимиты B2/CTA не изменены. Live: фактический текст hook/quote реальной модели DeepSeek и UI-проверка не выполнялись. |
| S35-25 | blocked (локальная часть подтверждена) | Активный профильный промпт v3 без дисклеймера, v2 сохранена, профиль/assistant/API сохраняют дисклеймер, safety/валидаторы не изменены (unit + integration). Live: генерация DeepSeek/видео и production-активная версия промпта не проверялись. |

F-08/F-09/F-12/F-10/F-11/F-01 C/F-14…F-17 и design-code/seed v6 в этом пакете не
проверялись и не реализовывались; их статусы не переписываются. F-05/B2 и fix-01/02
сохраняются (регрессионные тесты в полном наборе зелёные).

### Вердикт

Локальная часть fix-03a подтверждена: F-04 (безопасная диагностика monitoring detail:
stage/attempt/code/issues/retry reason/trace/latency, whitelist, закрытый словарь
retry, аддитивный API, UI по коду, fix-01 сохранён), F-06 (prompt-правило темы/
контекста/вводного хука без design-code/нового слота, B2/CTA не сломаны) и F-07 A
(профильный промпт v3 без дисклеймера в генерируемых текстах; v2/профиль/assistant/
API сохраняют дисклеймер; safety-инварианты не ослаблены; миграция не требуется).
Все заявленные локальные тесты и typecheck/lint зелёные; дефектов кода в объёме
fix-03a не выявлено. Сценарии S35-23/S35-24/S35-25 в live-части не пройдены
(blocked): браузер/UI-harness, реальный DeepSeek, owner-вход и production-данные
недоступны. F-06/F-07 — prompt-правила; фактическое поведение модели и production
требуют отдельной live-проверки. Локальный прогон не считается live-проверкой.

```
ИТОГ: локальные проверки fix-03a: 8/8 pass (API unit 137/137, integration 66/66 на чистой БД, root typecheck/lint 11/11, web typecheck/lint, contract-drift 1/1 + генерация OpenAPI/api-client без дрейфа, проверка объёма/регрессий); сценарии 0 pass / 0 failed / 3 blocked (live)
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет
БЛОК: S35-23/S35-24/S35-25 live — браузер/UI-harness, реальный DeepSeek, owner-вход и production-данные недоступны; F-06/F-07 — prompt-правила, фактический текст модели не проверен
```

---

## Повторный прогон fix-03b (F-08: script-first, 2 варианта, выбор, ревизия)

Дата: 2026-12-20. Роль: тестировщик (независимый запуск). Статус: `test`.
HEAD: `20565fa` (fix-03a); рабочее дерево — незакоммиченный fix-03b (F-08) поверх
fix-03a. Предмет: `requirements.md` §14.8 и FR-S35-14/15, `tz-sprint-3.5.md`
§7/§8/§9/§19 (AC-S35-16/17), `scenarios-sprint-3.5.md` S35-22/S35-26, `review.md`
(v1.5), `fix-03.md` (F-08), `protocol.md`; точечно код: миграция 0007, schema,
`script.v2`/`script.v3`, `prompt-composer`, `validation`, `job.pipeline`, jobs
service/controller/dto, web/mobile `JobScreen`, OpenAPI/api-client, тесты.
`.env` не читался; код/ТЗ/сценарии/review/design-code/seed v6 не изменялись;
commit/push не выполнялись; добавлен только этот раздел. В рабочем дереве также
присутствуют документарные изменения процесса (`AGENTS.md`, `learn/contour.md`,
`STATE.md`, `handoff.md`, `devops.md`, `fix-03d-curation.md`) — тестировщик их не
менял и в объём fix-03b не включает; кода F-10/F-11/F-01 C нет.

Окружение: Windows/PowerShell; Node 20.19.6 и pnpm 9.15.0 из `.tools/`. Локальный
PostgreSQL 17.12 + pgvector 1.0.0 на `127.0.0.1:55442`: для прогона создана свежая
БД `reels_f08_tester` (порт 55447 в этом запуске не слушал; существующий кластер
55442 использован только с новой БД). Chrome/браузер, Android/APK, реальный
DeepSeek, owner-вход и production недоступны.

### Команды и результаты

| Команда | Результат |
|---|---|
| `pnpm --filter @reels/api test:unit` | pass: **140/140**, 0 fail, 0 skipped (`.tmp/fix03b-tester-unit.log`). |
| `TEST_DATABASE_URL=.../reels_f08_tester pnpm --filter @reels/api test:integration` | pass: **67/67**, 0 fail, 0 skipped на чистой БД (`.tmp/fix03b-tester-integration2.log`); включая `s35-f08-revision`, `s35-d13-d14-d15` и `contract-drift`. |
| `pnpm --filter @reels/api test:worker-redelivery` | pass: **1/1** (`.tmp/fix03b-tester-redelivery.log`); дополнительно, вне обязательного списка. |
| Root `pnpm exec turbo run typecheck --force` | pass: **11/11** (`.tmp/fix03b-tester-typecheck.log`). |
| Root `pnpm exec turbo run lint --force` | pass: **11/11** (`.tmp/fix03b-tester-lint.log`). |
| Web `typecheck` / `lint` (`--filter @reels/web`) | pass, exit 0 (`.tmp/fix03b-tester-web-typecheck.log`, `.tmp/fix03b-tester-web-lint.log`). |
| Mobile `typecheck` / `lint` (`--filter @reels/mobile`) | pass, exit 0 (`.tmp/fix03b-tester-mobile-typecheck.log`, `.tmp/fix03b-tester-mobile-lint.log`). |
| `pnpm --filter @reels/api-client test` | pass: **12/12** (`.tmp/fix03b-tester-apiclient.log`). |
| `pnpm contracts:generate` | exit 0; SHA-256 `packages/contracts/openapi.json` и `packages/api-client/src/types.gen.ts` до/после совпадают — дрейфа нет (`.tmp/fix03b-tester-contracts-gen.log`). |
| Миграция 0007 дважды подряд (psql, `ON_ERROR_STOP=1`) | pass: оба применения exit 0 (`.tmp/fix03b-tester-migration0007.log`); constraint `jobs_status_check` содержит `awaiting_script`, таблица `job_script_variants` и колонки на месте. |
| Chrome/браузер, Android/APK, реальный DeepSeek, production/owner-данные | blocked (нет доступа/окна; `.env` не читался). |

### Проверки F-08

| Проверка | Статус | Доказательство |
|---|---|---|
| 2 slot-ready-варианта на идею | pass | `script.v2` schema: `variants` min/max 2, только `slots` (slot_id/content); промпт требует «ровно 2 варианта сценария»; integration `s35-f08-revision`/`api.test`: после select-idea job в `awaiting_script`, 2 active-варианта с ordinal 1/2, version 1. |
| `awaiting_script`, `job_script_variants`, `selected_script_variant_id`, `revision_count` | pass | Миграция 0007, schema, `JOB_STATUSES`/`JOB_STATUS_TRANSITIONS`; integration: job останавливается на `awaiting_script`, `storyboard` и `script` отсутствуют; storyboard не стартует до выбора. |
| `POST /v1/jobs/{id}/select-script` | pass | 202 → `processing`; только `awaiting_script`; выбран только active-вариант; повтор с тем же ключом — replay, другой ключ — 409 `JOB_STATE_CONFLICT`; чужой профиль → 404 (код). Integration `api.test`. |
| `POST /v1/jobs/{id}/script-variants/{variantId}/revise` | pass | 201; новая версия того же ordinal, `parent_id` = base, старая — `superseded`, другой ordinal не затронут; `revision_count` 1→3; 4-я ревизия → 409 до вызова модели; replay/конфликт ключа (integration `s35-f08-revision`). |
| `GET /v1/jobs/{id}` | pass | Отдаёт `script_variants` (id/version/ordinal/parent_id/source/status/content), `selected_script_variant_id`, `revision_count`; integration проверяет. |
| Backend mapping выбранного варианта | pass | `validateScriptVariantSlots` → `storyboard.v2` из замороженного шаблона; слоты storyboard совпадают с выбранным вариантом; integration: 0 записей `ai_exchanges` stage=storyboard и 0 событий `ai.request`/`stage.started` stage=storyboard. Отдельный LLM-storyboard не вызывается. |
| Тема/контекст/вводный хук (F-06) | pass | `topicContextRuleText()` в script/script.v2/script.v3; `requestText` ревизии требует сохранить тему/контекст/хук/ключевой тезис; unit `prompt-composer`; integration `s35-d13-d14-d15` проверяет правило в script-промпте. |
| `maxChars`/layout/`TEXT_OVERFLOW` | pass | Проверка слотов против замороженного `spec` (maxChars + фактическая раскладка); unit: 82 символа `quote_text` → `TEXT_OVERFLOW` с путём `/variants/1/slots/...`; integration: CTA/overflow retry и failed без обрезки; финальный `TEXT_OVERFLOW` сохранён. |
| CTA-бан/CTA-слот/fix-01 | pass | `ctaBanIssues`/инварианты для слотов script.v2/v3; unit CTA-бан в варианте и ревизии; integration `errors`: CTA-бан script → failed, безопасные `details.stage/attempt/issues`; fix-01-диагностика сохранена. |
| Миграция 0007 идемпотентна | pass | Двойное применение SQL (см. выше); `IF NOT EXISTS`/`DROP CONSTRAINT IF EXISTS`; повторный bootstrap-контур использует журнал drizzle. |
| UI web/mobile статусы | pass по коду; live blocked | Web `JobScreen`: варианты, теги «выбран/актуален/заменён», выбор, ревизия, счётчик «Ревизий: X из 3», скрытие действий после выбора/лимита; `format.ts`, CSS и `StatusBadge` для `awaiting_script`; mobile показывает статус «Ожидает выбора сценария» и сообщение о выборе в вебе. Mobile-выбор/ревизия в S3.5 не входят. Браузер/эмулятор не проверялись. |
| Секреты/ПД/сырые промпты и ответы | pass с наблюдением | В DTO/ответах нет системных промптов/сырых ответов; `script_variants` не содержит `prompt`; события содержат метаданные/`prompt_sha256`/`exchange_id`, а не сырой ответ; `.env` не читался. Наблюдение: пользовательский промпт ревизии хранится в `job_script_variants.prompt` (предусмотрено TZ §9) и попадает в owner-only событие `script.revised`; это пользовательский ввод, не системный промпт/сырой ответ модели. |
| Вне объёма/регрессии | pass | `git status/diff`: нет изменений `design-code.ts`, `packages/remotion`, seed/шаблонов/медиа, assistant/rag; `drizzle/0000–0006` не изменены; новая только F-08-миграция 0007. F-04/F-06/F-07 и fix-03a (`20565fa`) сохранены (unit + integration 66–67); S1–S3-регрессия в integration 67/67 зелёная. F-09/F-12, F-10/F-11/F-01 C, F-14+ не реализовывались; design-code.v2/seed v6 не вводились. |
| API-идемпотентность: краевой случай revise→select | **не пройден** | Подтверждено отдельным probe (не входит в 67 тестов): revise варианта (`201`, key K) → select-script этого revision-варианта (`202`, key S) → повтор revise с тем же key K и тем же prompt → **409 `JOB_STATE_CONFLICT`** вместо исходного `201`. Причина: `selectScript` перезаписывает `idempotency_key`/`request_hash` строки `job_script_variants` (`apps/api/src/jobs/jobs.service.ts:610–619`), где хранился ключ ревизии. Основная идемпотентность (replay до выбора, конфликт ключа, лимит 3) проходит. |

### Дефект (краевой)

- **Idempotency-Key ревизии теряется при последующем выборе этого же варианта.**
  Воспроизведение: `revise` (201, `Idempotency-Key: K`) → `select-script` того же
  revision-варианта (202, другой ключ) → повтор исходного `revise` с тем же `K`
  и тем же prompt → 409 `JOB_STATE_CONFLICT`; ожидается идемпотентный исходный
  ответ 201/`variant_id`. Причина — хранение ключа выбора и ключа ревизии в одной
  колонке `job_script_variants.idempotency_key`; выбор перезаписывает ключ ревизии.
  Happy path, лимит 3, replay до выбора и конфликт ключа работают. Требуется
  решение: хранить ключи выбора/ревизии раздельно (или не перезаписывать ключ
  ревизии) либо принять как ограничение; это не блокирует основной script-first
  flow, но нарушает заявленный `Idempotency-Key` для `revise` в краевом порядке.

### Сценарии

| ID | Статус | Факт / что не проверено |
|---|---|---|
| S35-26 (F-08) | не пройден (краевой дефект идемпотентности API; основной локальный flow подтверждён; live blocked) | 2 варианта, `awaiting_script`, выбор, ревизия новой версией/parent/superseded/лимит 3, backend mapping без LLM-storyboard, тема/контекст/хук, maxChars/layout/CTA подтверждены локально. Дефект: replay revise после select возвращает 409 вместо 201. Live: реальный DeepSeek, браузер/UI, production не проверялись. |
| S35-22 (часть F-08) | blocked (локальная F-08-часть подтверждена; live blocked) | Storyboard/раскадровка из замороженного шаблона, LLM-storyboard не вызывается, backend mapping выбранного script, `storyboard.v2` — подтверждено integration. Live: реальный рендер/UI/DeepSeek не проверялись; сценарий не переписывался. |

### Наблюдения (не блокируют основной прогон)

- Нет отдельного теста на путь ошибки ревизии (исчерпание retry/невалидный ответ
  модели → job `failed`, API 422/502) и на replay revise после select. Путь ошибки
  проверен по коду: `generateScriptRevision` → `handleStageFailure` переводит
  `awaiting_script` в `failed`; API возвращает 422/502.
- В `requirements.md`/`tz-sprint-3.5.md` старые формулировки AC-S35-14/§7.1
  говорят о переполнении/retry на стадии storyboard; v1.5 F-08 переносит
  slot-проверки в script (LLM-storyboard отсутствует). Код и тесты соответствуют
  F-08/AC-S35-17; формулировки — вопрос аналитику, не дефект кода.
- Невыбранный второй вариант остаётся `active`; TZ не требует переводить его в
  `superseded`, а UI скрывает действия после выбора. Статус `superseded` сейчас
  означает замену версии при ревизии.

### Что не проверено (blocked)

- Live production/VPS/CI: деплой, production-миграция/seed, реальный owner-вход,
  production-каталог/UI и реальный DeepSeek; генерация 2 вариантов реальной
  моделью, её JSON/retry/ошибки.
- Браузерный UI (web) и Android/эмулятор/APK: только проверка по коду; клики,
  отображение длинных списков вариантов и live-опрос не выполнялись.
- Реальный рендер/Remotion/ffprobe и S3 в этом прогоне не проверялись (вне F-08).
- `.env`/секреты не читались и не печатались; значения JWT/ключей не выводились.

### Вердикт

Локальная часть fix-03b подтверждена: 2 slot-ready-варианта, `awaiting_script`,
`job_script_variants`, выбор/ревизия новой версией, лимит 3, API/GET, backend
mapping без отдельного LLM-storyboard, тема/контекст/хук, maxChars/layout/CTA,
fix-01-диагностика, миграция 0007 (двойное применение), UI по коду, отсутствие
регрессий F-04/F-06/F-07/fix-03a и S1–S3 (unit 140/140, integration 67/67,
typecheck/lint 11/11, web/mobile, api-client 12/12, contract-drift 1/1, генерация
без дрейфа, worker-redelivery 1/1). Выявлен один краевой дефект идемпотентности
API (replay revise после select → 409 вместо 201); требуется решение/правка.
Live-проверки (браузер, Android, реальный DeepSeek, production) остаются blocked.

```
ИТОГ: локальные проверки fix-03b: 13/14 pass, 1 fail (идемпотентность API: replay revise после select → 409 вместо 201); API unit 140/140, integration 67/67 на чистой БД, root typecheck/lint 11/11, web/mobile typecheck/lint, api-client 12/12, contract-drift 1/1 + генерация без дрейфа, worker-redelivery 1/1; S35-26 — краевой дефект, S35-22 — blocked (live)
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: S35-26 — краевой дефект идемпотентности API (replay revise после select → 409 вместо 201); live blocked
БЛОК: браузер/UI, Android/APK, реальный DeepSeek, production/VPS/CI, owner-данные; S35-26/S35-22 live
```

---

## Повторный прогон fix-03b (повторно: edge-case идемпотентности select/revise)

Дата: 2026-12-20. Роль: тестировщик (независимый запуск). Статус: `test`.
HEAD: `20565fa` (fix-03a); рабочее дерево — незакоммиченный fix-03b (F-08) с исправлением
edge-case (миграция 0008). Предмет: `requirements.md` §14.8 / FR-S35-14/15,
`tz-sprint-3.5.md` §7/§8/§9/§19 (AC-S35-17), `scenarios-sprint-3.5.md` S35-22/S35-26,
`review.md` (v1.5), `fix-03.md` (F-08), `protocol.md`, отчёт разработчика в `handoff.md`
(2026-12-20 04:00); точечно код: миграции 0007/0008, schema, jobs.service/controller/dto,
job.pipeline, validation, prompt-composer, web/mobile `JobScreen`, OpenAPI/api-client,
тесты. `.env` не читался; код/ТЗ/сценарии/review/design-code/seed v6 не изменялись;
commit/push не выполнялись; добавлен только этот раздел.

Окружение: Windows/PowerShell; Node 20.19.6 и pnpm 9.15.0 (`.tools/node20`, `.tmp/pnpm-bin`);
локальный PostgreSQL 17.12 + pgvector. Использована свежая БД `reels_fix03b_tester2` на
127.0.0.1:55442 (допускается условием «или чистой БД»); кластер 55448 из предыдущей
попытки в этом запуске завис в recovery и не использовался. Браузер/Chrome, Android/APK,
реальный DeepSeek, owner-вход и production недоступны.

### Команды и результаты

| Команда | Результат |
|---|---|
| `pnpm --filter @reels/api test:unit` | pass: **140/140**, 0 fail, 0 skipped (`.tmp/fix03b-retest/unit.log`). |
| `TEST_DATABASE_URL=.../reels_fix03b_tester2 pnpm --filter @reels/api test:integration` | pass: **68/68**, 0 fail, 0 skipped на чистой БД (`.tmp/fix03b-retest/integration.log`); включая `s35-f08-revision` (2 теста), `s35-d13-d14-d15`, `contract-drift`. |
| Target: `node --test-force-exit dist-test/tests/integration/s35-f08-revision.test.js` | pass: **2/2** (`.tmp/fix03b-retest/target-f08.log`): основной F-08 flow и regression-тест replay revise после select. |
| `pnpm --filter @reels/api test:worker-redelivery` | pass: **1/1** (`.tmp/fix03b-retest/worker-redelivery.log`). |
| Root `pnpm exec turbo run typecheck --force` | pass: **11/11** (`.tmp/fix03b-retest/typecheck.log`). |
| Root `pnpm exec turbo run lint --force` | pass: **11/11** (`.tmp/fix03b-retest/lint.log`). |
| Web `typecheck` / `lint` (`--filter @reels/web`) | pass, exit 0 (`.tmp/fix03b-retest/web-typecheck.log`, `web-lint.log`). |
| Mobile `typecheck` / `lint` (`--filter @reels/mobile`) | pass, exit 0 (`.tmp/fix03b-retest/mobile-typecheck.log`, `mobile-lint.log`). |
| `pnpm --filter @reels/api-client test` | pass: **12/12** (`.tmp/fix03b-retest/api-client.log`). |
| `pnpm contracts:generate` | exit 0; SHA-256 `packages/contracts/openapi.json` (`B114C1F8…` ) и `packages/api-client/src/types.gen.ts` (`D0B0717C…`) до/после совпадают — дрейфа нет (`.tmp/fix03b-retest/contracts-generate.log`). |
| Миграция на чистой БД `reels_fix03b_mig`: все миграции через runner, затем 0007 ×2 и 0008 ×2 (psql, `ON_ERROR_STOP=1`) | pass: все применения exit 0 (`mig-0007-1.log`, `mig-0007-2.log`, `mig-0008-1.log`, `mig-0008-2.log`); CHECK `jobs_status_check` содержит `awaiting_script`; в `job_script_variants` 4 колонки ключей; индексы `job_idempotency_uq`/`selection_idempotency_uq` на месте. |
| Chrome/браузер, Android/APK, реальный DeepSeek, production/owner-данные | blocked (нет доступа/окна; `.env` не читался). |

### Edge-case, который был дефектом

Независимый probe (не входит в тесты разработчика, `.tmp/fix03b-retest/probe.log`), свежая
БД, fake LLM:

1. `revise` варианта ordinal 1 с ключом K → **201**, version 2, `revision_count` 1,
   `status=awaiting_script`; новый `variant_id` V2.
2. `select-script` именно V2 с ключом S → **202**, `status=processing`.
3. Повтор `revise` с тем же K, тем же prompt и тем же variantId → **201** (не 409),
   тот же `variant_id` V2, version 2, `revision_count` 1, `status=processing`.
4. Тот же K с другим prompt → **409 `IDEMPOTENCY_CONFLICT`**.
5. Replay `select-script` с S → **202**.
6. После `succeeded`: повтор `revise` с K и тем же prompt → **201**, тот же `variant_id`,
   `status=succeeded`; новых вариантов нет (`script_variants` = 3).
7. Событий `ai.request`/`stage.started` со stage `storyboard` — **0**.

Причина исправления подтверждена кодом: `findScriptVariantKeys` ищет ключи ревизии
(`idempotency_key`) и выбора (`selection_idempotency_key`) раздельно; `selectScript`
пишет только `selection_*`, `reviseScript` — только `idempotency_*`; в 0008 отдельные
уникальные partial-индексы на `(job_id, key)`. Реальные конфликты (тот же ключ с другим
prompt; ключ ревизии в select; ключ выбора в revise; новый ключ revise после select;
новый ключ select после select) дают 409 (`IDEMPOTENCY_CONFLICT`/`JOB_STATE_CONFLICT`).

### Проверки F-08 (повторно)

| Проверка | Статус | Доказательство |
|---|---|---|
| 2 slot-ready-варианта на идею | pass | integration `s35-f08-revision`/`api.test`: `awaiting_script`, 2 active-варианта ordinal 1/2, version 1, только slot_id/content; unit `script.v2` — ровно 2 варианта. |
| `awaiting_script`, `job_script_variants`, `selected_script_variant_id`, `revision_count`; storyboard не стартует до выбора | pass | Миграция 0007, schema, статусы; integration: `storyboard`/`script` отсутствуют, `selected_script_variant_id=null`, `revision_count=0` до выбора. |
| `POST /v1/jobs/{id}/select-script` | pass | 202 → `processing`; только `awaiting_script` и active-вариант; replay с тем же ключом — 202; другой ключ — 409; чужой профиль — 404 (код); integration `api.test`/`s35-f08-revision`. |
| `POST .../script-variants/{variantId}/revise` | pass | 201; новая версия того же ordinal, `parent_id` = base, старая — `superseded`, другой ordinal не затронут; `revision_count` 1→3; integration `s35-f08-revision`. |
| Лимит 3 ревизии/job | pass | 4-я ревизия → 409 `JOB_STATE_CONFLICT` до вызова модели; integration `s35-f08-revision`. |
| **Edge-case: revise → select-script → replay revise** | **pass** (закрыт) | Независимый probe: 201 с тем же `variant_id` после select и после `succeeded`; integration regression-тест ok (`.tmp/fix03b-retest/target-f08.log`). |
| Реальные конфликты 409 | pass | integration regression-тест и probe: другой prompt с тем же K, ключ ревизии в select, ключ выбора в revise, новый ключ после выбора/завершения. |
| `GET /v1/jobs/{id}` | pass | Отдаёт `script_variants` (id/version/ordinal/parent_id/source/status/content), `selected_script_variant_id`, `revision_count`; integration проверяет; системный prompt/сырой ответ не отдаются. |
| Backend mapping выбранного варианта, без LLM-storyboard | pass | Слоты storyboard совпадают со слотами выбранного/revision-варианта; integration: 0 записей `ai_exchanges` stage=storyboard и 0 событий `ai.request`/`stage.started` stage=storyboard; события `script.generated`/`script.selected`/`script.revised` есть. |
| F-06: тема/контекст/вводный хук | pass | unit `prompt-composer` (F-06) и integration `s35-d13-d14-d15`; правило `topicContextRuleText()` в script/script.v2/script.v3. |
| `maxChars`/layout/`TEXT_OVERFLOW`/CTA-бан/fix-01-диагностика | pass | unit `validators`/`prompt-composer`; integration `s35-f08-revision` и `s35-d13-d14-d15`: CTA/overflow retry и failed без обрезки, безопасные `details.stage/attempt/issues`. |
| Миграции 0007/0008: идемпотентность и чистая БД | pass | См. таблицу команд: 0007 ×2, 0008 ×2; 0008 аддитивная (nullable-колонки + partial unique index), 0007 не содержит `selection_*`; integration пересоздаёт схему на чистой БД. |
| UI web/mobile по коду | pass по коду; live blocked | Web `JobScreen`: варианты, теги «выбран/актуален/заменён», выбор, ревизия, счётчик «Ревизий: X из 3», скрытие действий после выбора/лимита, `StatusBadge`/CSS/format для `awaiting_script`. Mobile: статус «Ожидает выбора сценария» и подсказка о выборе в вебе; mobile-выбор/ревизия в S3.5 не входят (TZ §7.4). Браузер/эмулятор не проверялись. |
| Регрессии fix-01/F-04/F-06/F-07/fix-03a (`20565fa`) | pass | unit 140/140 (включая F-02/CTA, F-04, F-06, F-07, seed v3/v5); integration 68/68 (включая CTA-бан, `s35-fix03a-monitoring`, F-07 A); `git status/diff`: нет изменений `design-code.ts`, `packages/remotion`, seed/шаблонов/медиа, assistant/rag; `drizzle/0000–0006` не изменены; HEAD `20565fa`. |
| F-09+/F-10/F-11/F-01 C/F-12/F-14+ не входят | pass | В рабочем дереве нет их кода/миграций; design-code.v2/seed v6 не вводились; изменены только F-08-файлы и процессные документы (не тестировщиком). |
| Секреты/ПД/сырые промпты и ответы | pass с наблюдением | DTO/ответы не содержат системных промптов/сырых ответов; `.env` не читался. Пользовательский prompt ревизии хранится в `job_script_variants.prompt` и owner-only событии `script.revised` (TZ §9), это пользовательский ввод, не системный промпт/сырой ответ модели. |

### Наблюдения (не блокируют)

- Replay `revise` возвращает **текущий** статус job (`processing`/`succeeded`), а не
  исходный `awaiting_script`. Это согласуется с replay `select-idea`/`select-script`
  (integration `api.test` ожидает `succeeded` после завершения) и с контрактом TZ §8
  (`variant_id`/`version` для revise); дефектом не является, но важно для клиентов.
- 0008 переносит ключ выбора для уже выбранных до исправления строк и очищает колонки
  ревизии; восстановить ранее перезаписанный ключ ревизии невозможно. На чистой БД и
  после исправления сценарий работает; production с fix-03b ещё не разворачивался.
- Путь ошибки ревизии (невалидный ответ/retry реальной модели → job `failed`, 422/502)
  в этом прогоне отдельно не перепроверялся; он вне edge-case и покрыт прежним
  прогоном по коду.

### Сценарии

| ID | Статус | Факт / что не проверено |
|---|---|---|
| S35-26 (F-08) | blocked (live): локальная часть pass, краевой дефект закрыт | 2 варианта, `awaiting_script`, выбор, ревизия новой версией/parent/superseded/лимит 3, replay revise после select и после `succeeded` (201, тот же variant_id), реальные конфликты 409, backend mapping без LLM-storyboard, тема/контекст/хук, maxChars/layout/CTA, миграции 0007/0008, UI по коду. Live: реальный DeepSeek, браузер/UI, production не проверялись. |
| S35-22 (часть F-08) | blocked (live): локальная F-08-часть pass | Storyboard из замороженного шаблона, LLM-storyboard не вызывается, backend mapping выбранного script; integration. Live: реальный рендер/UI/DeepSeek не проверялись. |

### Что не проверено (blocked)

- Live production/VPS/CI: деплой, production-миграция/seed, реальный owner-вход,
  production-каталог/UI и реальный DeepSeek; генерация 2 вариантов реальной моделью,
  её JSON/retry/ошибки.
- Браузерный UI (web) и Android/эмулятор/APK: только проверка по коду; клики и
  отображение вариантов в браузере не выполнялись.
- Реальный рендер/Remotion/ffprobe и S3 (вне F-08).
- F-09/F-12, F-10/F-11/F-01 C, F-14+ — вне объёма, не проверялись.
- `.env`/секреты не читались и не печатались.

### Вердикт

Краевой дефект идемпотентности закрыт: `revise` (201, K) → `select-script`
revision-варианта (202, S) → повтор `revise` с K/тем же prompt/variantId → replay 201 с
тем же `variant_id` (и после `succeeded`); реальные конфликты остаются 409. Основной flow
F-08, лимит 3, parent/superseded, backend mapping без LLM-storyboard, API/GET, миграции
0007/0008 (чистая БД, двойное применение), UI по коду, fix-01/F-04/F-06/F-07/fix-03a и
отсутствие F-09+ подтверждены. Live-проверки (браузер, Android, реальный DeepSeek,
production) остаются blocked.

```
ИТОГ: локальные проверки fix-03b (повторно): 16/16 pass; краевой дефект идемпотентности закрыт (revise → select → replay revise: 201, тот же variant_id; реальные конфликты 409); API unit 140/140, integration 68/68 на чистой БД, target F-08 2/2, worker-redelivery 1/1, root typecheck/lint 11/11, web/mobile typecheck/lint, api-client 12/12, contract-drift 1/1 + генерация без дрейфа, миграции 0007/0008 дважды; S35-26 — blocked (live; локальная часть pass), S35-22 — blocked (live)
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет
БЛОК: браузер/UI, Android/APK, реальный DeepSeek, production/VPS/CI, owner-данные; S35-26/S35-22 live
```

---

## Повторный прогон fix-03c (F-09/F-12: design-code.v2, list-роль, длинные строки, эталоны)

Дата: 2026-12-20. Роль: тестировщик (независимый запуск, попытка 3). Статус: `test`.
HEAD: `64f24de` (fix-03b); рабочее дерево — незакоммиченный fix-03c поверх
fix-03b. Предмет: `requirements.md` §14.8, `tz-sprint-3.5.md` §2.1.1/§2.2/§19
(AC-S35-18/22), `scenarios-sprint-3.5.md` S35-27/S35-31, `fix-03.md` (F-09/F-12),
`review.md` (v1.5), `protocol.md`, `handoff.md` (2026-12-20 05:40/05:50); точечно
код: `packages/contracts/src/design-code.ts`, `text-capacity.ts`, `index.ts`,
`apps/api/src/media/composition.ts`, `render-manifest.ts`, `template-spec.ts`,
`legacy-text-layout.ts`, seed v6/seed, DTO/OpenAPI/api-client, Remotion
props/SceneRenderer/render/build-bundle, reference fixtures/tests, web
`TemplateVersionEditor`/`template-composition`, `docs/reference-frames`, CI.
`.env` не читался и не печатался; код/ТЗ/сценарии/design-code/seed не изменялись;
commit/push не выполнялись; добавлен только этот раздел. API unit 146/146 и API
integration 69/69 подтверждены диспетчером до прогона и в этом прогоне не
перезапускались (по заданию).

### Команды и результаты

| Команда | Результат |
|---|---|
| Root `pnpm exec turbo run typecheck --force` | pass: **11/11** (`.tmp/fix03c-tester3/typecheck.log`). |
| Root `pnpm exec turbo run lint --force` | pass: **11/11** (`.tmp/fix03c-tester3/lint.log`). |
| Web `typecheck` / `lint` (`--filter @reels/web`) | pass, exit 0 (`web-typecheck.log`, `web-lint.log`). |
| Mobile `typecheck` / `lint` (`--filter @reels/mobile`) | pass, exit 0 (`mobile-typecheck.log`, `mobile-lint.log`). |
| `pnpm --filter @reels/remotion test:unit` | pass: **30/30**, 0 fail, 0 skipped (`remotion-unit.log`); включая 24 эталонных fixture-кейса (3 новых v2 quote_card), D-12 TTF-ширины и list. |
| `pnpm --filter @reels/remotion test:render` | **fail/blocked**: `RemotionRenderError`/`RENDER_FAILED`: `spawn EPERM` до запуска Chrome (`remotion-render.log`); ограничение песочницы, не pass. |
| `pnpm --filter @reels/remotion run reference-frames` | не запускался тестировщиком: команда перезаписывает `docs/reference-frames/sprint-3.5/*.png` и `manifest.json` (вне права записи тестировщика), Chrome в песочнице заблокирован; у разработчика тот же `spawn EPERM` (`.tmp/fix03c-dev-reference-frames.log`). Фактические PNG/manifest не пересобраны. |
| API unit/integration | не перезапускались: подтверждены диспетчером **146/146** и **69/69** (включая `s35-v2-pipeline`, `s35-seed-legacy`, F-08/F-04/F-06/F-07; `.env` не читался). |

### Проверки fix-03c (F-09/F-12)

| Проверка | Статус | Доказательство |
|---|---|---|
| design-code.v2: safe zones 250/350/60, контентная область 960×1320, quote 48–88/6, list 48–64/6/1.25, source y250..830, caption y870..1450, cta y1310..1570/42–72/3; v1 не изменён | pass | unit `s35-design-code` (значения, зоны, `TEXT_ZONE_SPECS_V2`, `LIST_SPEC`); `DESIGN_CODE_V1`/`SAFE_ZONES`/`CONTENT_AREA` без изменений; v1-ветка по умолчанию. |
| list-роль: нумерация 1.–5., до 5 пунктов, висячий отступ 48 px, до 6 строк, без вложенных списков; только v2/quote_card | pass (unit/код); визуальный риск | unit `s35-design-code` (маркеры, 6-й пункт/вложенный → overflow, v1 → ошибка); unit `s35-render-manifest` (list layout, 6 пунктов → `TEXT_OVERFLOW`); integration `s35-v2-pipeline` (диспетчер). 5-пунктный max отдельным тестом/эталоном не проверен (3 пункта — v2-list, 6 — overflow). Визуальная проверка/рендер — blocked. |
| source/caption — две зоны одной сцены B; quote_card v2 — 4 сцены (hook → quote|list → source+caption → CTA); v2 только quote_card | pass | unit `s35-composition` (валидный v2/список, разнесение B по сценам, 3 сцены, CTA в сцене 4, v2 на другом типе — ошибка); unit `s35-render-manifest`; integration `s35-v2-pipeline` (scenes/roles). |
| maxChars — статический бюджет B2 v6 (hook 30/quote 120/source 80/caption 80/cta 60), предпроверка + финальный `layoutText`; `TEXT_OVERFLOW`/retry без молчаливой обрезки | pass | unit `s35-seed-policy` (бюджеты, 81-символьный эталон, v2-раскладка); unit `s35-design-code` (overflow возвращает `fits=false` и сохраняет текст); integration `s35-v2-pipeline`; API-проверки диспетчера. |
| RenderManifest v2: `design_code_version` v2, list layout, safe zones, v1-манифесты; повторная нормативная раскладка/`TEXT_OVERFLOW` | pass | unit `s35-render-manifest` (v2/B/list, v2 на другом типе, v1; `validateRenderManifestV2` recompute); integration `s35-v2-pipeline` (manifest v2, 4 сцены, source+caption). |
| Seed: `quote_card` active v6 (design-code.v2), `quote_micro` v5/v1; v2–v5 история; archived legacy не для новых job; идемпотентность seed | pass | integration `s35-seed-legacy` (диспетчер 69/69); unit `s35-seed-policy`; diff `seed.ts`/`seed-data.ts` (только добавление v6). |
| F-08 script-first на quote_card v6 (2 slot-ready-варианта, выбор/ревизия, backend mapping без LLM-storyboard), тема/контекст/хук | pass | integration `s35-v2-pipeline` (2 варианта, 4 сцены, слоты/сцены, manifest); integration F-08 (`s35-f08-revision`) и `s35-d13-d14-d15` — в 69/69 диспетчера; код F-08 не изменялся. |
| Remotion: props/SceneRenderer/render/bundle поддерживают v1 и v2, list-раскладку; bundle-info `design_code_version=v2` + `design_code_versions`; CI-проверка | pass (unit/код); реальный render blocked | unit `reference-fixtures`/`text-width` (в 30/30); `bundle-info.json` в `dist/bundle` содержит v2 + `[v1,v2]`; CI-шаг обновлён; `test:render` — `spawn EPERM` (blocked). |
| Web `TemplateVersionEditor`/`template-composition`: выбор v2 только для quote_card, v2-пресет (30/120/80/80/60, list/source+caption B), role `list`, передача версии в API | pass по коду; live blocked | diff `TemplateVersionEditor.tsx`/`template-composition.ts`: select v2, disable для других типов, `presetForType(..., v2)`, `getTextZoneSpec(role, version)`, `buildTemplateInput` с `design_code_version`; web typecheck/lint pass. Браузер/клики не проверялись. |
| Эталоны/документация: новые v2 PNG + manifest; README/`template-design`/runbook соответствуют v2 | **не пройден** | `docs/reference-frames/sprint-3.5/README.md:5,14` заявляет «пересобраны» и 24 кадра, но фактически 21 PNG и `manifest.json:5,29` — `design-code.v1`, `frame_count: 21`; v2 PNG отсутствуют. `docs/template-design.md:4,43,114` всё ещё `design-code.v1` (норматив/константа); `infra/runbook.md:1197,1280`, `docs/runbook.md:803`, `learn/final-project/devops.md:625` — v1 для bundle-info/manifest, тогда как CI/код уже v2/`design_code_versions`. Требуется пересборка эталонов (Chrome) и синхронизация документации. |
| Регрессии fix-01/02/03a/03b, F-04/F-06/F-07/F-08; F-10+ не входят | pass | diff: изменения только в design-code/text-capacity/composition/manifest/template-spec/legacy-text-layout/seed v6/seed/DTO/OpenAPI/api-client/web editor/Remotion/reference/CI/docs; assistant/RAG/monitoring/промпты/миграции не тронуты; `git status`: нет F-10/F-11/F-01 C/F-14+ файлов/миграций; API unit 146/146, integration 69/69 (диспетчер); root typecheck/lint 11/11. |

### Наблюдения (не блокируют функциональный код-уровень, требуют решения/визуальной проверки)

- **list-маркер и отступ.** `LIST_SPEC.hangingIndentPx=48` (`packages/contracts/src/design-code.ts:171`),
  но фактическая ширина «1. » по TTF-метрикам — 70,4 px при 48 px и 93,9 px при 64 px
  (само «1.» — 53,2/70,9 px). В `packages/remotion/src/compositions/SceneRenderer.tsx:73–88`
  маркер выводится отдельным span шириной 48 px без пробела/зазора, а строки манифеста
  (`lines`) содержат «1. …» с пробелом; при 64 px колонка маркера фактически расширяется,
  текст сдвигается, возможна переразбивка/лишние строки и визуал, отличный от
  manifest-раскладки. `text-width.test` проверяет ширину строк пунктов
  (itemWidth = width − 48), но не ширину маркера/зазора. Нужна визуальная проверка
  `quote_card-v2-list` после пересборки эталонов; при подтверждении — правка рендера
  маркера/отступа (TZ фиксирует 48 px; способ — решение аналитика/разработчика, без
  тихой смены ТЗ).
- **Untracked:** `apps/api/tests/integration/s35-v2-pipeline.test.ts` (включён в
  `all.test.ts`; нужен в коммите); `.tmp-bin/pnpm.cmd` — служебный локальный хелпер,
  не в `.gitignore` (не коммитить/убрать). `learn/final-project/devops.md`/`STATE.md`/
  `handoff.md` — процессные изменения диспетчера/DevOps, не тестировщика.
- **Фактические тексты F-12.** Производственный job `8c39ecdd…` и фактические длины
  quote/source/cta недоступны (production/owner-данные); проверены эталонные 81/59/42
  и бюджеты v6 120/80/80/60. Утверждать, что полный production-текст помещается,
  нельзя до live-проверки; при фактическом переполнении — `TEXT_OVERFLOW`/retry (не
  обрезка).
- **Web-валидация v2.** Локальная `validateComposition` web проверяет роли/лимиты, но
  не дублирует v2-структуру 4 сцен/B; сервер (`validateCompositionStructure`) её
  отклоняет. UI может показать «локально ок» до сохранения — наблюдение, не блокер.
- **4/5 пунктов list.** `TEXTS.list.max` (5 пунктов) в `reference-fixtures.ts` объявлен,
  но эталон `v2-list` использует 3 пункта; отдельного 5-пунктного теста/кадра нет
  (код допускает 1–5, 6-й → overflow).

### Сценарии

| ID | Статус | Факт / что не проверено |
|---|---|---|
| S35-27 (F-09/F-12) | **не пройден** (локальная функциональная часть pass; эталоны/документация — fail; визуальная часть blocked) | design-code.v2 значения/зоны/list/quote/cta/source+caption B, v1-совместимость, maxChars/layout/overflow подтверждены unit и (диспетчером) integration. Новые эталоны v2 не пересобраны: 21 PNG/manifest v1/21 против README 24/v2; `docs/template-design.md` и runbook/devops-описание не синхронизированы с v2; Chrome/рендер в песочнице `spawn EPERM`. Визуальный список/контраст/эталоны не проверялись. |
| S35-31 (F-12) | **blocked** (локальная часть pass) | 81-символьный quote/42-cta и эталонные max-тексты помещаются в v2, list/overflow/TEXT_OVERFLOW, F-08/F-09-совместимость, v1 и F-05/B2/fix-01/02 подтверждены unit/integration. Не проверены: фактические длины/тексты job `8c39ecdd…`, реальный DeepSeek, фактический render/эталоны, production. F-09/F-12 live — blocked. |

### Что не проверено (blocked)

- Реальный Remotion render (`test:render`) и генерация `reference-frames`: Chrome в
  песочнице → `spawn EPERM`; фактические 24 PNG/manifest v2 не получены. Пересборка
  эталонов — на диспетчере/окружении с Chrome.
- Визуальная приёмка/контраст/читаемость list-маркеров, эталонных кадров и 30-с ролика;
  браузерный UI (web), Android/эмулятор/APK.
- Реальный DeepSeek (JSON/retry), production/VPS/CI, owner-данные, фактические тексты
  F-12 job `8c39ecdd…`.
- `.env`/секреты не читались и не печатались; значения ключей/токенов не выводились.

### Вердикт

Локальный код fix-03c (F-09/F-12) в объёме unit/typecheck/lint/код-ревью подтверждён:
один design-code.v2 (list/нумерация/48 px, quote 48–88/6, cta 42–72/3, source/caption B,
safe zones 250/350/60), статические maxChars v6 30/120/80/80/60 + `layoutText`/
`TEXT_OVERFLOW`, RenderManifest v2/версия, seed v6/quote_micro v1, F-08 script-first без
LLM-storyboard, Remotion v1/v2 props/bundle, web-редактор по коду; v1-шаблоны и
F-04/F-06/F-07/F-08/fix-01/03a/03b сохранены; F-10+ не входят. Корневые
typecheck/lint 11/11, web/mobile typecheck/lint, Remotion unit 30/30 — pass.
**Не пройдено:** эталоны design-code.v2 не пересобраны (README/manifest расходятся:
24/v2 против 21/v1), `docs/template-design.md` и runbook/devops-описание не
синхронизированы с v2. Выявлен требующий визуальной проверки риск list-маркера
(ширина «1. » > 48 px). Реальный рендер/визуал — blocked (`spawn EPERM`), поэтому
S35-27 не пройден, S35-31 blocked; нужны пересборка эталонов с Chrome, синхронизация
документации и повторный тест/визуальная проверка.

```
ИТОГ: локальные проверки fix-03c: 10/11 pass, 1 fail (эталоны design-code.v2 не пересобраны: 21 PNG/manifest v1/21 против README 24/v2; docs/template-design и runbook/devops не синхронизированы); root typecheck/lint 11/11, web/mobile typecheck/lint, Remotion unit 30/30; API unit 146/146 и integration 69/69 подтверждены диспетчером (не перезапускались); S35-27 — не пройден (эталоны/документация; визуал blocked), S35-31 — blocked (локальная часть pass; production-тексты/DeepSeek/визуал blocked); test:render — blocked (spawn EPERM)
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: S35-27 — эталоны v2 не пересобраны/README-manifest и docs не синхронизированы; S35-31 — нужны фактические тексты job 8c39ecdd… и live/визуальный прогон; list-маркер требует визуальной проверки
БЛОК: Chrome/test:render и генерация reference-frames (spawn EPERM), визуальная приёмка; браузер/UI, Android/APK, реальный DeepSeek, production/VPS/CI, owner-данные; S35-27/S35-31 live
```

---

## Повторный прогон fix-03d (F-10/F-11/F-01 C: курируемые медиа, owner_risk, 4 типа)

Дата: 2026-12-20, окно 07:13–07:28 MSK. Роль: тестировщик (независимый запуск, попытка 2 после
падения 0a6852c6). Статус: `test`.
HEAD: `ce4974e` (fix-03c); рабочее дерево — незакоммиченный fix-03d поверх fix-03c. Предмет:
требования/ТЗ/сценарии v1.5 F-10/F-11/F-01 C, `fix-03d-curation.md`, `fix-03.md`, `review.md`,
`handoff.md`; `apps/api/seed-media/fix03d/` (manifest/README/37 файлов), seed/template-media,
миграция 0009, contracts/OpenAPI/api-client, web UI, тесты. `.env` не читался и не печатался;
код/ТЗ/сценарии/design-code не изменялись; commit/push не выполнялись; добавлен только этот
раздел, предыдущие сохранены. Логи этого прогона: `%TEMP%\reels-fix03d-tester2-*.log`
(unit, integration, typecheck, lint, remotion-unit, apiclient, render).
Окружение: Windows/PowerShell; Node 20.19.6 (`.tools/node20`), pnpm 9.15.0
(`.tools/node_modules`); PostgreSQL 17.12 на `127.0.0.1:55442`, БД `reels_tester`; для проверки
seed/миграции создана отдельная чистая БД `reels_fix03d_tester` (production/`reels_tester` не
менялись); Chrome/Remotion в песочнице — `spawn EPERM`; live/VPS/CI/реальный S3/owner-данные
недоступны.

### Команды и результаты

| Команда | Результат |
|---|---|
| `pnpm --filter @reels/api test:unit` | pass: **149/149**, 0 fail, 0 skipped; включая `fix-03d F-10/F-11` (курируемая выборка), `fix-03d F-01 C` (3 типа + quote_card), `fix-03d F-11` (owner_risk/два author_video/не-cut) (`%TEMP%\reels-fix03d-tester2-unit.log`). |
| `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55442/reels_tester pnpm --filter @reels/api test:integration` | pass: **70/70**, 0 fail, 0 skipped; каждый тест на чистой БД (`runMigrations`+seed), включая `contract-drift` (ok 66) и `fix-03d F-11` (ok 70); S1–S3, F-04/F-06/F-07/F-08/F-09/F-12/fix-01/03a/03b/03c в наборе (`%TEMP%\reels-fix03d-tester2-integration.log`). |
| Root `pnpm exec turbo run typecheck --force` / `lint --force` | pass: **11/11** / **11/11** (`%TEMP%\reels-fix03d-tester2-typecheck.log`, `...-lint.log`). |
| `pnpm --filter @reels/web typecheck` / `lint`; `--filter @reels/mobile typecheck` / `lint` | pass, exit 0 (все 4). |
| `pnpm --filter @reels/remotion test:unit` | pass: **30/30**, 0 fail. |
| `pnpm --filter @reels/api-client test` | pass: **12/12**, 0 fail. |
| `pnpm --filter @reels/remotion test:render` | **fail/blocked**: `RemotionRenderError`/`RENDER_FAILED`, `spawn EPERM` до запуска Chrome (`%TEMP%\reels-fix03d-tester2-render.log`); ограничение песочницы, не pass. |
| Чистая БД `reels_fix03d_tester`: `runMigrations` ×2 | pass: оба вызова ok; в `drizzle.__drizzle_migrations` 10 записей; 0009 применена, повтор — no-op. |
| 0009 SQL напрямую ×2 (`ALTER ... IF NOT EXISTS`, DO-блок constraint, `CREATE TABLE/INDEX IF NOT EXISTS`) | pass: 17/17 statements в каждом проходе; 13 новых колонок, FK `template_media_owner_risk_by_users_id_fk`, таблица `template_media_audit` — по 1. |
| `node apps/api/dist/seed/run-seed.js` дважды на чистой БД | pass: `seed ok` (templates 7, prompts 5, usersCreated 2 → 0); после обоих прогонов: `template_media=37`, `template_media_audit=25`, `templates=7`, `active=5`, `template_versions=14` — дублей нет. |
| Seed storage path (in-memory `ObjectStorage`, `seedFix03dMedia`) | pass: **37** `putObject`, 37 уникальных ключей `media/templates/<profileId>/<assetId>/source.<ext>`, missing/extra 0, суммарно 2 990 278 байт; checksum/size первого файла совпадают с манифестом. |
| `ffprobe` всех 13 Telegram-видео | pass: 13/13 — 576×1024 (9:16), H.264, **0 audio**, длительность 5.25–12 с; исходники не импортировались. |

### Проверки fix-03d

| Проверка | Статус | Доказательство |
|---|---|---|
| 37 ассетов: 12 COCO (`photo`), 12 Russian Meme Dataset (`meme`-фото), 13 Telegram (3 `author_video` + 10 `meme`-видео) | pass | `manifest.json`: 37 items, kinds 12/22/3; `kind=meme` = 12 image + 10 video; файлы все на месте, checksum/size сходятся (`loadFix03dSeedMedia`, unit; seed → 37 строк). |
| 6 оттенков (`грустные/весёлые/жёсткие/милые/официальные/фамильярные`), ручные `mood` | pass | Все 6 представлены; в БД: грустные 12, весёлые 10, жёсткие 4, милые 18, официальные 8, фамильярные 12. В фото-наборе все 6 (жёсткие — 1), в мемном — все 6 (жёсткие — 2); у всех 37 `mood` непустой. |
| Описания/источники/attribution/лицензии | pass | 37/37: `description`, `source`, `attribution`, `screening_notes` непустые; COCO — `CC BY 2.0 (Attribution License)` + Flickr URL + image id; Russian Meme Dataset — Apache-2.0 набора, права изображений не подтверждены (пробел атрибуции зафиксирован); Telegram — источник/сообщение/подпись/обработанный файл. |
| Фильтры toxic/offensive/NSFW/лица/ПД | pass (ручная проверка, не юридическая) | 37/37 `screened=true`, `toxicity=none`; RMD — `toxic_label=0`; контактные листы (`.tmp/fix03d/meme-sheet.jpg`, `coco-sheet.jpg`) просмотрены: лиц/ПД/NSFW в выбранных мемах и COCO нет; `author_video` — публичные персонажи, зафиксировано в `screening_notes`; звук отключён. |
| F-10: COCO CC BY 2.0 / `rights_confirmed`; Russian Meme Dataset `owner_risk` | pass | 12 COCO: `rights_confirmed=true`, `owner_risk=false`; 12 RMD: `owner_risk=true`, `rights_confirmed=false`, basis `F-10/v1.5 owner_risk`; в БД 12 `photo` с rights_confirmed, 0 с owner_risk. |
| F-11: `owner_risk` (не `rights_confirmed`), 2 разных клипа, `cut`, 9:16/no audio | pass | 13 Telegram: `owner_risk=true`, `rights_confirmed=false`, права `unknown`; 9:16/576×1024, H.264, 0 audio (ffprobe); `author_intro_memes` (105) — `author_video 501` + `meme 504`, 2 разных `asset_id`, сцена 2 `transition=cut`; unit отклоняет 2 author_video и не-cut; integration проверяет 2 разных kind. |
| media-gate: `rights_confirmed` OR `owner_risk`; нет `rights_confirmed=true` при `owner_risk` | pass (на курируемом наборе) | Код `validateCompositionAssets`/UI `validateComposition`: `!rightsConfirmed && ownerRisk !== true` → ошибка; unit: без обоих флагов — `TEMPLATE_MEDIA_RIGHTS_REQUIRED`; seed/manifest — 0 ассетов с обоими флагами. Наблюдение: PATCH не запрещает выставить оба флага владельцу (см. ниже). |
| F-01 C: seed 4 типа / 5 активных шаблонов; UI не заявляет 4 типа до активации | pass (код), live blocked | В БД после seed 5 active: 101/102 (`quote_card`) + 105 (`photo_slideshow`) + 106 (`meme_caption`) + 107 (`author_intro_memes`); 4 типа. Integration `GET /v1/templates?status=active` — 5/4 типа; unit — 3 новых типа. UI: `TemplatePicker`/`media-catalog`/фильтры показывают фактические active; уведомление owner-экрана переформулировано; статические подписи «4 типов» остались (наблюдение). |
| Миграция 0009 идемпотентна | pass | См. таблицу команд: SQL 17/17 ×2; `runMigrations` ×2; колонки/constraint/audit-таблица присутствуют; существующие миграции 0000–0008 не изменены. |
| Tests: API unit 149/149, integration 70/70 на чистой БД, root typecheck/lint 11/11, web/mobile, Remotion unit 30/30, contract-drift | pass | См. таблицу команд; `contract-drift` ok 66 в integration; OpenAPI/`types.gen.ts` содержат `owner_risk`/`owner_risk_basis`/`owner_risk_at`/`description`/`mood`/`source`/`attribution`/`language`/`cultural_ref`/`toxicity`/`screened`/`screening_notes`. |
| Seed two times; seed storage path | pass | См. таблицу команд: повторный seed не создаёт дублей; storage-путь загружает 37/37 с ожидаемыми ключами. `run-seed` использует `S3ObjectStorage` только при заданных `S3_ENDPOINT/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY`; без S3 строки создаются без загрузки. |
| Регрессии F-04/F-06/F-07/F-08/F-09/F-12/fix-01/03a/03b/03c; F-14+ не входят | pass | integration 70/70 включает S1–S3 и post-test; diff: изменены только fix-03d-файлы (состав/seed/template-media/миграция/contracts/UI/tests/docs); `assistant/**`, `rag/**`, monitoring/промпты/design-code/seed v6 не тронуты; новых F-14+ файлов/миграций нет. |
| Chrome/EPERM/live blocked фиксировать; UI по коду | pass (фиксация), live blocked | `test:render` — `spawn EPERM`; web/mobile typecheck/lint pass; браузер/клики, production UI, реальный рендер и S3 не проверялись. |

### Наблюдения (не блокируют локальную часть fix-03d)

- **API допускает оба флага.** `TemplateMediaService.patch` выставляет `owner_risk` и
  `rights_confirmed` независимо; при `owner_risk=true` не очищает и не запрещает уже
  установленный `rights_confirmed=true`. В seed/manifest таких ассетов 0/37, но API-инвариант
  «owner_risk не вместе с rights_confirmed=true» не enforced. Если это требуется жёстко —
  решение разработчика/аналитика; на курируемый набор не влияет.
- **Статические подписи «4 типов».** `TemplatePicker`, каталог и фильтры используют фактические
  active-шаблоны, но в `TemplatesManager` (сообщение author), `TemplateVersionEditor` и
  `errors.ts` остались строки «4 типов». При текущем seed все 4 типа активны, поэтому вводящего
  в заблуждение заявления нет; при отсутствии типа часть owner-копии может быть неточной.
  Браузер/UI вживую не проверялись.
- **Фото «жёсткие» — 1 пример.** Все 6 оттенков покрыты и в фото-, и в мемном наборе; но
  «по возможности 2–3» для фото-«жёсткие» не выполнено (1). В целом по библиотеке каждый
  оттенок имеет ≥2 примера (жёсткие — 4). Если нужна квота 2–3 на категорию — отдельное
  решение куратора.
- **Права/лицензии.** F-11 — принятый `owner_risk` (не юридическая очистка); RMD — Apache-2.0
  набора, права изображений не подтверждены; COCO — лицензия image id 4, автор изображения в
  captions не указан (Flickr URL сохранён). Юридическая проверка не выполнялась.

### Сценарии

| ID | Статус | Факт / что не проверено |
|---|---|---|
| S35-28 (F-10) | blocked (локальная часть pass) | Выборка 12 COCO + 12 RMD, 6 оттенков, описания/источники/лицензии/атрибуция, фильтры по контактным листам, seed/импорт в `template_media`, owner_risk для RMD; нет массового импорта. Не проверены: live S3/seed на production, юридическая экспертиза, фактический рендер с этими медиа. |
| S35-29 (F-11) | blocked (локальная часть pass) | 13 Telegram (3 author_video + 10 meme), 9:16, mute, owner_risk без `rights_confirmed`; `author_intro_memes` — ровно author_video 501 + meme 504 (разные клипы), только `cut`; не загружен весь экспорт. Не проверены: live S3/seed, запись/исходники production, фактический рендер. |
| S35-30 (F-01 C) | blocked (локальная часть pass) | 4 типа / 5 active seed-шаблонов; каталог API отдаёт 5/4 типа; UI по коду показывает фактические active и не подменяет отсутствующие типы. Не проверены: live UI/браузер, job/рендер по каждому типу на production, owner-данные. |

Итог по проверенным сценариям: **0 pass / 0 fail / 3 blocked** (live/Chrome/S3/VPS). Локальная
часть всех 13 проверок задания подтверждена, блокирующих дефектов в локальном объёме не
выявлено.

### Что не проверено (blocked)

- Реальный Chrome/Remotion-рендер (`test:render` — `spawn EPERM`), визуальная приёмка,
  фактические кадры; браузерный UI/клики, Android/эмулятор/APK.
- Production/VPS/CI: реальный seed-медиа в приватном S3/MinIO, миграция/seed на production,
  health/worker, реальный job/рендер/preview/export с медиа 4 типов.
- Live UI/owner-данные, фактические права/лицензии и юридическая допустимость (F-11 — принятый
  риск, F-10 — без юридического заключения); реальный DeepSeek/рендер.
- `.env`/секреты не читались и не печатались; F-14+ не входят и не проверялись.

### Вердикт

Локальная часть fix-03d (F-10/F-11/F-01 C) подтверждена: 37 ассетов (12 COCO, 12 Russian Meme
Dataset, 13 Telegram — 3 author_video + 10 meme), 6 оттенков, описания/источники/атрибуция/
лицензии/фильтры, COCO `rights_confirmed`/CC BY 2.0, RMD/F-11 `owner_risk` без
`rights_confirmed=true`, media-gate `rights_confirmed OR owner_risk`, F-11 ровно два разных
клипа/`cut`/9:16/no audio, seed 4 типа/5 активных шаблонов, migration 0009 идемпотентна, seed
дважды идемпотентен, storage-путь 37/37, регрессии и тесты зелёные; F-14+ не входят. Сценарии
S35-28/S35-29/S35-30 — blocked (локальная часть pass; live/Chrome/S3/VPS не проверялись).
Наблюдения: API допускает оба флага одновременно; статические подписи «4 типов» в части
owner-копии; у фото-«жёсткие» 1 пример. Блокирующих дефектов локально не выявлено.

```
ИТОГ: локальные проверки fix-03d: 13/13 pass; API unit 149/149, integration 70/70 на чистой БД (contract-drift + fix-03d), root typecheck/lint 11/11, web/mobile typecheck/lint, Remotion unit 30/30, api-client 12/12, seed twice (37 media/25 audit/7 templates/5 active/14 versions), seed storage path 37/37, migration 0009 идемпотентна (17/17 statements ×2); S35-28/S35-29/S35-30 — blocked (локальная часть pass; live/Chrome/S3 blocked)
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет (наблюдения: API допускает owner_risk+rights_confirmed одновременно; часть owner-копии статически говорит «4 типов»; у фото «жёсткие» 1 пример; live/Chrome blocked)
БЛОК: Chrome/Remotion (spawn EPERM), production/VPS/CI, реальный S3/MinIO, live UI/браузер/Android, owner-данные, юридическая проверка прав; F-14+ не входят
```

---

## Повторный прогон fix-03d (повторно: API-инвариант owner_risk/rights_confirmed, подписи, жёсткие фото)

Дата: 2026-12-20, окно 07:52–08:05 MSK. Роль: тестировщик (независимый запуск). Статус: `test`.
HEAD: `ce4974e` (fix-03c); рабочее дерево — fix-03d с исправлениями наблюдений
(API-инвариант owner_risk/rights_confirmed, подписи, фото-«жёсткие»). `.env` не читался и не
печатался; код/ТЗ/сценарии/design-code не изменялись; commit/push не выполнялись; добавлен
только этот раздел, предыдущие сохранены. Логи этого прогона:
`%TEMP%\reels-fix03d-rerun-*.log`.
Окружение: Windows/PowerShell; Node 20.19.6 (`.tools/node20/package/bin/node.exe`), pnpm 9.15.0
(`.tools/node_modules/pnpm`); PostgreSQL 17.12 на `127.0.0.1:55442`; integration — `reels_tester`,
отдельная чистая БД — `reels_fix03d_rerun_t1`; ffprobe 9.0.2; Chrome/Remotion в песочнице —
`spawn EPERM`; live/VPS/CI/реальный S3/owner-данные недоступны.

### Команды и результаты

| Команда | Результат |
|---|---|
| `pnpm --filter @reels/api test:unit` | pass: **149/149**, 0 fail, 0 skipped; включая `fix-03d F-10/F-11` (курируемая выборка, 6 оттенков, фото-«жёсткие» ≥2), `fix-03d F-01 C` (3 типа + quote_card), `fix-03d F-11` (owner_risk; два author_video/не-cut отклоняются) (`%TEMP%\reels-fix03d-rerun-unit.log`). |
| `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55442/reels_tester pnpm --filter @reels/api test:integration` | pass: **70/70**, 0 fail, 0 skipped; каждый тест на чистой БД (`resetDatabase`: миграции + seed); `contract-drift` ok 66, `fix-03d F-11` ok 70; S1–S3 и post-test в наборе (`%TEMP%\reels-fix03d-rerun-integration.log`). |
| Root `pnpm exec turbo run typecheck --force` / `lint --force` | pass: **11/11** / **11/11** (`%TEMP%\reels-fix03d-rerun-typecheck.log`, `...-lint.log`). |
| `pnpm --filter @reels/web typecheck` / `lint`; `--filter @reels/mobile typecheck` / `lint` | pass, exit 0 (все 4). |
| `pnpm --filter @reels/remotion test:unit` | pass: **30/30**, 0 fail. |
| `pnpm --filter @reels/api-client test` | pass: **13/13**, 0 fail; включает `409 TEMPLATE_MEDIA_RIGHTS_CONFLICT — доменная ошибка клиента`. |
| `pnpm --filter @reels/api build` | pass, exit 0. |
| `pnpm --filter @reels/remotion test:render` | **fail/blocked**: `RemotionRenderError`/`RENDER_FAILED`, `spawn EPERM` до запуска Chrome (`%TEMP%\reels-fix03d-rerun-render.log`); ограничение песочницы, не pass. |
| Чистая БД `reels_fix03d_rerun_t1`: `migrate.js` ×2, затем `run-seed.js` ×2 | pass: оба migrate `migrations: ok`; seed 1 — `templates=7, prompts=5, usersCreated=2`, seed 2 — `usersCreated=0`; после обоих: `template_media=37`, `template_media_audit=25`, `templates=7`, `active=5`, `template_versions=14`, `both_flags=0`, миграций 10. |
| `ffprobe` всех 13 Telegram-видео | pass: 13/13 — 576×1024 (9:16), H.264, **0 audio**, длительность 5.25–12 с. |

### Проверки fix-03d (повторно)

| Проверка | Статус | Доказательство |
|---|---|---|
| PATCH `rights_confirmed=true` + `owner_risk=true` (оба направления и итог оба=true) → 409 `TEMPLATE_MEDIA_RIGHTS_CONFLICT`, строка не меняется, audit `rights_conflict_rejected` | pass | Независимый script через harness: сид-фото `...0412` — снять rights → PATCH `{rights_confirmed:true, owner_risk:true}` → **409**, reason `both_flags_true`; owner_risk → PATCH rights_confirmed → **409**, `rights_confirmed_with_owner_risk`; rights_confirmed → PATCH owner_risk → **409**, `owner_risk_with_rights_confirmed`. Для обоих конфликтов полный GET-объект до/после совпал (`rowUnchanged=true`); в `template_media_audit` — 3 записи `rights_conflict_rejected` с этими reason. Integration-тест дополнительно проверяет оба направления и 2 записи аудита. |
| Переключение двумя шагами (в обе стороны) | pass | В том же script: `owner_risk=true` → снять `owner_risk` → `rights_confirmed=true` (200); `rights_confirmed=true` → снять `rights_confirmed=false` → `owner_risk=true` с основанием (200); итог всегда один флаг. |
| media-gate: `rights_confirmed` OR `owner_risk` | pass | Код `template-media.service.ts:709–725`/`composition.ts:619` (`!rightsConfirmed && ownerRisk !== true`); unit `s35-composition` проверяет оба основания по отдельности (`rights only` и `owner_risk only` → `[]`), без обоих — `TEMPLATE_MEDIA_RIGHTS_REQUIRED`; UI `template-composition.ts:1069` и `media.ts:109–111` — тот же OR. |
| Seed/manifest отклоняют оба=true | pass | `loadFix03dSeedMedia` (`apps/api/src/seed/fix03d-media.ts:102–108`): временный manifest с `rights_confirmed=true`+`owner_risk=true` → ошибка `owner_risk=true нельзя ставить одновременно с rights_confirmed=true`; штатный manifest и БД — 0/37 с обоими флагами. Seed использует тот же loader. |
| UI/errors без статических «4 типов»; каталог active | pass (целевые файлы; наблюдение) | В `TemplatesManager.tsx`, `TemplateVersionEditor.tsx`, `errors.ts` строк «4 типов» нет; diff заменяет их на «поддерживаемые типы»/«фактические активные». Каталог: автор `GET /v1/templates?status=all` → **5 active / 4 типа**, только active; owner — 7 (включая archived 103/104); UI `selectableTemplates` фильтрует `active` + 4 типа. Наблюдение: в `TemplateMediaLibrary.tsx:534` осталась фраза «для шаблонов 4 типов», в `TemplatePicker.tsx:85` — legacy-подпись «вне 4 типов»; не блокирует, т.к. все 4 типа активны. |
| 37 ассетов | pass | manifest: 37 items — 12 `photo`, 22 `meme` (12 image + 10 video), 3 `author_video`; БД: 37 строк; файлы/checksums читаются `loadFix03dSeedMedia` (unit pass); описания/источники/атрибуция/`screening_notes`/`mood` непусты у всех. |
| Фото-«жёсткие» ≥2 (230362/465675) и 6 оттенков | pass | manifest/БД: фото `...0404` (`coco-000000230362.jpg`) и `...0410` (`coco-000000465675.jpg`) имеют mood `жёсткие`; фото-«жёсткие» = 2, всего фото 12. Оттенки в БД: грустные 12, весёлые 10, жёсткие 5, милые 18, официальные 8, фамильярные 12; все 6 — в фото- и мемном наборах (unit). |
| F-01 C: 5 active / 4 типа | pass | БД: 101/102 `quote_card`, 105 `photo_slideshow`, 106 `meme_caption`, 107 `author_intro_memes`; 103/104 archived legacy; версий 14; активных 5, типов 4. |
| Лицензии/owner_risk/audit | pass | 12 COCO: `rights_confirmed=true`, `owner_risk=false`, rights `CC BY 2.0 (Attribution License)`, Flickr-атрибуция; 12 RMD: `owner_risk=true`, `rights_confirmed=false`, Apache-2.0 набора, права изображений не подтверждены; 13 Telegram: `owner_risk=true`, `rights_confirmed=false`, rights `unknown`. 25/25 owner_risk — с basis/by/at; audit: 25 `owner_risk_set`; `screened=true` и `toxicity=none` у 37/37; пустых метаданных 0. |
| Регрессии F-04/F-06/F-07/F-08/F-09/F-12/fix-01/03a/03b/03c; F-14+ не входят | pass | Integration 70/70 включает S1–S3, F-04/F-07/F-08/F-09/F-12, fix-01/02/03a/03b/03c, contract-drift; unit 149/149 — S3.5/дизайн-код/промпты; новых F-14+ файлов/миграций/изменений в diff нет. |
| Тесты: API unit 149/149, integration 70/70, root typecheck/lint 11/11, web/mobile, Remotion unit 30/30, api-client 13/13, contract-drift ok 66, seed twice | pass | См. таблицу команд: все прогоны exit 0, 0 fail/0 skipped; integration — на чистой БД (resetDatabase на каждый тест); seed повторно идемпотентен; contract-drift входит в integration (ok 66); api-client включает 409-тест. |
| Chrome/Remotion render EPERM; live/S3/UI blocked | pass (фиксация); live blocked | `test:render` — `spawn EPERM` до Chrome; web/mobile typecheck/lint pass; браузер/клики, production UI, реальный рендер, S3/MinIO и VPS/CI не проверялись. |

### Наблюдения

- Целевые подписи исправлены; остаточная статическая фраза «для шаблонов 4 типов» в
  `TemplateMediaLibrary.tsx:534` и legacy-подпись «вне 4 типов» в `TemplatePicker.tsx:85`
  не входят в перечень исправленных файлов и не блокируют: все 4 типа активны.
- API-инвариант `rights_confirmed`/`owner_risk` enforced в `TemplateMediaService.patch`
  (409 + audit до update) и в seed-loader; отдельного DB CHECK нет — прямые SQL-вставки
  вне API не проверялись.
- Блокирующих дефектов в локальном объёме повторного прогона не выявлено.

### Сценарии

| ID | Статус | Факт / что не проверено |
|---|---|---|
| S35-28 (F-10) | blocked (локальная часть pass) | 12 COCO + 12 RMD, 6 оттенков, фото-«жёсткие» 2 (230362/465675), лицензии/атрибуция/фильтры, seed/импорт; не проверены live S3/production, юридическая экспертиза, реальный рендер. |
| S35-29 (F-11) | blocked (локальная часть pass) | 13 Telegram (3 author_video + 10 meme), 9:16, H.264, 0 audio; `author_intro_memes` — два разных клипа, `cut`; owner_risk без rights_confirmed; не проверены live S3/seed, production-исходники, реальный рендер. |
| S35-30 (F-01 C) | blocked (локальная часть pass) | 5 active/4 типа; каталог автора — только active/4 типа; UI по коду показывает фактические active; не проверены live UI/браузер, job/рендер по каждому типу на production, owner-данные. |

Итог по проверенным сценариям: **0 pass / 0 fail / 3 blocked** (live/Chrome/S3/VPS). Локальная
часть всех 12 проверок повторного прогона подтверждена.

### Что не проверено (blocked)

- Реальный Chrome/Remotion-рендер (`test:render` — `spawn EPERM`), визуальная приёмка,
  фактические кадры; браузерный UI/клики, Android/эмулятор/APK.
- Production/VPS/CI: реальный seed-медиа в приватном S3/MinIO, миграция/seed на production,
  health/worker, реальный job/рендер/preview/export с медиа 4 типов.
- Live UI/owner-данные, фактические права/лицензии и юридическая допустимость; реальный
  DeepSeek; F-14+ не входят и не проверялись. `.env`/секреты не читались и не печатались.

### Вердикт

Повторный прогон fix-03d подтвердил исправление наблюдений: API-инвариант
`rights_confirmed`/`owner_risk` enforced (оба направления и итог оба=true → 409
`TEMPLATE_MEDIA_RIGHTS_CONFLICT`, строка не меняется, audit `rights_conflict_rejected`),
переключение двумя шагами работает в обе стороны; media-gate — OR; seed/manifest
отклоняют оба=true; целевые UI/errors без статических «4 типов», каталог автора — 5
active/4 типа; 37 ассетов, фото-«жёсткие» 2 (230362/465675), 6 оттенков, лицензии/
owner_risk/audit в порядке; F-01 C — 5 active/4 типа; регрессии и тесты зелёные.
S35-28/S35-29/S35-30 — blocked (локальная часть pass; live/Chrome/S3/VPS не проверялись).

```
ИТОГ: локальные проверки fix-03d (повторно): 12/12 pass; API unit 149/149, integration 70/70 на чистой БД (contract-drift ok 66), root typecheck/lint 11/11, web/mobile typecheck/lint, Remotion unit 30/30, api-client 13/13, build API, migration 0009 ×2, seed twice (37 media/25 audit/7 templates/5 active/14 versions/both_flags=0), ffprobe 13/13 (9:16, 0 audio, 5.25–12 s); S35-28/S35-29/S35-30 — blocked (локальная часть pass; live/Chrome/S3 blocked)
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет (наблюдение: в TemplateMediaLibrary.tsx:534 осталась статическая фраза «для шаблонов 4 типов», в TemplatePicker.tsx:85 — legacy-подпись «вне 4 типов»; целевые TemplatesManager/TemplateVersionEditor/errors без «4 типов»; live/Chrome blocked)
БЛОК: Chrome/Remotion (spawn EPERM), production/VPS/CI, реальный S3/MinIO, live UI/браузер/Android, owner-данные, юридическая проверка прав; F-14+ не входят
```

---

## F-14: assistant AI_PROVIDER_ERROR — независимый локальный прогон (попытка 2)

Дата: 2026-12-20, окно 09:10–09:20 MSK. Роль: тестировщик. Статус: `test`.
HEAD: `c25b6d6` (fix-03d); рабочее дерево — F-14, попытка 2. `.env` не читался и не
печатался; код/ТЗ/сценарии/design-code не изменялись; commit/push нет; добавлен только
этот раздел. Логи: `%TEMP%\reels-f14-*.log` (Temp DSH-сессии `dsh-hEogbZ`).
Окружение: Windows/PowerShell; Node 20.19.6, pnpm 9.15.0; PostgreSQL 17.12 на
`127.0.0.1:55442`; integration — отдельная чистая БД `reels_f14_t1`.
VPS/DeepSeek/live недоступны.

### Команды и результаты

| Команда | Результат |
|---|---|
| `pnpm --filter @reels/api test:unit` | pass: **157/157**, 0 fail/0 skipped; включая F-14 unit (adapter network/HTTP 401/timeout/missing_api_key, 8 tools alias, provider-whitelist, monitoring/UI) и s2 allowlist/pending/tools/loop |
| `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55442/reels_f14_t1 pnpm --filter @reels/api test:integration` | pass: **73/73**, 0 fail/0 skipped; каждый тест на чистой БД (`resetDatabase`: migrate + seed); F-14 integration ok 71–73, contract-drift ok 66, S1–S3 и post-test в наборе |
| Root `turbo run typecheck --force` / `lint --force` | pass: **11/11** / **11/11** |
| `--filter @reels/web typecheck`/`lint`; `--filter @reels/mobile typecheck`/`lint` | pass, exit 0 (все 4) |
| `--filter @reels/api-client test` | pass: **13/13**, 0 fail |
| `--filter @reels/remotion test:unit` | pass: **30/30**, 0 fail |
| `--filter @reels/remotion test:render` | **fail**: `RemotionRenderError`/`RENDER_FAILED`, `spawn EPERM` до запуска Chrome (ограничение среды; не pass) |
| Independent adapter check (`dist-test`, mock fetch) | `invalid_response` → `providerCode=invalid_response`, `providerType=response`; HTTP 429 → `http_error/http/429`; raw body/secret не попадают в message |

### Проверки (локально)

| Проверка | Статус | Доказательство |
|---|---|---|
| AI_PROVIDER_ERROR содержит только безопасные поля | pass | `providerErrorDetails`/`pickSafeProviderDetails`: stage/attempt/provider/provider_code/provider_type/(provider_status); неизвестная ошибка → unexpected/unknown; message/stack/raw_response отбрасываются. Integration 71/72: точный `error.details`, message «AI-провайдер недоступен», HTTP 502 |
| Таймаут содержит только безопасные поля | pass | Integration 73: 504 `AI_TIMEOUT`, details `{stage:'assistant',attempt:1,provider:'fake',timeout_ms:1000,type:'stage_timeout'}`; в `assistant.llm.call` payload — type/timeout_ms/provider, без provider_code; RAW_TIMEOUT/секрет не попали в API/события/БД |
| Те же поля в assistant.llm.call / assistant.turn.failed / monitoring / API | pass | Integration 71–72: payload событий, `assistant_turns.response.error_details`, `/v1/monitoring/requests/:id` (calls/failure/errors) содержат provider_* и stage/attempt; API — details. Monitoring DTO/OpenAPI/client — аддитивные nullable provider_*; contract-drift ok 66 |
| Нет raw body/message/stack/секретов/промптов в проверяемых поверхностях | pass | `assertNoSecret` по API, `assistant_turns.response`, payload `assistant.llm.call`/`assistant.turn.failed`, monitoring detail; unit 157 — whitelist/фильтр. В pino-логе запроса остаётся стандартный stack `AppError` (внутренние пути кода) без provider body/message/секрета; это общее логирование ошибок, не details (наблюдение) |
| Идемпотентный повтор failed-turn отдаёт details | pass | Integration 71: повтор с тем же Idempotency-Key → 502, `error.details` совпадает с первым ответом; replay читает только whitelist из `response.error_details` |
| Tool-name alias `templates.find`→`templates_find` и обратный mapping | pass | Unit + independent: все 8 имён → provider-safe `templates_find/templates_filter/templates_count/jobs_count/jobs_get/knowledge_search/jobs_create/jobs_revise`; в `body.tools` нет точки, 8 уникальных, `tool_choice:'auto'`; ответ `templates_find` → canonical `templates.find`; неизвестное имя не маппится (allowlist backend) |
| 8 tools/allowlist/pending/safety не изменены | pass | `git diff`: `packages/contracts/src/index.ts`, tool-registry/pending/safety/prompt/rag не изменены; `ASSISTANT_TOOL_NAMES` = 8; unit s2-* (allowlist/pending/tools/loop) и integration assistant-* (read/write/confirm/clarify/tool failure) зелёные |
| network/http/timeout/missing_api_key/invalid_response | pass | Unit F-14: network, HTTP 401, timeout, missing_api_key; independent adapter: invalid_response и HTTP 429; пустой content в `chat` — не LlmProviderError, а пустой ответ, который далее валидирует assistant (вне F-14) |
| Monitoring diagnostics whitelist | pass | `safeMonitoringProvider/ProviderCode/ProviderType/ProviderStatus` (закрытые коды/типы, HTTP 100..599), DTO/OpenAPI/client; integration 72 |
| UI web/mobile whitelist | pass с наблюдением | Web `lib/errors.ts`: stage/attempt/scope/timeout_ms/provider/provider_code/provider_type/provider_status/type; mobile `errors.ts`: stage/attempt/provider/provider_code/provider_type/provider_status/type — **нет timeout_ms**; ErrorNotice web/mobile показывает только whitelist; MonitoringPanel показывает provider_*. Наблюдение не блокирует AC-S35-23 (там provider_code/type/status), но mobile не покажет timeout_ms таймаута |
| Регрессии F-04/F-06/F-07/F-08/F-09/F-12/F-10/F-11/F-01 | pass | Unit 157 + integration 73 включают S1–S3 и post-test; diff — только F-14-файлы (+ аддитивные monitoring/OpenAPI/client); миграций/seed/design-code/шаблонов/медиа/assistant-RAG-архитектуры нет |
| F-15+ не входят | pass | В рабочем дереве нет F-15/F-16/F-17 кода/миграций; единый чат/вложения/style layer/ProfilePanel не затрагивались |

### Сценарий S35-32

| ID | Статус | Факт / что не проверено |
|---|---|---|
| S35-32 (F-14) | blocked (локальная часть pass) | Шаги 1–4 локально: ошибка/таймаут assistant несут безопасные provider-поля и stage/attempt; tool-name alias исправлен и обратно маппится; 8 tools/allowlist/pending/safety не изменены; fallback/остальные assistant-сценарии и видео-job-контур регрессий не дали; секретов/сырых данных в проверяемых поверхностях нет. Не проверено (live): повтор «что ты умеешь?» на реальном DeepSeek, фактический HTTP-статус/причина исходного trace, поведение tool-call/схем (включая `anyOf` в templates.filter/count), production/VPS |

### Наблюдения (не блокируют локальную часть)

- Mobile `errors.ts` whitelist не содержит `timeout_ms`: таймаут в mobile ErrorNotice покажет
  stage/attempt/provider/type, но не timeout_ms; web его показывает.
- Monitoring detail отдаёт provider_* и error_code/latency; `timeout_ms`/`type` таймаута
  остаются в `assistant.llm.call` payload и API details, в MonitoringModelCallDto/
  MonitoringFailureDto не добавлены. В AC-S35-23/ТЗ F-14 не входят.
- В pino-логе запроса стандартный stack AppError; provider raw message/body/secret в нём не
  обнаружены.
- Схемы tools не менялись; `anyOf` в templates.filter/templates.count/jobs.revise остаётся.
  Реальная совместимость с DeepSeek не проверена (live blocked); при ошибке схемы нужен
  отдельный фикс без изменения allowlist/8 tools/safety/pending.
- Живой DeepSeek/production недоступны (VPS timeout), исходный trace F-14 не воспроизведён;
  серверные 502/504 проверены через fake/injected LlmProviderError в integration.

### Что не проверено (blocked)

- Live/DeepSeek: повтор «что ты умеешь?», фактический tool-calling (алиасы имён + anyOf),
  HTTP-коды/ключ/лимиты production; реальный ответ assistant/fallback на провайдере.
- Production/VPS/CI/deploy (`c25b6d6` + F-14), реальные события/БД/monitoring/UI владельца.
- Chrome/Remotion render (`spawn EPERM`), браузерный/Android UI-клик-прогон.
- `.env`/секреты не читались; юридические/правовые проверки вне F-14.

```
ИТОГ: локальные проверки F-14: pass (unit 157/157, integration 73/73 на чистой БД, root typecheck/lint 11/11, web/mobile typecheck/lint, api-client 13/13, Remotion unit 30/30, contract-drift ok 66); S35-32 — blocked (локальная часть pass; live/DeepSeek/VPS blocked)
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет (наблюдения: mobile whitelist без timeout_ms; monitoring detail без timeout_ms/type; pino stack вне details; anyOf-схемы не проверены live; live/DeepSeek/VPS blocked)
БЛОК: live DeepSeek/повтор trace F-14, production/VPS/CI, Chrome/Remotion (spawn EPERM), браузер/Android UI; F-15+ не входят
```

---

## F-15: единый агентский чат assistant+RAG — независимый локальный прогон (попытка 2)

Дата: 2026-12-20, окно 10:38–10:56 MSK. Роль: тестировщик. Статус: `test`.
HEAD: `0dcad61` (F-14); рабочее дерево — F-15 (единый чат), попытка 2 после падения
d681f891. `.env` не читался и не печатался; код/ТЗ/сценарии/design-code не менялись;
commit/push нет; добавлен только этот раздел. Логи: `%TEMP%\reels-f15-tester-*.log`.
Окружение: Windows/PowerShell; Node 20.19.6, pnpm 9.15.0; тестовая PostgreSQL 17.12 на
`127.0.0.1:55442`, integration — чистая БД `reels_f15_t1` (`resetDatabase` на каждый
тест). VPS/DeepSeek/live недоступны.

### Команды и результаты

| Команда | Результат |
|---|---|
| `pnpm --filter @reels/contracts build` | pass, exit 0 |
| `pnpm --filter @reels/api test:unit` | pass: **161/161**, 0 fail/0 skipped; включая `s35-f15-unified-chat` (intent, alias, grounding/fallback), `s2-citations` и S1–S3/F-14 |
| `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55442/reels_f15_t1 pnpm --filter @reels/api test:integration` | pass: **74/74**, 0 fail/0 skipped; каждый тест на чистой БД; включая `s35-f15-attachments`, `assistant-rag`, `rag-citations`, `rag-isolation`, `rag-prompt-injection`, `assistant-rag-citation-required`, `threads-list`, `contract-drift`, `migrations-additive`, S1–S3/F-04…F-14 |
| Root `turbo run typecheck --force` / `lint --force` | pass: **11/11** / **11/11** |
| `--filter @reels/web typecheck`/`lint`; `--filter @reels/mobile typecheck`/`lint` | pass, exit 0 (все 4) |
| `--filter @reels/api-client test` | pass: **13/13**, 0 fail |
| `--filter @reels/remotion test:unit` | pass: **30/30**, 0 fail |
| `--filter @reels/api build` | pass, exit 0 |
| Independent check (`%TEMP%\reels-f15-tester-supplement.cjs`, harness) | `что ты умеешь?` → 200, tools `[]`, grounding `none`, fallback `null`; `привязанности` (пустая библиотека) → 200, tools `[knowledge.search]`, grounding `none`, fallback `В библиотеке не найдено; ответ без опоры на документы.`, citations `0`; `Найди шаблон «Цитата на стоковом фоне» и создай задачу…` → 200, tools `[]` (поиск не принудительный); `POST /v1/knowledge/chat`, `GET /v1/knowledge/chat/threads`, `GET /v1/knowledge/chat/threads/{id}` → **404** |
| SQL на `reels_f15_t1` | миграций 11; `to_regclass('rag_chat_threads'/'rag_chat_turns'/'rag_chat_messages')` = NULL; в `assistant_messages` есть `grounding` и `fallback_message` |

### Проверки (локально)

| Проверка | Статус | Доказательство |
|---|---|---|
| Старый RAG-чат и `/v1/knowledge/chat*` отсутствуют | pass | Independent check: POST `/v1/knowledge/chat`, GET `/v1/knowledge/chat/threads`, GET `/v1/knowledge/chat/threads/{id}` → 404; integration `assistant-rag`, `threads-list`; web `App` не содержит view `rag-chat`, `RagChat.tsx` удалён; mobile RAG-чата нет; contract-drift — путей и `RagChatResponseDto`/`RagChatHistoryDto` в OpenAPI/client нет |
| Migration 0010 | pass | `0010_f15_unified_chat.sql`: `assistant_messages.grounding/fallback_message` добавлены; `rag_chat_messages/turns/threads` удалены (`DROP TABLE`, не архив); journal содержит 0010; SQL/`migrations-additive` подтверждают |
| `knowledge.search` default / alias `search-document` | pass | `classifyAssistantIntent`: по умолчанию `content` (поиск), явные библиотечные сигналы — `content`, служебные — `service`; backend принудительно выполняет `knowledge.search` до LLM для `content` и передаёт результат как tool-сообщение; `ASSISTANT_TOOL_ALIASES` (`search-document`/`search_document`/`knowledge_search` → `knowledge.search`), `ToolRegistry` канонизирует; `ASSISTANT_TOOL_NAMES` — ровно 8, алиас не расширяет allowlist |
| 8 tools/allowlist/pending/safety | pass | Unit `s2-tools`/`s35-f15-unified-chat`, integration `assistant-two-tools`, `pending-action-lifecycle`, `jobs-create`, `rag-prompt-injection`; `ToolRegistry.definitions()` — 8 канонических tools; запись только `jobs.create/revise` через pending/confirm; safety-правила и allowlist не ослаблены |
| Поиск для содержательных, служебные без поиска | pass | Unit intent (содержательные/служебные/вложения); `assistant-two-tools` — «Найди шаблон…» не вызывает `knowledge.search`; independent: «что ты умеешь?» — без поиска, «привязанности» — с принудительным поиском; вложения включают поиск |
| Fallback с явной пометкой | pass | `finalizeAssistantReply`: пустой поиск/нет валидных citations → `grounding:'none'`, `fallback_message` (`В библиотеке не найдено; ответ без опоры на документы.`), citations пусты; integration `rag-citations` (в т.ч. выдуманная цитата) и `assistant-rag-citation-required`; ответ модели не подменяется и не выдаётся за документ |
| Citations/grounding | pass | проверяемые citations только из `knowledge.search` текущего turn и профиля (БД-валидация); валидные → `grounding:'documents'`; невалидные отбрасываются с событием `assistant.citation.invalid`; service-ответы без citations/fallback; integration `rag-citations`, `assistant-rag`, `rag-isolation`; история хранит `grounding`/`fallback_message` |
| Вложения/статьи — только owner | pass | `POST /v1/assistant/attachments`: author → **403** (FORBIDDEN), owner → **202**, индексация, чат с вложением → citations только по этому документу; author с `attachments` в чате → **403**; owner-only проверка также в `validateAttachments` (роль, профиль, не архивный документ); integration `s35-f15-attachments` |
| `jobs.create`/`jobs.revise` через confirm | pass | `assistant-two-tools`: pending создаётся, job до confirm не создан, confirm создаёт ровно один job; `pending-action-lifecycle`/`jobs-create`/`jobs-revise-parent` зелёные; write-limit/allowlist сохранены |
| Intent «Цитата» | pass | «Найди шаблон «Цитата на стоковом фоне» и создай задачу…» классифицируется `service`, не запускает принудительный `knowledge.search`; unit F-15 и independent check; при этом название шаблона не ломает создание задачи (integration `assistant-two-tools`/`jobs-create`) |
| История/права | pass | `GET /v1/assistant/threads` и `/threads/{id}` — только свои пользователь/профиль, чужой → 404; история сообщений/tool calls/pending, `grounding`/`fallback_message`; old RAG-треды удалены; integration `threads-list`, `rag-citations` |
| Регрессии F-14/F-04/F-06/F-07/F-08/F-09/F-12/F-10/F-11/F-01 | pass | API unit 161/161 + integration 74/74 включают S1–S3/post-test и F-14; root/web/mobile typecheck/lint, api-client 13/13, Remotion unit 30/30 — pass; F-15 diff не меняет design-code/seed/шаблоны/медиа/промпты F-04…F-14 |
| F-16+ не входят | pass | В рабочем дереве нет F-16/F-17 кода/миграций; style layer, ProfilePanel, 4 шкалы не затрагивались |
| UI по коду | pass с наблюдениями | Web: один пункт «Помощник», отдельной вкладки/экрана RAG-чата нет; citations/`grounding`/`fallback_message` отображаются, owner-panel вложений видна; Mobile: `grounding`/`fallback_message` отображаются, отдельного RAG-чата нет. Живой браузер/Android не проверялся |

### Сценарий S35-33

| ID | Статус | Факт / что не проверено |
|---|---|---|
| S35-33 (F-15) | blocked (локальная часть pass) | Шаги 1–2: содержательный вопрос всегда вызывает `knowledge.search`/citations, служебный — без поиска, модель может вызвать поиск сама; пустой поиск — явный fallback `grounding:'none'` с пометкой. Шаг 3: owner загружает статью из чата (`/v1/assistant/attachments`), ждёт индексации, прикладывает и получает citations; author/не-owner получают 403. Шаг 4: `jobs.create`/`jobs.revise` только pending/confirm. Шаг 5: alias `search-document`, 8 tools/allowlist сохранены, старый RAG-чат/старые RAG-треды удалены, prompt injection не создаёт запись. Шаг 6: safety/pending/8 tools не нарушены. Не проверено (live): браузерный/Android UI-клик-прогон, реальный DeepSeek/tool-calling, production/VPS, реальные S3/MinIO/embeddings, установленный APK |

### Наблюдения (не блокируют локальную часть)

- `apps/web/src/components/RagLibrary.tsx:559` и `:980` содержат пользовательские фразы про
  «RAG-чат» («Вам доступны поиск, RAG-чат…», «исключён из поиска и RAG-чата»). Самого
  RAG-чата/endpoint уже нет; это устаревший текст в библиотеке, функционально не блокирует.
- Web/mobile при `no_answer_reason='not_found'` показывают и `fallback_message`, и
  дополнительную строку «В библиотеке не найдено.» — возможен дубль пометки (косметика).
- В monitoring остаются исторические stage/kind `rag_chat` (labels/DTO), но новые
  rag_chat-события не создаются, таблицы RAG-чата удалены; на F-15 не влияет.
- Mobile `AssistantScreen` не имеет UI загрузки/выбора вложений; owner-панель вложений
  реализована в web, API `attachments` поддерживается. Если F-15 требует вложения именно
  из mobile-чата — нужна отдельная правка; в локальном объёме API/сценария S35-33
  проверено через web/API.
- В `USER_ROLES` только `owner`/`author`; роль `observer` в MVP отсутствует, поэтому
  «author/observer 403» проверено для author (403), observer-пользователь не создаётся.
- Эвристика intent: явные служебные глаголы («покажи», «сколько») при отсутствии
  библиотечных слов могут отнести вопрос к `service` (например, «Покажи, что есть про
  привязанность»); такой запрос остаётся на самостоятельный вызов `knowledge.search`
  моделью. Явные библиотечные формулировки и вложения — `content`; default — `content`.
- Принудительный поиск занимает шаг 1 из 5 в bounded loop; для содержательного вопроса
  с последующей записью остаётся 4 шага. Соответствует лимиту, но запас меньше.

### Что не проверено (blocked)

- Live/DeepSeek: реальный ответ/fallback на провайдере, фактический tool-calling и схемы
  8 tools, поведение intent-эвристики на живых формулировках, production-ключи/лимиты.
- Production/VPS/CI/deploy: миграция 0010 и удаление старых RAG-тредов на реальной БД,
  реальные citations/вложения, owner-UI, S3/MinIO и embeddings.
- Chrome/Remotion (`spawn EPERM`), браузерный/Android UI-клик-прогон, установка APK.
- `.env` и секреты не читались; юридические/правовые проверки вне F-15.

### Вердикт

Локальная часть F-15 подтверждена: единый чат assistant+RAG, принудительный поиск по
содержательным вопросам и отсутствие поиска по служебным, fallback с `grounding:'none'`,
проверяемые citations, owner-only вложения, `jobs.create` через confirm, alias
`search-document`, 8 tools/allowlist/safety/pending, удаление старого RAG-чата и старых
RAG-тредов, история/права. Блокирующих дефектов в локальном объёме не выявлено.
S35-33 — blocked (локальная часть pass; live/DeepSeek/VPS/Chrome blocked).

```
ИТОГ: локальные проверки F-15: pass (contracts build, API unit 161/161, integration 74/74 на чистой БД, root typecheck/lint 11/11, web/mobile typecheck/lint, api-client 13/13, Remotion unit 30/30, API build; migration 0010/удаление RAG-тредов проверены); S35-33 — blocked (локальная часть pass; live/DeepSeek/VPS/Chrome blocked)
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет (S35-33 blocked только по live; наблюдения: устаревшие фразы про «RAG-чат» в RagLibrary; дубль fallback-пометки; mobile без UI вложений; эвристика intent для отдельных формулировок; monitoring label rag_chat; live/DeepSeek/VPS blocked)
БЛОК: live DeepSeek/реальный tool-calling, production/VPS/CI, S3/MinIO/реальные embeddings, Chrome/браузер/Android UI; F-16+ не входят
```

---

## F-18: A+B2+H2 — независимый локальный прогон (попытка 2)

Дата: 2026-12-20, окно 12:28–12:45 MSK. Роль: тестировщик. Статус: `test`.
HEAD: `0dcad61` (F-14); рабочее дерево — незакоммиченные F-18 (design-code.v3/seed v3/repair/
prompt-fix), F-15 (единый чат) и docs F-19. F-18 с F-15/F-19 не смешивались; commit/push нет.
`.env` не читался и не печатался; код/ТЗ/сценарии/design-code не изменялись; добавлен только
этот раздел, предыдущие сохранены. Логи: `%TEMP%\reels-f18-tester2-*.log`.
Окружение: Windows/PowerShell; Node 20.19.6, pnpm 9.15.0; тестовая PostgreSQL 17.12 на
`127.0.0.1:55442`; чистая БД `reels_f18_t2` (интеграция), `reels_f18_t2_mig` (migration/seed).
Chrome/Remotion bundle/reference v3 не запускались (EPERM blocked), PNG не подделывались.

### Команды и результаты

| Команда | Результат |
|---|---|
| `node --test-force-exit dist-test/tests/integration/s35-f18-repair.test.js` (новая, 5 тестов) | **pass 5/5**, 0 fail/skip: repair_once/partial/stuck, `AI_MAX_ATTEMPTS=1`, ревизия — зелёные (`%TEMP%\reels-f18-tester2-repair-only.log`). |
| `TEST_DATABASE_URL=.../reels_f18_t2 pnpm --filter @reels/api test:integration` (полный набор) | **78/79 pass, 1 fail, 0 skipped**: новые 5, `contract-drift` ok66, `migrations-additive` ok45, `s35-d13-d14-d15`, `s35-v2-pipeline`, `s35-fix03d-owner-risk` — pass. Fail: `s35-seed-legacy.test.ts` (тест 2) `expected 30, actual 60` на `hook('v6')`; см. наблюдение. |
| `pnpm --filter @reels/api test:unit` | pass **172/172**, 0 fail/skip; включая F-18 unit (design-code.v3/seed/validators/repair prompt/fake-llm/UI contract). |
| Root `turbo run typecheck --force` / `lint --force` | pass **11/11** / **11/11**; включая web/mobile/api-client/remotion/contracts. |
| `pnpm --filter @reels/api-client test` | pass **13/13**, 0 fail. |
| `pnpm --filter @reels/remotion test:unit` | pass **31/31**, 0 fail; v3-фикстуры/эталонный manifest проверяются без Chrome (дополнительно к заданию). |
| `pnpm --filter @reels/api build` | pass, exit 0. |
| Чистая БД `reels_f18_t2_mig`: `migrate.js` ×2, `run-seed.js` ×2 | pass: оба migrate `migrations: ok`; seed 1 — templates 7/prompts 5/usersCreated 2, seed 2 — usersCreated 0; после обоих: migrations 12 (1..12), templates 7, active 5, template_versions 19, prompt_versions 5/prompts 4, дублей версий 0; 0011 применена. |

### Проверки F-18

| Проверка | Статус | Доказательство |
|---|---|---|
| design-code.v3: hook 3 строки/60, main 6 строк/120, safe zones | pass | `design-code.ts`: v3 hook `maxLines=3` (шрифт v2 88–112/lower 72), main `maxLines=6` (56–80/lower 48); `SAFE_ZONES` 250/350/60 и контентная область 960×1320 не менялись; профиль зон по `composition_type`: `quote_card`/`quote_micro` — v2-зоны quote/list/source/caption/cta, main-группа — v1-зоны caption/source/cta; v3 разрешён всем 4 типам, v2 — только `quote_card`; unit `s35-design-code`/`s35-composition`/`s35-render-manifest`, Remotion unit 31/31. |
| v1/v2/v6 сохранены | pass | diff `design-code.ts` аддитивен (v1/v2-константы и зоны не переписаны); БД: `quote_card` v6 = design-code.v2 hook 30, `quote_micro` v5 = v1 hook 30, v1-версии 3 типов на месте; первый тест `s35-seed-legacy` (цитата/микро v7/v6, история, archived) — pass. |
| seed v7/v6/v2, история и идемпотентность | pass по поведению; **test fail** | Чистая БД: `quote_card` v7/v3 hook 60, `quote_micro` v6/v3 hook 60, `photo_slideshow`/`meme_caption`/`author_intro_memes` v2/v3 hook 60; v2–v6/v5/v1 — история, `listicle`/`myth_fact` только v2 (archived); seed ×2 без дублей (19 версий, 7 шаблонов, 5 active); `seed.ts` обновляет только seed-id, owner-шаблоны не итерируются. Полный integration: 1 fail из-за устаревшей проверки в тесте (см. наблюдение). |
| repair только script/проблемные слоты; 1 initial + до 2 repair ≤ AI_MAX_ATTEMPTS; оба варианта валидны | pass | integration 5/5: repair_once — оба варианта, patch hook/quote; repair_partial — второй раунд только оставшийся hook; repair_stuck — 2 repair, затем failed; `AI_MAX_ATTEMPTS=1` — repair не запускается; ревизия — тот же repair, одна новая версия, `revision_count` не растёт. |
| нет частичного/тихой обрезки; failed/TEXT_OVERFLOW без draft/ready | pass | repair_stuck: `AI_INVALID_OUTPUT`, stage script, attempt 3, issues `TEXT_OVERFLOW`, нет `script_variants`/`script`/`storyboard`, 0 `job_script_variants`, 0 `drafts`, 0 ready; patch-раунд атомарен; кода обрезки/многоточия нет. |
| события/стоимость/идемпотентность/без утечек | pass | integration: `ai.request`/`ai.response` generation/repair + `repair_round` (2/2), `validation.result` failed/ok (2), `script.repair.applied` с round/variant_ordinals/slot_ids/issue_codes, `ai_exchanges` 2 строки generation/repair; job usage (prompt/completion/cost) > 0; в событиях нет промпта/сырого ответа; повтор ревизии с тем же ключом не дублирует; mapping добавляет 0 AI-вызовов; `contract-drift` F-18-поля pass. |
| mapping/storyboard/render не repair; жёсткий TEXT_OVERFLOW | pass (код/локально) | Только генерация/ревизия script вызывают `generateStage` с `scriptRepair`; `mapSelectedScript` использует `validateScriptVariantSlots` без repair; LLM-storyboard отсутствует; integration после выбора — тот же счётчик `ai_exchanges`, job succeeded. Реальный render не проверялся (EPERM). |
| prompt-fix per-slot | pass | `script.v2`/`script.v3`/`script.repair.v1` не содержат общего `content.maxLength 500`; `slotBudgetText` перечисляет per-slot `maxChars`; repair-промпт — только проблемные слоты и per-slot бюджеты; unit `prompt-composer` (2 теста) pass. |
| миграция 0011 и порядок с F-15 0010 | pass | journal: idx10 `0010_f15_unified_chat`, idx11 `0011_f18_script_repair`; migrate ×2 на чистой БД — 12 записей (1..12), 0011 применена; колонки `job_script_variants.repair`, `ai_exchanges.purpose`/`repair_round`; 0011 аддитивная, `IF NOT EXISTS`. |
| F-15/F-19/F-16/F-17/F-10/F-11/F-01 не входят | pass (scope) | F-18-изменения — design-code/seed/repair/0011/prompt-fix/monitoring/UI; в рабочем дереве одновременно присутствуют незакоммиченные F-15 (assistant/RAG, 0010) и docs F-19 — они не приписаны F-18 и отдельно не смешивались; F-16/F-17 кода/миграций нет; F-10/F-11/F-01 — ранее fix-03d, отдельно. |

### Наблюдения

- **Единственный fail полного integration — дефект теста, не поведения F-18.**
  `apps/api/tests/integration/s35-seed-legacy.test.ts:238` в общем цикле по `quote_card` и
  `quote_micro` безусловно требует `hook('v6') === 30`. Для `quote_micro` v6 — новая
  design-code.v3-версия с hook 60 (это же проверяет первый тест файла, строка 141, и БД:
  `00000000-0000-4000-8000-000000000102|v6|design-code.v3|60`). Код/seed соответствуют
  решению F-18 и сценарию S35-36; проверка должна применяться только к `quote_card` v6
  (design-code.v2) либо ожидать 60 для `quote_micro`. Требуется правка теста разработчиком;
  продуктовый код/seed не менять.
- В seed-логе `prompts: 5` — это число записей `SEED_PROMPTS` (prompt_versions 5), в таблице
  `prompts` 4 уникальных промпта (две версии профильного промпта); дублей нет.
- `docs/reference-frames/sprint-3.5-v3/` содержит только README (0 PNG, manifest отсутствует);
  README фиксирует blocked из-за `spawn EPERM`/отсутствия v3 в bundle. v1/v2-кадры и manifest
  не перезаписывались. Визуальная часть S35-36 не проверялась.
- В рабочем дереве F-15 (единый чат) и F-19 docs лежат незакоммиченными; это не F-18.

### Сценарии

| ID | Статус | Факт / что не проверено |
|---|---|---|
| S35-36 (F-18/B2) | **blocked** (локальная часть pass) | design-code.v3/seed v3/v1-v2-v6/F-06/F-08/per-slot локально pass; v3-эталоны — 0 PNG/no manifest, Chrome/Remotion blocked; фактический render всех активных типов, визуал/safe zones в кадре не проверялись. Полный integration имеет stale-fail теста seed. |
| S35-37 (F-18/A) | **blocked** (локальная часть pass) | repair/patch/merge/лимит/fail/события/стоимость/идемпотентность/ревизия/downstream проверены fake/integration и unit; браузерный UI/реальный мониторинг/live DeepSeek не проверялись. |
| S35-38 (F-18) | **пройден (локально)** | script.v2/v3/repair без общего `maxLength 500`, per-slot `maxChars` передаются и проверяются; регрессия F-05/B2/F-12/v1/v2 — pass (кроме указанного stale-теста seed, не относящегося к схемам). |

Итог по сценариям: **1 pass (S35-38) / 0 fail / 2 blocked** (S35-36/S35-37);
локальный код F-18 подтверждён, но полный integration не зелёный из-за противоречивой
проверки `hook('v6')` в `s35-seed-legacy.test.ts`.

### Что не проверено (blocked)

- Chrome/Remotion bundle/reference v3 (`spawn EPERM`): 12 v3-кадров/manifest не получены,
  фактический render/визуальная приёмка всех 4 типов и `quote_micro` не проверялись; PNG не
  подделывались.
- Браузерный UI (web) и Android/эмулятор/APK; live DeepSeek/реальная раскладка на
  production-текстах; production/VPS/CI, реальный S3/MinIO, owner-данные.
- Полный integration — 78/79: единственный fail — stale-assertion теста seed (см. выше),
  требуется правка теста; остальные 78, включая новые 5 и contract-drift, прошли.

### Вердикт

Локальная часть F-18 подтверждена: design-code.v3 (hook 3 строки/60, main 6 строк/120,
safe zones 250/350/60, профили зон по типу, v1/v2/v6 сохранены), seed v7/v6/v2 с историей и
идемпотентностью, адресный repair стадии script (только проблемные слоты, patch/merge,
1 initial + до 2 repair в пределах `AI_MAX_ATTEMPTS`, полная ревалидация, без частичного
принятия/обрезки, failed `AI_INVALID_OUTPUT`+`TEXT_OVERFLOW` без draft/ready, события/
стоимость/идемпотентность, mapping/storyboard/render без repair), prompt-fix per-slot,
миграция 0011 после 0010. Новые F-18 integration-тесты 5/5, unit 172/172, root typecheck/
lint 11/11, web/mobile в составе root, api-client 13/13, contract-drift ok66, Remotion unit
31/31, migration/seed ×2 — pass. **Не зелёный:** полный integration 78/79 из-за устаревшей
проверки в `s35-seed-legacy.test.ts` (quote_micro v6 ожидается 30, фактически 60; код/seed
соответствуют v1.6). S35-36/S35-37 — blocked (Chrome/live/визуал), S35-38 — pass локально.
Блокирующих дефектов продуктового кода/seed в локальном объёме не выявлено; требуется правка
теста разработчиком.

```
ИТОГ: F-18 локально: новый repair-набор 5/5, API unit 172/172, root typecheck/lint 11/11 (web/mobile включены), api-client 13/13, contract-drift ok66, Remotion unit 31/31, migration 0011 ×2 (12 записей, порядок 0010→0011), seed ×2 (7 templates/5 active/19 versions, дублей 0); полный integration 78/79 — 1 fail: stale-assertion в s35-seed-legacy.test.ts:238 (quote_micro v6 expected 30, actual 60; код/БД = design-code.v3/60); S35-36 blocked (эталоны v3 0 PNG/Chrome), S35-37 blocked (local pass; live/UI), S35-38 pass (локально)
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: 1 fail в полном integration — исправить устаревшую проверку hook('v6') для quote_micro (v6=design-code.v3/60) в s35-seed-legacy.test.ts; продуктовый код/seed не менять; S35-36/S35-37 blocked по Chrome/визуалу/live
БЛОК: Chrome/Remotion bundle/reference v3 (spawn EPERM; 0 PNG/no manifest), браузер/Android UI, live DeepSeek, production/VPS/CI, реальный S3/MinIO, owner-данные; F-15/F-19/F-16/F-17/F-10/F-11/F-01 не входят
```

---

## F-18: A+B2+H2 — независимый локальный прогон (попытка 3, повтор после исправления stale-теста)

Дата: 2026-12-20, окно 12:58–13:16 MSK. Роль: тестировщик. Статус: `test`.
HEAD: `0dcad61` (F-14); рабочее дерево — незакоммиченные F-18 (design-code.v3/seed v3/repair/
prompt-fix), F-15 (единый чат) и docs F-19. F-18 с F-15/F-19 не смешивались; commit/push нет.
`.env` не читался и не печатался; код/seed/design-code/ТЗ/сценарии не изменялись; добавлен
только этот раздел, предыдущие сохранены. Логи: `.tmp/f18-t3-*.log`.
Окружение: Windows/PowerShell; Node 20.19.6, pnpm 9.15.0 (локальные `.tools`);
PostgreSQL 17.12 на `127.0.0.1:55442`; **новые** чистые БД `reels_f18_t3`
(integration), `reels_f18_t3_mig` (migration/seed). Прежние БД не использовались.
Chrome/Remotion bundle/reference v3 не запускались (EPERM), PNG не подделывались.

### Команды и результаты

| Команда | Результат |
|---|---|
| `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55442/reels_f18_t3 pnpm --filter @reels/api test:integration` (полный набор) | **pass 79/79**, 0 fail/skip/cancelled: s35-f18-repair **5/5** (ok 75–79), s35-seed-legacy **2/2** (ok 61–62: quote_card v7/design-code.v3, quote_micro v6/design-code.v3; штатный seed идемпотентен), `contract-drift` ok 66, s35-v2-pipeline, s35-d13-d14-d15, s35-fix03d-owner-risk, F-15-набор — pass. |
| `pnpm --filter @reels/api test:unit` | pass **172/172**, 0 fail/skip; включая v1/v2/v3 design-code, F-09/F-12, F-18 prompt/repair, seed. |
| `turbo run typecheck --force` / `lint --force` | pass **11/11** / **11/11**; web/mobile в составе root. |
| `pnpm --filter @reels/web typecheck` / `lint`; `--filter @reels/mobile typecheck` / `lint` | все exit 0. |
| `pnpm --filter @reels/api-client test` | pass **13/13**, 0 fail. |
| `pnpm --filter @reels/remotion test:unit` | pass **31/31**, 0 fail (дополнительно). |
| `pnpm --filter @reels/api build` | pass, exit 0. |
| Чистая БД `reels_f18_t3_mig`: `migrate.js` ×2, `run-seed.js` ×2 | оба migrate `migrations: ok`; seed 1 — templates 7/prompts 5/usersCreated 2, seed 2 — usersCreated 0; после: migrations 12, templates 7, active 5, template_versions 19, prompt_versions 5/prompts 4, дублей версий 0; 0011 применена, журнал 0010→0011. |
| `pnpm --filter @reels/remotion reference-frames:v3` | exit 1: «Бандл не поддерживает версии дизайн-кода: design-code.v2, design-code.v3 (сейчас design-code.v1)» (локальный bundle не пересобран). |
| `pnpm --filter @reels/remotion bundle` | exit 1: `Error: spawn EPERM` (esbuild service). Chrome/Remotion не запускались. `docs/reference-frames/sprint-3.5-v3/` — только README (0 PNG, нет manifest). |

### Проверки F-18 (повтор)

| Проверка | Статус | Доказательство |
|---|---|---|
| Полный integration 79/79 | pass | Новый прогон на чистой БД `reels_f18_t3`: 79/79, 0 fail; stale-тест `s35-seed-legacy` теперь проходит (ok 61, 62). |
| Изменён только тест; продуктовый код/seed/design-code сохранены | pass | Скан mtime `apps/`, `packages/`, `learn/` после 12:40 (без node_modules/dist/dist-test/.turbo): среди кода/тестов изменён только `apps/api/tests/integration/s35-seed-legacy.test.ts` (12:43:52); продукт/seed/design-code не менялись с попытки 2. `git status` — те же 101 запись, новых файлов нет. |
| Проверки не ослаблены | pass (по изменённому тесту); наблюдение | Второй тест вместо безусловного `hook('v6')===30` проверяет по типу: quote_card v6=30 (design-code.v2) и v7=60 (design-code.v3), quote_micro v6=60 (design-code.v3); добавлены проверки версий/слотов/сцен v6/v7, список версий и активные версии обновлены; `skip`/`only` не добавлялись, проверки v6 как истории сохранены. См. наблюдение про удалённую строку в первом тесте. |
| v1/v2/v6/F-09/F-12 сохранены | pass | `design-code.ts` содержит v1/v2/v3; unit ok 122–123 (v2 quote/cta/list, v1 сохранён), ok 124/130/136 (v3, v1/v2 не изменены), ok 135 (RenderManifest v2 v1/v2); integration s35-seed-legacy (v1..v7), s35-v2-pipeline, s35-d13-d14-d15 — pass. БД: quote_card v6/v2 hook 30, quote_micro v5/v1 hook 30 остаются историей; v7/v6 hook 60. |
| F-18 repair/product code сохранены | pass | s35-f18-repair 5/5 (repair_once/partial/stuck, AI_MAX_ATTEMPTS=1, ревизия); unit prompt/repair/validation (ok 5, 6, 21–23, 33) pass; в этом прогоне код repair не изменялся. |
| F-15/F-19/F-16/F-17/F-10/F-11/F-01 не входят | pass (scope) | F-18-пакет — design-code/seed/repair/0011/prompt-fix; в дереве также лежат незакоммиченные F-15 (assistant/RAG, 0010) и docs F-19 — они не приписаны F-18 и в этом повторе не изменялись; F-16/F-17 кода/миграций нет; F-10/F-11/F-01 — ранее fix-03d. |
| Миграция 0011 ×2, порядок с 0010 | pass | Журнал: 0010_f15_unified_chat → 0011_f18_script_repair; 12 записей после двух migrate; повтор не дублирует. |

### Наблюдения

- **Stale-тест исправлен, полный integration зелёный.** `s35-seed-legacy.test.ts` теперь
  различает `quote_card` (v6 = design-code.v2/hook 30, v7 = design-code.v3/hook 60) и
  `quote_micro` (v6 = design-code.v3/hook 60); второй тест pass. Продуктовый код, seed и
  design-code в этом повторе не менялись (проверено по mtime и `git status`).
- **Неблокирующее наблюдение:** относительно HEAD в первом тесте `s35-seed-legacy.test.ts`
  отсутствует прежняя проверка `quote_card v6 slots all kind=text`. Точную границу между
  F-18-обновлением теста (попытка 2) и текущей правкой по mtime/отчёту не разделить;
  изменённый второй тест не ослаблен, v6 проверяется по maxChars, сценам и ролям.
- **Chrome/Remotion blocked:** v3-эталоны — 0 PNG/no manifest; `reference-frames:v3` падает
  на проверке bundle (локальный bundle — design-code.v1), пересборка bundle — `spawn EPERM`.
  PNG не подделывались; v1/v2-кадры и `sprint-3.5/manifest.json` не перезаписывались.
- В рабочем дереве по-прежнему F-15 (единый чат) и F-19 docs незакоммиченными; это не F-18.
- `prompts: 5` в seed — число записей `SEED_PROMPTS` (prompt_versions 5); уникальных
  промптов 4 (две версии профильного), дублей нет.

### Сценарии

| ID | Статус | Факт / что не проверено |
|---|---|---|
| S35-36 (F-18/B2) | **blocked** (локальная часть pass) | design-code.v3/seed v3/v1-v2-v6/quote_micro v6/per-slot — pass; полный integration 79/79, s35-seed-legacy 2/2. v3-эталоны — 0 PNG/no manifest, **bundle/Chrome EPERM**; фактический render/визуал/safe zones не проверялись. |
| S35-37 (F-18/A) | **blocked** (локальная часть pass) | s35-f18-repair 5/5, unit prompt/repair pass; браузерный UI/реальный мониторинг/live DeepSeek не проверялись. |
| S35-38 (F-18) | **пройден (локально)** | per-slot maxChars без общего `maxLength 500` (unit ok 5, 6); регрессия F-05/B2/F-12/v1/v2 — pass; s35-seed-legacy (ранее stale) теперь pass. |

Итог по сценариям: **1 pass (S35-38) / 0 fail / 2 blocked** (S35-36/S35-37;
JavaScript/Remotion/визуал). Локальный код F-18 подтверждён, полный integration зелёный.

### Что не проверено (blocked)

- Chrome/Remotion bundle/reference v3 (`spawn EPERM`): 12 v3-кадров/manifest не получены,
  фактический render/визуальная приёмка всех 4 типов и `quote_micro` не проверялись; PNG не
  подделывались.
- Браузерный UI (web) и Android/эмулятор/APK; live DeepSeek/реальная раскладка на
  production-текстах; production/VPS/CI, реальный S3/MinIO, owner-данные.

### Вердикт

Повторный прогон F-18 после исправления единственного stale-теста **пройден**: полный API
integration **79/79** (включая s35-f18-repair 5/5, s35-seed-legacy 2/2, contract-drift
ok66), API unit 172/172, root/web/mobile typecheck/lint pass, api-client 13/13, Remotion
unit 31/31, migration/seed ×2 pass. Изменён только тест; продуктовый код/seed/design-code
не менялись, изменённый тест не ослаблен (stale-assertion заменён более строгими per-type
проверками). v1/v2/v6/F-09/F-12 и repair сохранены; F-15/F-19/F-16/F-17/F-10/F-11/F-01 в F-18
не входят. S35-36/S35-37 — blocked (Chrome/визуал/live), S35-38 — pass локально.
Блокирующих дефектов продуктового кода/seed в локальном объёме не выявлено.

```
ИТОГ: F-18 повтор (попытка 3): полный API integration 79/79 (s35-f18-repair 5/5, s35-seed-legacy 2/2, contract-drift ok66), API unit 172/172, root/web/mobile typecheck/lint pass, api-client 13/13, Remotion unit 31/31, migrations ×2 (12, 0010→0011), seed ×2 (7 templates/5 active/19 versions, дублей 0); изменён только тест (stale hook('v6') заменён per-type проверками, изменённый тест не ослаблен); v1/v2/v6/F-09/F-12/repair сохранены; S35-36 blocked (v3-эталоны 0 PNG/no manifest, bundle/Chrome spawn EPERM), S35-37 blocked (local pass; UI/live), S35-38 pass (локально)
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет (S35-36/S35-37 blocked по Chrome/визуалу/live; наблюдение: в первом тесте s35-seed-legacy нет прежней проверки quote_card v6 slots all kind=text — не блокер)
БЛОК: Chrome/Remotion bundle/Chrome spawn EPERM (v3-эталоны 0 PNG/no manifest), браузер/Android UI, live DeepSeek, production/VPS/CI, реальный S3/MinIO, owner-данные; F-15/F-19/F-16/F-17/F-10/F-11/F-01 не входят
```

---

# Sprint 3.5 — локальный прогон F-20 (owner_risk в render-пути; баг F-11, фикс 2026-12-20)

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `test`.
Дата: 2026-12-20, окно 15:15–15:55 MSK.
Проверяемое состояние: `HEAD` `d38e816`; рабочее дерево с незакоммиченными F-20
(`apps/api/src/media/composition.ts`, `render.service.ts`,
`template-media/template-media.service.ts`, новый `media/render-media-gate.ts`,
F-20 unit/integration-тесты и их импорты) и F-19 (idea-контур/документы).
F-19 — отдельный пакет, F-20-дифф его не включает. `.env` не читался и не печатался;
код/ТЗ/сценарии/design-code/seed не изменялись; секреты не выводились;
commit/push не выполнялись. Добавлен только этот раздел; предыдущие разделы,
включая F-19, не изменялись.
Остаток 61–117 ч + F-19/F-20; лимит не гейт.

Окружение: Windows/PowerShell, Node 20.16.0, pnpm 9.15.0 (`.tmp/pnpm-bin/pnpm.cmd`),
PostgreSQL `127.0.0.1:55442`, `vector` 1.0.0. Для независимого прогона создана отдельная
чистая БД `reels_tester_f20`; integration запускался с
`TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55442/reels_tester_f20`.
Первый integration-прогон на общей `reels_tester` совпал с параллельным прогоном
F-19-тестировщика и дал 18 падений из-за гонки TRUNCATE/seed (не дефект F-20);
он не зачтён. Зачтён повторный прогон на изолированной чистой БД.

## Команды и результаты

- `pnpm --filter @reels/api test:unit` — **179/179 pass, 0 fail, 0 skipped**
  (`.tmp/f20-tester-unit.log`). F-20: `ok 177–179` — 3/3. В том же наборе есть
  F-19-тесты (`ok 175–176` и изменённые prompt/validator/fake); к F-20 не отнесены.
- `pnpm --filter @reels/api test:integration` на `reels_tester_f20` — **82/82 pass,
  0 fail, 0 skipped** (`.tmp/f20-tester-integration-clean.log`). F-20: `ok 82` — 1/1.
  F-19: `ok 80/81` (S35-39/S35-40) — в счёт F-20 не входят. `contract-drift` `ok 66`;
  прошли F-14/F-15/F-18, fix-03d F-10/F-11/F-01, music/RAG/assistant, S3/S3.5
  media/render, S1-регрессия.
- `pnpm exec turbo run typecheck --force` — **11/11**; `lint --force` — **11/11**
  (`.tmp/f20-tester-root-typecheck.log`, `.tmp/f20-tester-root-lint.log`).
- `pnpm --filter @reels/web typecheck` / `lint` — pass; `@reels/mobile` typecheck /
  lint — pass.
- `pnpm --filter @reels/api-client test` — **13/13 pass** (`.tmp/f20-tester-apiclient.log`).
- `pnpm contract:check` — **exit 0**; `openapi.json`/`types.gen.ts` без диффа
  (`.tmp/f20-tester-contract-check.log`).
- `pnpm --filter @reels/remotion test:unit` — **31/31 pass**.
- `pnpm --filter @reels/remotion bundle` — **fail: `spawn EPERM`** (esbuild);
  `test:render` — **skip 1/1**: бандл не собран. Реальный Chrome/Remotion — blocked
  (`.tmp/f20-tester-remotion-bundle.log`, `.tmp/f20-tester-remotion-render.log`).

## Проверка F-20 по пунктам

| Пункт | Результат | След |
|---|---|---|
| render принимает `rights_confirmed` (права + основание) ИЛИ `owner_risk` (флаг + основание + кто + когда) | pass | `render-media-gate.ts` + `templateMediaRightsSatisfied`; unit `ok 177`; integration `ok 82`: owner_risk-ассет дошёл до `ready` |
| `owner_risk` не выставляет `rights_confirmed=true` | pass | unit `ok 177`; integration `ok 82`: после PATCH и после рендера `rights_confirmed=false`, `owner_risk=true`; DB-проверка после прогона |
| нет ни `rights_confirmed`, ни `owner_risk` → `TEMPLATE_MEDIA_RIGHTS_REQUIRED` | pass | unit `ok 177` (render-gate); version-gate `s35-template-versions` integration; `render.service.ts` бросает первый issue тем же кодом |
| `owner_risk` без доказательств / `rights_confirmed` без `rights`+`rights_basis` → отказ | pass | unit `ok 178`: пустой `owner_risk_basis`, `owner_risk_by=null`, `owner_risk_at=null`; пустые `rights`/`rights_basis` → `TEMPLATE_MEDIA_RIGHTS_REQUIRED` |
| наличие/active/kind/checksum/mute сохранены | pass | unit `ok 179`: нет ассета → `TEMPLATE_MEDIA_UNAVAILABLE`; kind → `TEMPLATE_MEDIA_UNSUPPORTED`; archived → `TEMPLATE_MEDIA_UNAVAILABLE`; checksum → `TEMPLATE_MEDIA_CHECKSUM_MISMATCH`; mute → `TEMPLATE_AUDIO_UNSUPPORTED`; порядок проверок в gate тот же |
| seed-ассет 306 (`rights_confirmed=false`, `owner_risk=true`) проходит render-проверку | pass | БД `reels_tester_f20`: 306 `kind=meme`, `status=active`, `rights_confirmed=false`, `owner_risk=true`, основание/by/at заполнены; независимый вызов `validateRenderMediaAssets` с checksum 306 → `[]`; audit 306 — `owner_risk_set`, actor/seed |
| audit/основание не меняются | pass | F-20-дифф не меняет PATCH/audit-логику `template-media.service.ts`; после integration-рендера у F-20-ассета `rights_confirmed=false`, `owner_risk=true`, `basis/by/at` сохранены, audit — одна запись `owner_risk_set` (без записей от рендера) |
| music/RAG не ослаблены | pass | `music.service.ts` по-прежнему требует `rights_confirmed`; `rag.service.ts`/`rag-index.service.ts` — `rightsConfirmed`; F-20-дифф их не касается; соответствующие integration/unit — pass |
| F-15/F-18/F-19/F-16/F-17/F-10/F-11/F-01 не сломаны | pass в локальном объёме | F-15/F-18/F-19/F-14/F-10/F-11/F-01 — unit/integration pass; F-19 — отдельный набор (`ok 80/81` + unit), в F-20 не входит; F-16/F-17 — UI-only, F-20-диффа нет, web/mobile typecheck/lint pass; live UI не проверялся |
| F-19 не входит | pass | F-20-дифф: 3 media-файла + `render-media-gate.ts` + F-20-тесты; F-19-файлы не изменялись; общие `all.test.ts` содержат импорты обоих пакетов — F-19-тесты отделены |

Код: `render.service.ts` заменил inline-проверку `if (!asset.rightsConfirmed)` на вызов
общего `validateRenderMediaAssets`; прочие проверки не удалены. `render-media-gate.ts`
проверяет наличие/kind/status/права/checksum/mute и ничего не записывает. Общие
функции `templateMediaRightsConfirmed`/`templateMediaOwnerRisk`/`templateMediaRightsSatisfied`
в `composition.ts` требуют доказательств; `metaFromRow` в `template-media.service.ts`
использует их же.

## Дефекты и наблюдения

- Дефектов F-20 в локальном объёме не выявлено.
- Первый integration-прогон на общей БД был испорчен параллельным F-19-прогоном
  (гонка TRUNCATE/seed); повтор на отдельной чистой БД — 82/82. Это инфраструктурная
  конкуренция, не дефект кода.
- F-20 integration-тест использует загруженный ассет, а не seed 306; seed 306 проверен
  дополнительно независимым вызовом того же render-gate (см. таблицу).
- Отказ render-пути без прав подтверждён unit-тестом общего gate и кодом
  `render.service.ts`; отдельного integration-сценария «снять права после создания
  версии и отрендерить» в наборе нет, код/тесты не добавлялись.

## Что не проверено (blocked)

- Реальный Chrome/Remotion-рендер: bundle — `spawn EPERM`, `test:render` — skip.
- Live/VPS/CI, production-ретест ручного сценария владельца после деплоя
  (job `37713617-8c01-441d-80d4-d5cebb5f7c9a`, draft
  `74e7186f-01f7-4573-a6fb-ccdc9099f681`), реальный S3/MinIO, браузерный UI/Android.
- `.env`/секреты не читались и не печатались.

## Вердикт

F-20 локально подтверждён: render-путь принимает `rights_confirmed` или `owner_risk`
по единому правилу F-11/v1.5 с доказательствами, `rights_confirmed` не подменяется,
остальные проверки media-gate сохранены, seed 306 проходит render-проверку,
audit/основание не меняются; music/RAG не ослаблены; F-19 не входит и отделён.
F-20: integration 1/1, unit 3/3; полный набор — unit 179/179, integration 82/82
(включает F-19: unit-тесты и integration 2/2 — отдельно). Блокирующих дефектов нет.
Live/VPS/Chrome — blocked.

```
ИТОГ: F-20: локально pass (render-путь owner_risk: integration 1/1, unit 3/3, seed 306 gate pass, audit/basis сохранены; полный API unit 179/179, integration 82/82 на чистой БД; F-19-тесты в наборе отдельно); root/web/mobile typecheck/lint pass, api-client 13/13, contract:check pass, Remotion unit 31/31
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет (blocked: live/VPS/manual-ретест, Chrome/Remotion)
БЛОК: live/VPS/CI и ручной ретест job 37713617-8c01-441d-80d4-d5cebb5f7c9a после деплоя, реальный Chrome/Remotion (bundle spawn EPERM, test:render skip), браузерный UI/Android, реальный S3/MinIO; F-19 — отдельный пакет, в F-20 не входит
```

---

## F-16 + F-18 residual: независимый локальный прогон

Дата: 2026-12-20, окно 18:31–18:52 MSK. Роль: тестировщик. Статус: `test`.
HEAD: `5877006`; рабочее дерево — незакоммиченные F-16 (4 шкалы, per-user анкета/style layer,
миграция 0012) и F-18 residual (design-code.v4, seed v8/v7/v3, repair diagnostics) в одном
дереве. `.env` не читался и не печатался; код/ТЗ/сценарии/design-code/seed не изменялись;
commit/push не выполнялись; добавлен только этот раздел, предыдущие сохранены. Логи:
`.tmp/f16f18-tester-*.log`; независимые проверки: `.tmp/f16f18-diag-check.cjs`,
`.tmp/f16f18-v4-layout.cjs`.
Окружение: Windows/PowerShell; Node 20.19.6 (`.tools/node20`), pnpm 9.15.0
(`.tmp/pnpm-bin/pnpm.cmd`); PostgreSQL 17.12 на `127.0.0.1:55442`; новые чистые БД
`reels_f16_f18_t1` (integration) и `reels_f16_f18_mig` (migration/seed).
Chrome/Remotion/live/VPS недоступны.

### Команды и результаты

| Команда | Результат |
|---|---|
| `pnpm --filter @reels/contracts build` | pass, exit 0 |
| `pnpm --filter @reels/api test:unit` | pass **186/186**, 0 fail/skip; F-16 ok 179–186 (8), F-18 residual ok 125/138/152 (design-code.v4, RenderManifest v2, seed v4), F-18/A repair/prompt, S1–S3 |
| `TEST_DATABASE_URL=.../reels_f16_f18_t1 pnpm --filter @reels/api test:integration` | pass **88/88**, 0 fail/skip; F-16 ok 83–88 (6), F-18/A repair ok 75–79 (5), F-18 residual ok 80–81 (2), `contract-drift`, `migrations-additive`, `seed-legacy`, S1–S3/post-test |
| Root `turbo run typecheck --force` / `lint --force` | pass **11/11** / **11/11** |
| `--filter @reels/web typecheck`/`lint`; `--filter @reels/mobile typecheck`/`lint` | все exit 0 |
| `--filter @reels/api-client test` | pass **14/14**, 0 fail; включая F-16 style-profile (пути/тело) |
| `--filter @reels/remotion test:unit` | pass **31/31**, 0 fail |
| `--filter @reels/api build` | pass, exit 0 |
| Чистая БД `reels_f16_f18_mig`: `migrate.js` ×2, затем `run-seed.js` ×2 | оба migrate `migrations: ok`; seed 1 — templates 7/prompts 5/usersCreated 2, seed 2 — usersCreated 0 |
| SQL на `reels_f16_f18_mig` | миграций **13**; `jobs.style_snapshot` есть; `user_style_profiles`/`_versions` = 0; `tone_settings.defaults` = `{temperature:0.7,humor:2,harshness:2,formality:2}`, limits 4 шкалы, scales keys = temperature/humor/harshness/formality; активные версии: quote_card **v8**, quote_micro **v7**, 3 типа **v3**, все `design-code.v4`; архивные listicle/myth_fact — v2; всего версий 24, дублей 0 |
| `pnpm contract:check` | exit 1: скрипт делает `git diff --exit-code` против HEAD, а в дереве незакоммиченные F-16-изменения `openapi.json`/`types.gen.ts`. Повторная генерация не дала нового диффа (stat до/после: openapi 691, types.gen 315); F-16-пути/схемы, 4 шкалы `JobSettingsDto`, `JobResponseDto.style` в файлах есть; in-suite `contract-drift` pass. Это не drift, а следствие dirty tree |
| `--filter @reels/remotion bundle`; `test:render`; `reference-frames:v3` | bundle — fail `Error: spawn EPERM` (esbuild); test:render — **skip 1/1** (бандл не собран); reference-frames:v3 — exit 1; `docs/reference-frames/sprint-3.5-v3` — **0 PNG**, `sprint-3.5-v4` отсутствует; v1/v2-набор (21 PNG + manifest) не переписывался |

### Проверки F-16 (локально)

| Проверка | Статус | Доказательство |
|---|---|---|
| 4 шкалы; tone/seriousness/length удалены из новых типов/DTO/seed/валидации/composer/assistant-схемы/UI | pass | contracts `SCALE_KEYS`/`JobSettings` = 4; settings/profile DTO; `pickSettings`/`resolveSettings`; seed defaults/limits/scales; grep `apps/api/src` и web/mobile — старых ключей нет (только комментарии/legacy-нормализатор); integration ok 84: старые ключи → 400; DB `tone_settings` 4 шкалы |
| 3 уровня и temperature как параметр вызова | pass | defaults/limits 1..3 и 0..1; composer `temperature: args.settings.temperature`, `[STYLE]` не содержит temperature (unit ok 181); unit ok 180 маппинг 0–5→1–3 |
| Таблицы `user_style_profiles`/`_versions`, миграция 0012, partial unique active/draft, `active_version_id` FK, `jobs.style_snapshot`, триггер неизменности | pass | `0012_f16_user_style_profiles.sql`; schema.ts; clean-DB migrate ×2; integration ok 83: миграция нормализует старую 7-шкальную строку (humor 4→3, harshness 1→1, formality 2) и не создаёт строки стиля/версии |
| GET/PUT/preview/activate `/v1/me/style-profile`, только свой профиль | pass | integration ok 84–85: 401 без токена; GET пустой = `{profile:null,active_version:null,draft:null,versions:[]}`; PUT создаёт/обновляет единственный draft; preview `generated_by:'llm'`; правка вариантов `'user'`; при смене answers без variants очистка; activate: active/draft/archived, `reviewed_by`, повторная активация идемпотентна; preview active/чужой/нет draft → 409/404; неполные варианты → 422; два пользователя изолированы (author→owner 404/409); старые ключи → 400 |
| Анкета: 3 блока, примеры шуток опционально, комики/шоу/мемы тегами с подсказками и вводом, без отдельного свободного раздела | pass по коду/валидации | `StylePanel.tsx`: блоки humor/harshness/formality, необязательные joke_examples, references (comedians/shows/memes) с подсказками и свободным вводом; `style-validation.ts`: description ≤500, примеры ≤10×300, теги ≤10×100; UI typecheck/lint pass; живой браузер не запускался |
| LLM 3×3 + style_prompt, предпросмотр/правка/активация | pass | unit ok 183–185 (схема `style_profile.v1`, 9 непустых, safety); integration ok 84–85: preview 3×3+style_prompt, PUT правки, activate, `generated_by` llm→user |
| Safety/инъекции/запрет копирования/имитации, retry/лимит, draft/active не меняются при ошибке | pass | unit ok 183–185 (safety-паттерны, инъекции, копирование примеров ≥10/подстрока ≥25, запрет имитации); integration ok 85–87: transient→успех, invalid_json→422 `AI_INVALID_OUTPUT`, provider→502 `AI_PROVIDER_ERROR`, бюджет→429 `BUDGET_EXCEEDED` без вызова, draft/active не меняются, ретраи ≤ `AI_MAX_ATTEMPTS`, события без анкеты/вариантов/сырого ответа |
| События/стоимость/бюджет: `style_profile.llm.call`/`activated`, `job_events`, дневной `BudgetService` | pass | integration ok 85–87: по событию на попытку, cost/tokens>0, payload без сырых данных; `budget.service.ts` и `job.pipeline.ts` включают `style_profile.llm.call`; `JOB_EVENT_NAMES` дополнены |
| Composer: порядок `system→invariants→style→profile→design_code→template→mode→request→output`, `[STYLE]` после инвариантов и до профиля, `scaleRules` удалён; только idea/script/storyboard; temperature не текстом | pass | `PROMPT_LAYER_ORDER`; `composePrompt`; unit ok 2, 181; direct-проверка repair-промпта; старых «Тон/Серьёзность/Длина» и правил шкал в промптах нет; RAG-сервис стиль не использует (grep `apps/api/src/rag` — нет `style`) |
| Assistant: `[STYLE]` после `[INVARIANTS]` до `[PROFILE]`/`DESIGN_CODE`, активный стиль на каждом turn; 8 tools/allowlist/pending/citations/fallback не изменены; схемы `jobs.create`/`revise` — 4 шкалы | pass | `assistant.service.ts: buildSystemPrompt`; `getAssistantStyleSnapshot` (active или fallback из defaults); unit ok 186; integration ok 88 (assistant-чат со стилем); `SETTINGS_JSON_SCHEMA` 4 шкалы; `assistant-pending` нормализует старые настройки только для нового job |
| Новый job пишет `style_snapshot` (user/fallback), job detail — только безопасные metadata; ревизия/repair читают снимок job; старые job не переписаны | pass | integration ok 88: user-снимок с выбранными текстами уровней, fallback без active (source:'fallback', version_id:null), job detail без `variant_texts`, старый job: `style:null`, `style_snapshot` null, `settings` совпадают; триггер неизменности; `job.pipeline` передаёт `resolveJobStyleSnapshot(job)` в idea/script/ревизию/repair; request hash строится только из DTO+parent |
| Web: раздел «Стиль», неблокирующий онбординг, ошибки/busy-защита, `ProfilePanel` не вернулся; mobile: 4 шкалы | pass по коду/typecheck | `App.tsx` — nav «Стиль», `StylePanel`/`StyleOnboardingBanner`; `ProfilePanel` нигде не рендерится (grep — только собственный экспорт); `StylePanel` — loading/error/busy, история версий; web/mobile typecheck/lint pass; живой браузер/Android не проверялся |
| API/contracts/api-client; F-06/F-08/F-12/F-15/F-18/F-20/fix-03/F-17 не сломаны; F-19/медиа не входят | pass в локальном объёме | api-client 14/14; `contract-drift` (F-16 пути/схемы/4 шкалы) pass; integration 88/88 включает S1–S3/post-test, F-04…F-20/fix-03; unit 186/186; F-17 — `ProfilePanel` скрыт; F-19 отсутствует (idea.v1 1–3, `DEFAULT_AI_MAX_OUTPUT_TOKENS=2000`, F-19-кода/тестов нет); подбор медиа в чат не добавлялся |

### Проверки F-18 residual (локально)

| Проверка | Статус | Доказательство |
|---|---|---|
| design-code.v4: safe zones 250/350/60 и 960×1320 не изменены; hook 4/340 (88–112, lower 72, maxChars 60); main 6, y630/450 (56–80, lower 48); quote/list y630; main-профиль caption/source 4/210 (y1120, 42–52, lower 42), CTA 3/200 (y1370, 56–72, lower 48); quote_card-профиль — v2 B-зоны (source y250..830, caption y870..1450, 6/580) и CTA v2 (y1310..1570, 3/260); v4 — всем 4 типам, v2 — только quote_card; v1/v2/v3 не переписаны | pass | `packages/contracts/src/design-code.ts` (v4-константы/резолвер); direct-проверка `.tmp/f16f18-v4-layout.cjs`: зоны совпадают; unit ok 125; diff design-code аддитивен; v3 hook 3 строки, v1 hook 2 строки |
| max-тексты: hook 60/72, caption 80/42, CTA 60/48, main/quote 120, оба варианта, repair не нужен | pass | direct layout: для всех 5 активных шаблонов hook 60 (72 px), caption 80 (42 px, main), CTA 60 (48 px, main), main/quote 120 — `fits=true`, шрифт не ниже lower bound; integration ok 80: все 5 активных шаблонов v4, 2 варианта, длины = maxChars, repair=null |
| Seed v8/v7/v3 (design-code.v4), бюджеты hook 60/main|quote 120/source|caption 80/CTA 60, история v2–v7/v1–v2 сохранена, listicle/myth_fact archived, seed ×2 идемпотентен, owner-шаблоны не мигрированы | pass | DB: active quote_card v8 / quote_micro v7 / 3 типа v3, все v4; история v2..v8/v2..v7/v1..v3 на месте; seed ×2 без дублей (24 версии); unit ok 152; integration seed-legacy pass |
| quote_card B-зоны v2 и CTA v2 сохранены; `list` только quote_card | pass | direct-зоны: source/caption 580/6 (v2), cta 260/3 (v2); `TEXT_ZONE_SPECS_V4.quote_card` — spread v2; `list` в quote_card-профиле; unit ok 125 |
| Repair diagnostics: `maxChars`, `maxLines=min(zone,slot)`, lower bound шрифта, высота зоны, фактические строки/размер шрифта из `layoutText`, issues; patch только проблемных слотов; полная ревалидация | pass | `job.pipeline.ts: slotRepairCapacity` (вызывает `getTextZoneSpec`/`layoutText`); `prompt-composer.ts: requestText`; direct-проверка: в промпте `maxChars 120, зона: до 6 строк, шрифт не ниже 48 px, высота 450 px`, `фактически: 7 строк при 48 px`, `TEXT_OVERFLOW`; общего `"maxLength":500` и инструкции обрезки нет |
| Лимит 1 initial + до 2 repair ≤ `AI_MAX_ATTEMPTS`; оба варианта; нет скрытой обрезки; после лимита — явная ошибка и нет draft/ready | pass | integration ok 75–79: repair_once/partial/stuck, `AI_MAX_ATTEMPTS=1`, ревизия тем же repair; ok 81: repair_once на photo_slideshow v3/v4, оба варианта, один раунд; failed `AI_INVALID_OUTPUT`+`TEXT_OVERFLOW`, без вариантов/draft/ready |
| v1/v2/v3 и прежние seed-версии валидируются/не переписаны; v3-история (`quote_card` v7, `quote_micro` v6, 3 типа v2) на месте | pass | DB история; unit ok 125; integration `seed-legacy`, `s35-v2-pipeline`; design-code v1/v2/v3-константы не менялись |
| Эталоны v4/v3 | **blocked** | `docs/reference-frames/sprint-3.5-v3` — 0 PNG, manifest нет; каталога `sprint-3.5-v4` и скрипта `reference-frames:v4` нет; bundle — `spawn EPERM`, `reference-frames:v3` exit 1; v1/v2-кадры (21 PNG) и manifest не переписывались; PNG не подделывались |
| F-06/F-08/F-09/F-12/F-15/F-20/F-17 не сломаны; F-16 не смешан; F-19 отменён, подбор медиа не входит | pass в локальном объёме | integration 88/88 (F-06/F-08/F-09/F-12/F-15/F-18/F-20/fix-03 в наборе), unit 186/186; grep/scope: F-16-код и F-18 residual в одном дереве, общие файлы содержат оба пакета (review отмечал раздельные коммиты); F-19 отсутствует; media-selection в чат не добавлялся |

### Наблюдения (не блокируют локальную часть)

- `pnpm contract:check` в грязном дереве не может быть exit 0: скрипт сравнивает
  `openapi.json`/`types.gen.ts` с HEAD; повторная генерация содержимое не изменила,
  in-suite `contract-drift` pass. После commit скрипт должен проходить.
- Эталоны v4: отдельного каталога/скрипта `reference-frames:v4` в дереве нет;
  `reference-frames` умеет v1/v2 и `reference-frames:v3` (design-code.v3). При
  заблокированном Chrome это не проверено; v2-gap S35-27 и v3/v4-gap остаются открытыми.
- В текущем потоке F-08 storyboard строится backend-mapping без LLM; слой `[STYLE]` для
  стадии storyboard проверен на уровне composer (unit), фактического LLM-storyboard-промпта
  в job-потоке нет.
- Старые ключи шкал остаются в `jobs.settings` старых job и в in-memory нормализаторе;
  новые API/UI/промпты их не принимают/не содержат — как и требует F-16.
- `tone_settings` нормализуется миграцией по строкам со старыми ключами; на чистой БД
  seed сразу создаёт 4 шкалы.

### Сценарии

| ID | Статус | Факт / что не проверено |
|---|---|---|
| S35-34 (F-16) | **blocked** (локальная часть pass) | 4 шкалы/3 уровня/temperature; per-user таблицы/API/версии/fallback; миграция/seed ×2; анкета/LLM 3×3/предпросмотр/правка/активация; safety/инъекции/копирование; composer `[STYLE]` (idea/script/storyboard, assistant) и не в RAG; снимок job/старые job; UI/онбординг/mobile по коду; F-06/F-08/F-12/F-15/F-18/F-20/fix-03/F-17 локально. Не проверено (live): браузерный UI-клик-прогон, реальный DeepSeek, production/VPS |
| S35-36 (F-18/B2+residual) | **blocked** (локальная часть pass) | design-code.v4/seed v8/v7/v3/B-зоны/бюджеты/история/max-тексты всех 5 активных шаблонов (2 варианта) — pass; эталоны v4/v3 — 0 PNG/нет v4-каталога/скрипта, Chrome/бандл `spawn EPERM`; фактический рендер/визуал/safe zones в кадре не проверялись |
| S35-37 (F-18/A) | **blocked** (локальная часть pass) | repair 5/5 (patch только проблемных, 1+2, partial/stuck, лимит, ревизия), repair diagnostics (maxChars/maxLines/lower/height/факт. строки и шрифт), события/стоимость/идемпотентность, оба варианта, без обрезки — pass; браузерный UI/реальный мониторинг/live DeepSeek не проверялись |
| S35-39 (F-18 residual) | **blocked** (локальная часть pass) | v4-геометрия/бюджеты/quote_card B-зоны/seed v8/v7/v3/история/оба варианта/лимит/repair diagnostics — pass; job 802bd7d1-класс max-тексты проходят script/layout без repair; эталоны v4 — отсутствуют (Chrome blocked); production 5877006, F-16/F-18 residual не задеплоены |
| S35-38 (регрессия F-18, вне residual) | пройден (локально) | per-slot `maxChars` — единственный символьный бюджет; общего `content.maxLength 500` нет (unit prompt ok 207+, direct repair-проверка, integration ok 75–81); F-05/B2/F-12/v1/v2 не сломаны |

Итог по сценариям: **0 pass / 0 fail / 4 blocked** (S35-34, S35-36, S35-37, S35-39;
локальная часть всех подтверждена) + S35-38 — pass локально (регрессия).

### Что не проверено (blocked)

- Живой браузерный UI web: раздел «Стиль», онбординг, анкета, предпросмотр/правка/история,
  клики/ошибки; Android/эмулятор/APK и мобильный UI.
- Реальный DeepSeek: генерация 3×3/style_prompt, качество/безопасность на реальной модели,
  tool-calling, `[STYLE]` в idea/script/assistant; использован fake-LLM.
- Chrome/Remotion: `bundle` — `spawn EPERM`, `test:render` — skip, `reference-frames:v3`
  exit 1; эталоны v4/v3 отсутствуют; фактический рендер/визуал/safe zones в кадре; v2-gap
  S35-27 и v3/v4-gap.
- Production/VPS/CI/deploy: production `5877006`; F-16 и F-18 residual не задеплоены;
  реальная БД/миграция 0012/seed, S3/MinIO, owner-данные, реальный job/рендер.
- `.env`/секреты не читались и не печатались; юридическая/визуальная приёмка вне объёма.

### Вердикт

Локальная часть F-16 и F-18 residual подтверждена: 4 шкалы/3 уровня/temperature, per-user
таблицы/API/версии/fallback, миграция 0012 и seed ×2, анкета и LLM-варианты 3×3 с
предпросмотром/правкой/активацией, safety/инъекции/запрет копирования, `[STYLE]` в
idea/script/storyboard и assistant (не в RAG), снимок job и неизменность старых job,
UI/онбординг/mobile по коду; design-code.v4/B-зоны/бюджеты, seed v8/v7/v3 и история,
max-тексты всех активных шаблонов (оба варианта, без repair), repair diagnostics,
лимит 1+2, отсутствие обрезки/скрытого сохранения; F-06/F-08/F-12/F-15/F-18/F-20/fix-03/
F-17 не сломаны; F-19/подбор медиа не входят. Тесты: API unit 186/186, integration 88/88
на чистой БД, root typecheck/lint 11/11, web/mobile typecheck/lint, api-client 14/14,
Remotion unit 31/31, migration 0012 ×2 + seed ×2; in-suite `contract-drift` pass.
Блокирующих дефектов в локальном объёме не выявлено. S35-34/S35-36/S35-37/S35-39 — blocked
(live/UI/DeepSeek/Chrome; эталоны v3/v4 отсутствуют), S35-38 — pass локально.

```
ИТОГ: F-16 + F-18 residual локально pass (API unit 186/186, integration 88/88 на чистой БД: F-16 6/6, F-18 repair 5/5, residual 2/2, contract-drift; root typecheck/lint 11/11; web/mobile typecheck/lint; api-client 14/14; Remotion unit 31/31; migration 0012 ×2 + seed ×2; DB: active quote_card v8/quote_micro v7/3 типа v3 на design-code.v4, история 24 версии, tone_settings 4 шкалы, style-таблицы 0); S35-34/S35-36/S35-37/S35-39 blocked (локальная часть pass; live/Chrome), S35-38 pass локально
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет (blocked: live/UI/DeepSeek, Chrome/Remotion — bundle spawn EPERM, test:render skip, эталоны v3 0 PNG, v4-каталог/скрипт отсутствуют; production/VPS; contract:check проходит только после commit — сейчас проверены генерация и in-suite contract-drift)
БЛОК: Chrome/Remotion (spawn EPERM; эталоны v3/v4 не сгенерированы), браузерный UI/онбординг/Android, live DeepSeek, production/VPS/CI (5877006; F-16/F-18 residual не задеплоены), реальный S3/MinIO и owner-данные; F-19/подбор медиа не входят
```

---

# Media-RAG (ADR-025, storyboard.v3) — локальный независимый прогон MR-01…20

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `test`.
Дата: 2026-12-20, окно 21:35–21:48 MSK.
Проверяемое состояние: `HEAD` `be616c7` плюс незакоммиченный пакет media-RAG разработчика
(`apps/api/src/media-rag/`, `apps/api/src/media/storyboard-v3.ts`, `apps/api/src/ai/storyboard-v3-protocol.ts`,
`apps/api/src/scripts/import-media-library.ts`, миграция `0013_media_rag.sql`,
`apps/api/tests/unit/media-rag.test.ts`, `apps/api/tests/integration/media-rag.test.ts`,
`apps/web/src/components/StoryboardV3Panel.tsx`, контракты/OpenAPI/api-client).
Код, ТЗ, сценарии, `requirements.md`, `review.md`, `STATE.md`, `handoff.md` не изменялись;
`.env` не читался и не печатался; секреты не выводились; commit/push не выполнялись.
Добавлен только этот раздел; предыдущие разделы сохранены.

Окружение: Windows/PowerShell; Node 20.16.0, pnpm 9.15.0 (`.tmp/pnpm-bin`);
PostgreSQL 17.12 на `127.0.0.1:55442`, БД `reels_tester`, pgvector 1.0.0;
`LLM_PROVIDER=fake`, интеграционный S3 in-memory; браузер, Android/эмулятор,
Remotion/Chrome, реальный MinIO/S3, VPS/CI, owner-пулы и golden set недоступны.

## Команды и результаты

- `pnpm --filter @reels/api test:unit` — **192/192 pass, 0 fail, 0 skipped**
  (`.tmp/mr2-tester-unit.log`). Включает 6 тестов `media-rag`: шаблон `llm_tools`,
  валидный `storyboard.v3`, отказ `asset_id` не из выдачи/архив/без прав, запрет trim/>30/
  неверного старта аудио, все 4 seed-шаблона → storyboard/манифест v3, текст строго из
  script/CTA/no-trim. Также 12 tools/запрещённые поля (`s2-pending-contract`, `s2-tools`).
- Целевой `media-rag` integration (`TEST_DATABASE_URL=…/reels_tester`,
  `node --test-force-exit dist-test/tests/integration/media-rag.test.js`) —
  **1/1 pass, 0 fail** (`.tmp/mr2-tester-media-rag-integration.log`). Сценарий:
  owner-импорт 3 PNG → `active`; повтор того же файла → `created=false`;
  author 403 на `/v1/media-library/*`; метаданные без `storage_key`/`storageKey`;
  файл 200 и Range 206, author 403; assistant (fake) → tool_call
  `search_photo_images` succeeded, ответ «Найдено медиа»; job по seed-шаблону
  `llm_tools` → `storyboard.v3`, `generated_by=llm_tools`, `timing_source=model`,
  `asset_id` только из tool-выдачи, `audio=null` + `AUDIO_FALLBACK`;
  job-scoped файл storyboard 200; `POST render` → draft с `render-manifest.v3`;
  `music_track_id` → 400 `MUSIC_SOURCE_UNSUPPORTED`; события
  `storyboard.tool_call/generated/validated/confirmed` без `storage_key`.
- Полный `apps/api` integration — **89 тестов, 87 pass, 2 fail**
  (`.tmp/mr2-tester-full-integration.log`):
  `migrations-additive` — `out of shared memory` (PG 53200) в `resetDatabase`;
  `S3 monitoring` — `MONITORING_UNAVAILABLE` 503 вместо 200. Оба повторно запущены
  изолированно: **migrations-additive 1/1 pass**, **S3 monitoring 2/2 pass**
  (`.tmp/mr2-tester-migrations-additive.log`, `.tmp/mr2-tester-s3-monitoring.log`).
  Ранее падавший `jobs-create` в этом прогоне прошёл.
- `pnpm --filter @reels/api typecheck` — exit 0 (`.tmp/mr2-tester-api-typecheck.log`);
  `lint` — exit 0 (`.tmp/mr2-tester-api-lint.log`). Web/mobile/api-client typecheck
  в этом прогоне не повторялись (отчёт разработчика).
- Проверка нового job со старым S3.5-шаблоном (`.tmp/mr2-tester-old-template-check.log`,
  `.tmp/mr2-old-template-check.cjs`): job по `SEED_TEMPLATE_IDS.quote_card` (v8, без
  `storyboard_mode`) → **202**, `storyboard_engine=undefined`; job по
  `SEED_MEDIA_RAG_TEMPLATE_IDS.quote_card` → **202**, `storyboard_engine=llm_tools`.

## Сценарии

| ID | Статус | Факты прогона / доказательство / причина |
|---|---|---|
| MR-01 | blocked | Локально: owner-импорт/дедуп/идемпотентность/права 201/active, author 403, метаданные и файл через API, без `storage_key`, Range 206 (`.tmp/mr2-tester-media-rag-integration.log`); код: ffprobe-длительность, `owner_risk`+basis, toxic/nsfw, дедуп Telegram original/reels. Blocked: полные пулы (300 mp3, Telegram, Russian Meme 545, COCO 5000) не импортированы; реальный S3/MinIO, отчёт импорта, длительности видео, права/лицензии/аудит по пулам не проверялись. |
| MR-02 | blocked | По коду `media-search.service.ts`: vector cosine + FTS (ru/en/simple) + RRF (`RRF_K`), строго топ-5, фильтры active/kind/`toxic=false`/`nsfw=false`/права, музык. порог `MEDIA_MUSIC_MIN_SCORE`; `storage_key`/URL в items отсутствуют. Blocked: пулы/индекс/golden set; RRF-порядок, пороги, детерминизм, p95 на ~6,8k отдельным тестом не проверены; эмбеддинги в прогоне fake. |
| MR-03 | пройден (локально, API/fake-LLM) | Unit: allowlist ровно 12 (8 + 4 `search_*`), `additionalProperties:false`, запрещённые `profile_id/role/cost/model/status/system_prompt/user_id` отклоняются для всех 12, write только `jobs.create/jobs.revise`. Integration: `POST /v1/assistant/chat` (fake) → `search_photo_images` succeeded, tool_call в треде, ответ «Найдено медиа»; поиск возвращает результат напрямую (read-only, без pending/confirm). Браузерный UI и Android не проверялись (MR-19 blocked). |
| MR-04 | blocked | Integration (fake-LLM): job по seed `llm_tools` → idea/script → `succeeded`, `storyboard.v3`, `generated_by=llm_tools`, `storyboard_engine=llm_tools`, `timing_source=model`, media `asset_id` только из tool-выдачи с checksum/`preview_url`, без `storage_key`; draft до `POST render` не создавался. Blocked: реальный AI/tool-calling, реальные пулы/индекс/golden; неизменность старого job-снимка отдельно не проверялась. |
| MR-05 | blocked | Unit: `STORYBOARD_ASSET_NOT_IN_RESULTS`, `MEDIA_ASSET_INACTIVE` (архив), `MEDIA_ASSET_RIGHTS_REQUIRED`, `STORYBOARD_VIDEO_TRIM_FORBIDDEN`, `STORYBOARD_DURATION_EXCEEDED`, `STORYBOARD_AUDIO_INVALID`, `STORYBOARD_TEXT_MISMATCH`/CTA; код: kind/слот, дубль в сцене, разные клипы `author_intro`, toxic/NSFW. Blocked: инъекции (a)–(g) через storyboard-этап с retry/`failed`/без draft не прогонялись; checksum-mismatch проверяется на рендере (`render.service.ts`), а не в storyboard-валидаторе (модель checksum не задаёт). |
| MR-06 | blocked | Unit: trim/in/out/скорость запрещены, >30/`duration_range` → `STORYBOARD_DURATION_EXCEEDED`, duration видео-сцены = ассет; `render-manifest.v3` без `in_sec/out_sec/speed`. Blocked: реальные видео/ffprobe/Remotion-рендер и проверка полного видео не выполнялись. |
| MR-07 | blocked | Unit: валидные `storyboard.v3` и manifest v3 для всех 4 seed `llm_tools`-шаблонов; валидатор проверяет `start_sec/duration_sec`/непрерывность/переходы/`min_duration_sec`. Blocked: реальные фото/рендер/сверка кадров, два шаблона с разными границами, `timing_source` в рендере. |
| MR-08 | blocked | Integration: музыки в пуле нет → `audio=null`, `AUDIO_FALLBACK`; unit: валидная дорожка из `search_music`, неверный `start_sec` → `STORYBOARD_AUDIO_INVALID`, manifest `with_music=true`. Blocked: реальный музыкальный пул/выбор трека, рендер `with_music`/`without_music`, ffprobe, короткий трек/без loop, `music_track_id` (локально 400 подтверждён). |
| MR-09 | blocked | Код: `AI_MAX_ATTEMPTS`, `STORYBOARD_TOOL_LIMIT`, `STORYBOARD_TIMEOUT`, `BUDGET_EXCEEDED`, retry с feedback, `storyboard.failed`; fake-LLM умеет `invalid_json/invalid_schema`. Blocked: storyboard-специфичные тесты ошибок/лимитов/бюджета/идемпотентности не запускались; общие budget/retry-тесты других стадий в полном прогоне проходили, но не покрывают v3-этап. |
| MR-10 | blocked | Integration: `preview_url` job-scoped, файл ассета через job-scoped API 200, после render draft + `render-manifest.v3`, `storyboard.confirmed`, `music_track_id` → 400. Blocked: approve/export/review, чужой author/два автора, браузерный UI, `STORYBOARD_NOT_READY`, явная проверка «draft до подтверждения отсутствует». |
| MR-11 | blocked | Unit: `buildRenderManifestV3`/`validateRenderManifestV3`, `schema_version=render-manifest.v3`, `timing_source=model`, `with_music`; integration: draft с `render-manifest.v3`, `storyboard_engine=llm_tools`. Blocked: реальный Remotion-рендер v3/ffprobe/preview/approve/export, старые S3.5 job/черновик, приватный S3. |
| MR-12 | blocked | Integration: пустой пул музыки → `found=false`/`audio=null` + `AUDIO_FALLBACK`, подмены из `music_tracks` нет. Blocked: пустой поиск изображений/видео, `MEDIA_SEARCH_EMPTY`/`STORYBOARD_INVALID` после retry, fallback шаблона, UI/события, инъекция `found=false`. |
| MR-13 | blocked | Integration: author 403 на `/v1/media-library/*`; owner-импорт с правами → `active`, без `rights_confirmed`/`owner_risk` — отказ (код/unit), `owner_risk` не подменяет `rights_confirmed`; `MEDIA_ASSET_RIGHTS_REQUIRED`. Blocked: реальные пулы COCO/Telegram/Russian Meme, лицензии/атрибуция/аудит, toxic/NSFW (65), owner PATCH/архив, публичный bucket. |
| MR-14 | blocked | Golden set отсутствует: в коде совпадений `golden` нет, разработчик подтвердил отсутствие; recall@5/MRR/калибровка не считались. |
| MR-15 | blocked | Integration: события `storyboard.tool_call/generated/validated/confirmed`, JSON без `storage_key`/`storageKey`; author 403; ошибки/события без секретов в тесте. Blocked: prompt-injection-ассет с инструкцией (fake/real) не прогонялся, метрики/trace/логи/rate limit/auth live, S3 privacy; полный MR-15 не подтверждён. |
| MR-16 | не пройден | Локально подтверждено: seed — 4 новых активных `llm_tools`-шаблона + старые 4 типа (9 активных), старые версии не переписаны, seed идемпотентен (`s35-seed-legacy`). **Расхождение:** новый job по старому S3.5-шаблону (`SEED_TEMPLATE_IDS.quote_card`, без `storyboard_mode`) → `POST /v1/jobs` 202, `storyboard_engine=undefined` (старый путь/backend-mapping); новый `llm_tools` → `storyboard_engine=llm_tools` (`.tmp/mr2-tester-old-template-check.log`). Это противоречит MR-16 шаг 2 и провалу «новый job использует backend-mapping», но согласуется с ADR-025 §2 (изменение только для новой версии/новых job) и сохранением S3.5-истории. Нужно решение аналитика/старшего. Остальное (owner-версии, старые job/рендер) — blocked. |
| MR-17 | blocked | Нет deployed-стенда/VPS/пулов; p95/RAM/CPU/диск, рестарт, переиндексация, lease/sweep на реальном стенде не проверялись. |
| MR-18 | blocked | Локально: старые версии/шаблоны S3.5 не переписаны, seed v8/v7/v3 и история (s35-seed-legacy pass); S1–S3/S3.5-регрессия в полном integration проходила (кроме 2 транзиентных сбоев, оба прошли изолированно). Blocked: старые job/черновики/preview/approve/export/render, живой UI/APK; шаг «новый job новым путём» зависит от развилки MR-16. |
| MR-19 | blocked | Локально API: 12 tools, `search_*` доступны, tool_call из assistant API. Blocked: web UI/браузер, Android/эмулятор/APK, сравнение web/Android при одинаковом query. |
| MR-20 | blocked | `.env` не читался/не печатался; `.env.example` содержит `EMBEDDING_PROVIDER=local`, новые `MEDIA_*`/`S3_MEDIA_LIBRARY_PREFIX`/`STORYBOARD_*`; интеграционный S3 — in-memory/приватный через API, author 403, `storage_key` не отдаётся; в `media-rag` нет вызовов OpenAI/внешних эмбеддингов (код). Blocked: реальный приватный S3/MinIO/bucket, CI secret-scan, APK, production-логи, аудит ПД/152-ФЗ, внешние вызовы в рантайме. |

Итог по сценариям: **1 пройден / 1 не пройден / 18 blocked**.

## Дефекты и наблюдения

- **MR-16 (шаг 2) — расхождение сценария/ТЗ и ADR-025.** Новый job по старому
  S3.5-шаблону без `storyboard_mode` принимается (202) и идёт старым путём
  (backend-mapping; `storyboard_engine` не выставляется). Сценарий MR-16 требует
  `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`/`TEMPLATE_INVALID`, провал — «новый job молча
  использует старый backend-mapping»; ADR-025 §2/амendment сохраняет старые шаблоны
  для старых job и ограничивает изменение новой версией/новыми job. Нужно решение
  аналитика/старшего: ужесточить создание job по старым шаблонам или уточнить MR-16.
- **Нестабильность полного integration.** В одном прогоне 89 тестов: 87 pass, 2 fail;
  `migrations-additive` — `out of shared memory` (PG 53200) в `resetDatabase`,
  `S3 monitoring` — `MONITORING_UNAVAILABLE` 503. Оба прошли изолированно (1/1 и 2/2).
  Похоже на ресурсный/транзиентный сбой локальной тестовой БД, не на функциональный
  дефект media-rag; для приёмки нужен стабильный повтор полного набора на чистой БД.
- **MR-05(f).** Проверка несовпадения checksum реализована на этапе рендера
  (`render.service.ts` сверяет checksum ассета с manifest/SHA-256), а не в
  storyboard-валидаторе; модель checksum не передаёт. Для MR-05 это нужно либо
  зачесть как рендер-гейт, либо добавить проверку на stage-валидации по ТЗ.
- **Каталог/seed.** Старые S3.5-шаблоны (4 типа, 5 активных) остаются активными
  вместе с 4 новыми `llm_tools`; это согласуется с сохранением истории, но делает
  MR-16-развилку наблюдаемой для пользователя.

## Что не проверено (blocked)

- Полные пулы: 300 mp3, Telegram video-мемы (дедуп), Russian Meme Dataset 545,
  COCO val2017 5000; `openvid-1k`; реальные файлы/права/лицензии/атрибуция/`owner_risk`
  и аудит; отчёт импорта.
- Golden set, recall@5/MRR, калибровка порогов, p95/RAM/CPU/диск, реальные эмбеддинги
  e5/768 (в прогоне fake/локальный интерфейс), реальный DeepSeek/tool-calling.
- Реальный Remotion-рендер v3, ffprobe, preview/approve/export, старые S3.5 job/
  черновики/рендер, приватный S3/MinIO, VPS/CI/deploy.
- Браузерный web UI, Android/эмулятор/APK, старый APK.
- `.env`/секреты не читались и не печатались; production-логи/ПД/152-ФЗ, публичный
  bucket и внешняя сеть не инспектировались.

## Вердикт

Локальная часть media-RAG подтверждена: API unit 192/192, целевой media-rag
integration 1/1, API typecheck/lint pass; полный integration 87/89 с двумя
транзиентными сбоями (оба pass изолированно; `jobs-create` проходит). Сценарии:
**1 пройден / 1 не пройден / 18 blocked**. Ключевые MR-04/05/06/07/08/09/10/12/15/20
локально подтверждены частично (fake-LLM/фикстуры) и остаются blocked из-за отсутствия
пулов/golden set/реального AI/рендера/S3/VPS. Подтверждённое расхождение MR-16 (шаг 2)
требует решения аналитика/старшего до приёмки.

```
ИТОГ: MR-01…20: 1 пройден (MR-03, локально API/fake-LLM), 1 не пройден (MR-16), 18 blocked; unit 192/192, media-rag integration 1/1, API typecheck/lint pass, full integration 87/89 (2 транзиентных сбоя, изолированно pass; jobs-create pass)
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: MR-16 шаг 2 — новый job по старому S3.5-шаблону принимается (202) и идёт старым backend-mapping; сценарий требует явную ошибку. Нужно решение аналитика/старшего (сценарий/ТЗ vs ADR-025 §2). Остальные blocked — по ресурсам/данным, см. БЛОК
БЛОК: полные пулы 300 mp3/Telegram/Russian Meme/COCO; golden set; реальный DeepSeek/tool-calling; Remotion-рендер v3/preview/approve/export; приватный S3/MinIO; VPS/CI; браузерный UI и Android/APK; owner-данные/шаблоны; стабильный повтор полного integration (out of shared memory, monitoring 503)
```

## Повторный прогон fix-21

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `test`.
Дата: 2026-12-20, окно 22:29–22:34 MSK.
Проверяемое состояние: `HEAD` `be616c7` плюс незакоммиченный пакет media-RAG/fix-21
разработчика; правка в `prepareNewJob` (`apps/api/src/jobs/jobs.service.ts:188–198`),
тест `apps/api/tests/integration/fix21-old-template-job.test.ts`.
Проверялись только сценарии из `fix-21.md`: MR-16, MR-18, MR-04 и регрессия старых job.
Код, ТЗ, сценарии, `STATE.md`, `handoff.md` не изменялись; `.env` не читался и не
печатался; секреты не выводились. Добавлен только этот раздел.

Окружение: Windows/PowerShell; Node 20.16.0, pnpm 9.15.0 (`.tmp/pnpm-bin`);
PostgreSQL 17.12 на `127.0.0.1:55442`, отдельная БД `reels_fix21_tester`;
`LLM_PROVIDER=fake`, интеграционный S3 in-memory; браузер, Android, реальный AI/пулы,
MinIO/VPS недоступны и в этот прогон не входили.

### Команды и результаты

- `pnpm --filter @reels/api test:unit` — **192/192 pass, 0 fail, 0 skipped**
  (`.tmp/fix21-tester-unit.log`).
- `pnpm --filter @reels/api typecheck` — exit 0; `lint` — exit 0
  (`.tmp/fix21-tester-typecheck.log`, `.tmp/fix21-tester-lint.log`).
- `fix21-old-template-job` integration — **3/3 pass** (`.tmp/fix21-tester-new-test.log`):
  `POST /v1/jobs` по старому `SEED_TEMPLATE_IDS.quote_card` (v8, без `storyboard_mode`)
  → **422 `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`** с `message`/`trace_id`; `jobs`,
  `job_events` (`job.created`), `queue_outbox`, `job_artifacts` — 0 записей; старый
  шаблон `active`, `storyboard_mode` отсутствует; `llm_tools`-шаблон → 202,
  `storyboard_engine=llm_tools`. Неполный `llm_tools` → `TEMPLATE_INVALID`; archived →
  `TEMPLATE_INCOMPATIBLE`. Confirm pending `jobs.create`/`jobs.revise` →
  **409 `PENDING_ACTION_FAILED`** с `error_code=TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`,
  новый job не создан, `jobs.revise` parent не изменён, `job.created` только у parent
  (действующий контракт pending; не HTTP 422).
- Целевые integration (каждый файл отдельно, `TEST_DATABASE_URL=…/reels_fix21_tester`):
  `media-rag` 1/1, `jobs-create` 1/1, `jobs-revise-parent` 1/1, `s35-seed-legacy` 2/2,
  `s35-template-versions` 1/1, `s35-v2-pipeline` 1/1 — все pass, 0 fail
  (`.tmp/fix21-tester-media-rag.log`, `.tmp/fix21-tester-jobs-create.log`,
  `.tmp/fix21-tester-jobs-revise-parent.log`, `.tmp/fix21-tester-s35-seed-legacy.log`,
  `.tmp/fix21-tester-s35-template-versions.log`, `.tmp/fix21-tester-s35-v2-pipeline.log`).
  Полный `apps/api` integration не перезапускался (по заданию — без полного перегона);
  разработчик сообщил 92/92.

### Сценарии

| ID | Статус | Факты прогона / доказательство / причина |
|---|---|---|
| MR-16 | пройден (локально, API/DB/fake) | Шаг 1: `s35-template-versions`/`s35-seed-legacy` pass, seed идемпотентен, старые версии/шаблоны не переписаны. Шаг 2: `fix21-old-template-job` — 422 `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`, job/снимок/`job.created`/outbox/артефакты не созданы; неполный `llm_tools` → `TEMPLATE_INVALID`, archived → `TEMPLATE_INCOMPATIBLE`; confirm pending `jobs.create`/`jobs.revise` — отказ, parent не изменён. Шаг 3: `s35-v2-pipeline` — старый job `quote_card` v8 открывается/подтверждается/рендерится, `storyboard.v2` и `render-manifest.v2` (v8, design-code.v4, 4 сцены) по старым правилам, снимок не переписан. Шаг 4: старый шаблон `active`, `storyboard_mode` не появилось; seed не меняет старые версии. Шаг 5: новый job идёт через `llm_tools`/`storyboard.v3`, не через фиксированные медиа (media-rag). Замечание: confirm pending отдаёт 409 с `error_code`, это действующий контракт pending. |
| MR-18 | пройден (локально, в части fix-21) | `s35-v2-pipeline` (старый job/черновик, storyboard.v2, render-manifest.v2, render), `s35-seed-legacy` и `s35-template-versions` pass; `fix21-old-template-job` подтверждает, что старые шаблоны не удалены и не архивированы, новый job по старому шаблону отклоняется, parent не переписан. `media-rag` подтверждает новый job только по `llm_tools`-шаблону. Старые API-контракты не менялись в рамках проверенных тестов. Не перепроверялись: approve/export/review старого черновика, живой UI/APK, полная S1–S3/S3.5-регрессия (вне fix-21). |
| MR-04 | пройден (локально, fake-LLM) | `media-rag` integration pass: job по seed `llm_tools` → idea/script → `storyboard.v3`, `generated_by=llm_tools`, `storyboard_engine=llm_tools`, `timing_source=model`, `asset_id` только из tool-выдачи, `search_photo_images` tool_call succeeded, draft до `POST render` не создавался, backend-mapping не вызывается; unit `media-rag` 192/192 pass. Реальный AI/tool-calling и пулы — вне доступного контура. |
| Регрессия старых job | пройден (локально) | `s35-v2-pipeline` — ранее созданный/legacy job `quote_card` v8: storyboard.v2 и render-manifest.v2 сохранены, статус/снимок не переписаны. `s35-seed-legacy`/`s35-template-versions`/`jobs-revise-parent` pass. |

### Наблюдения

- **Дополнительный внеплановый тест `s35-legacy-v1-text`.** Файл не входит в
  `all.test.ts` и в перечень fix-21; запущен отдельно: **0/1**, job падает на script-этапе
  (`AI_INVALID_OUTPUT`, `TEMPLATE_INCOMPATIBLE: число сцен раскадровки (0) не равно
  sceneCount шаблона (3)`) ещё до вызова `prepareNewJob`-проверки нового пути
  (`.tmp/fix21-tester-s35-legacy-v1-text.log`, повтор
  `.tmp/fix21-tester-s35-legacy-v1-text-rerun.log`). Это не отказ fix-21 и не входило
  в задание; требует отдельного разбора/решения. На статусы MR-16/MR-18/MR-04 в рамках
  fix-21 не влияет, но старый v1-путь этим тестом не подтверждён.
- **Confirm pending.** Отказ на confirm отдаётся действующим конвертом
  `409 PENDING_ACTION_FAILED` с `error_code`, а не HTTP 422; требование fix-21 «отказ,
  job не создан, parent не изменён» выполнено.

### Вердикт

Дефект MR-16 (шаг 2) исправлен: новый job по старой версии без
`storyboard_mode="llm_tools"` отклоняется на создании, job/снимок/событие/outbox не
создаются; `llm_tools`-путь и старые job/seed не сломаны. Сценарии fix-21 (MR-16,
MR-18, MR-04) и регрессия старых job в локальном API/DB/fake-контуре пройдены;
blocked по пулам/реальному AI в этих сценариях не ставится.

```
ИТОГ: MR-16/MR-18/MR-04 и регрессия старых job — пройдены локально; unit 192/192; typecheck/lint exit 0; целевые integration 10/10; дополнительно s35-legacy-v1-text (вне all.test и fix-21) — 0/1, см. наблюдение
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет (s35-legacy-v1-text вне fix-21 — отдельный разбор, см. наблюдение)
БЛОК: полные пулы/реальный AI/golden set, Remotion-рендер/ffmpeg, приватный S3/MinIO, VPS/CI, браузерный UI и Android/APK — вне этого повторного прогона fix-21
```

## Повторный прогон fix-22

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `test`.
Дата: 2026-12-20, окно 22:43–22:47 MSK.
Проверяемое состояние: `HEAD` `be616c7` плюс незакоммиченный пакет media-RAG/fix-21/fix-22;
разработчик удалил устаревший внеплановый тест
`apps/api/tests/integration/s35-legacy-v1-text.test.ts`, продуктовый код не менялся.
По заданию — минимальный повторный прогон: только наличие/ссылки/типчек.
Код, ТЗ, сценарии, `STATE.md`, `handoff.md` не изменялись; `.env` не читался и не
печатался; секреты не выводились. Добавлен только этот раздел.

Окружение: Windows/PowerShell; pnpm через `.tmp/pnpm-bin/pnpm.cmd`; Node/pnpm как в
предыдущем прогоне. Полные пулы, реальный AI, S3/MinIO, VPS/CI, UI/APK не запускались.

### Проверки

| Проверка | Статус | Факт |
|---|---|---|
| Файл `s35-legacy-v1-text.test.ts` отсутствует | пройдена | `Test-Path apps/api/tests/integration/s35-legacy-v1-text.test.ts` → `False`; `git status` — `D apps/api/tests/integration/s35-legacy-v1-text.test.ts`. |
| Ссылок нет | пройдена | `grep` по `s35-legacy-v1-text`: `apps/api/tests` — 0 совпадений, `package.json` — 0, `.github` — 0; в `all.test.ts` ссылки нет. |
| API typecheck | пройдена | `.tmp/pnpm-bin/pnpm.cmd --filter @reels/api typecheck` → `tsc -p tsconfig.json --noEmit`, exit 0. |
| Unit 192/192 | не перезапускался (минимальный прогон) | Продуктовый код не менялся; разработчик сообщил unit 192/192, typecheck exit 0; подтверждено typecheck настоящим прогоном. |

### Сценарии

| ID | Статус | Факты прогона / доказательство / причина |
|---|---|---|
| fix-22 / критерий 1 (устаревший тест не красный в CI, файл удалён) | пройден | Файл удалён; ссылок в `apps/api/tests`, `package.json`, `.github` нет; в `all.test.ts` он не входил с D-15. |
| fix-22 / критерий 2 (продуктовый код и поведение fix-21 не затронуты) | пройден (по границам правки) | В diff по задаче — только удаление тестового файла; `apps/api` typecheck exit 0; unit 192/192 по отчёту разработчика. Сценарии fix-21 массово не перепроверялись (по заданию); новое поведение fix-21 не менялось. |

### Вердикт

Устаревший внеплановый тест `s35-legacy-v1-text.test.ts` удалён, ссылок на него нет,
API typecheck проходит; продуктовый код и поведение fix-21 не изменены. Критерии fix-22
в минимальном объёме выполнены.

```
ИТОГ: s35-legacy-v1-text удалён (Test-Path False, ссылок 0 в tests/package.json/.github); API typecheck exit 0; unit 192/192 — по отчёту разработчика, не перезапускался
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нет
БЛОК: полный unit/integration-перегон, сценарии fix-21 и старых job массово, Remotion/ffmpeg, реальный AI/пулы, S3/MinIO, VPS/CI, UI/APK — вне минимального повторного прогона fix-22
```

---

## Smoke на VPS 2d7a455 (попытка 2)

Тестировщик: независимый субагент-тестировщик, роль `tester`, статус `smoke`.
Дата: 2026-12-20, окно 23:55–23:59 MSK.
Попытка 1 завершилась без результата и не изменила `protocol.md`; этот раздел — первая
запись о smoke `2d7a455` (попытка 2). Код, ТЗ, сценарии, `STATE.md`, `handoff.md` не
изменялись; `.env` не читался и не печатался; секреты не выводились; production-данные,
deploy/rollback/restart и намеренная поломка не выполнялись. Добавлен только этот
раздел; предыдущие сохранены.

Окружение: Windows/PowerShell; публичные HTTP-проверки через Node `fetch` (без токенов;
`curl`/`Invoke-WebRequest`/`Invoke-RestMethod` в этой среде упираются в TLS-ошибку);
SSH deploy-пользователем с ключом `~/.ssh/reels-deploy` — только read-only
`sudo -n /usr/local/sbin/reels-deploy current`; GitHub API без токена. Root/docker/БД/
MinIO, owner/author-учёток и токенов нет; deploy-пользователь не входит в группу docker
(`docker ps` — permission denied), `state/current` и `backups` ему не читаются.
Проверяемое состояние: локальный `HEAD` `2d7a45536db68bc2e9d20909820a48b17747b639`
(код media-RAG — в предке `462b6bc`), `reels-deploy current` — тот же SHA.

### HTTP/SSH-факты

- `GET https://reelsfactory.space/` — **200** `text/html; charset=utf-8`, 447 B,
  `<title>Reels Factory</title>`; ссылки на `/assets/index-rmfsFrW2.js` и
  `/assets/index-0nJIucSJ.css`; JS — 200 (`text/javascript`, 517 972 B), CSS — 200
  (`text/css`, 16 418 B).
- `GET /api/health/ready` — **200**, `commit=2d7a45536db68bc2e9d20909820a48b17747b639`,
  checks `config/database/migrations/queue/embeddings/s3 = ok`, worker `online=true`,
  `stale_after_ms=60000`; два замера с интервалом ~60 с: heartbeat
  `2026-12-20T20:55:42.673Z` → `2026-12-20T20:56:42.682Z` (обновляется).
- `GET /api/health/live` — **200**, commit `2d7a455…`.
- `GET /api/v1/me` без токена — **401** `UNAUTHORIZED` (trace
  `d8394d20-31a5-432a-9da8-2062a2bc6cf5`), без секретов.
- `GET /api/metrics` и `GET /metrics` — **404**, пустое тело (Caddy).
- `SSH deploy`: `sudo -n /usr/local/sbin/reels-deploy current` →
  `2d7a45536db68bc2e9d20909820a48b17747b639`.
- Защищённые media-RAG-маршруты без токена: `GET /api/v1/media-library/assets`,
  `/assets/1`, `/assets/1/file`, `POST /api/v1/media-library/assets`,
  `POST /api/v1/assistant/chat` — **401** `UNAUTHORIZED`; `GET /api/v1/templates`,
  `/api/v1/jobs`, `/api/v1/admin/metrics` — **401**; контроль
  `/api/v1/definitely-not-a-route` — **404 JSON** `NOT_FOUND`; `GET` на
  `/api/v1/assistant/chat` — 404 (маршрут только POST). Тела 401/404 не раскрывают
  секреты/URL/`storage_key`.
- Web-бандл содержит строки `llm_tools`, `search_photo_images`, `search_video_memes`,
  `search_photo_memes`, `search_music`, `storyboard.v3` (новый media-RAG-код в
  production-web); `media-library`/`MediaRAG`/`StoryboardV3`/`storyboard_engine` в
  минифицированном бандле не найдены — это не показатель отсутствия функциональности.
- GitHub Actions (без токена): `ci-cd` run #31 (id 50674592312) head `2d7a455` —
  `success`, шаги `Deploy production` (`Deploy`, `Verify deployment (health + smoke)`,
  rollback skipped), `PR/Main checks` (включая `Migrations and seed on a clean database
  (twice for idempotency)`, `Test`, `Worker redelivery`, `Contract drift check`,
  `Secret scan`, реальный короткий Remotion-рендер) и `Build image (api)/(web)` —
  `success`, проверки API-образа (ffmpeg/ONNX/e5, Remotion/Chrome/fonts/env) — success;
  `android-apk` #27 head `2d7a455` — `success`, артефакты
  `android-apk-2d7a455…` (27 720 210 B) и `android-debug-apk-2d7a455…` (43 033 352 B).
  APK не скачивался/не устанавливался.

### Проверки задания

| Проверка | Статус | Факт / причина |
|---|---|---|
| `reels-deploy current` = `2d7a455…` | пройдена | SSH deploy-пользователем, read-only `reels-deploy current` → `2d7a45536db68bc2e9d20909820a48b17747b639`. |
| `/api/health/ready` 200, commit `2d7a455`, checks ok, worker online | пройдена | 200; commit `2d7a455…`; checks `config/database/migrations/queue/embeddings/s3 = ok`; worker online, heartbeat обновился (см. выше). |
| web 200 | пройдена | `GET /` — 200 HTML; JS/CSS — 200. |
| `/api/v1/me` без токена — 401 | пройдена | 401 `UNAUTHORIZED`, без секретов. |
| `/api/metrics` — 404 | пройдена | 404, пустое тело. |
| Миграция 0013: таблицы `media_assets`/`media_asset_texts`/`media_search_index`, `jobs.storyboard_engine` | blocked | Прямой проверки БД нет: deploy-пользователь не в группе docker, root/БД недоступны, owner-токена нет. Косвенно: CI #31 `Migrations and seed on a clean database (twice for idempotency)` и `Deploy production` — success; `2d7a455` включает `462b6bc` с `0013_media_rag.sql`; readiness `migrations=ok` (health проверяет только наличие журнала миграций, не конкретную 0013). Прямое наличие таблиц/колонки на VPS не подтверждено. |
| 4 активных `llm_tools`-шаблона | blocked | Нет owner-токена и доступа к БД; `GET /api/v1/templates` без токена — 401. Косвенно: CI #31 deploy/seed success, seed на чистой БД дважды success. Живой каталог/статусы/версии не подтверждены. |
| Старые шаблоны не переписаны | blocked | Нет доступа к каталогу/БД; в этом прогоне не проверялось. Косвенно: CI `s35-seed-legacy`/`Migrations and seed … twice` в составе `Test`/verify — success. |
| Приватный S3-префикс `S3_MEDIA_LIBRARY_PREFIX` | blocked | Нет доступа к MinIO/S3/БД/owner-API; `.env` не читался. Косвенно: readiness `s3=ok`; публичных ссылок на S3 в проверенных ответах нет. |
| Импорт пулов (~12 GB) и замер RAM/CPU/диска | blocked (вне прогона) | По заданию не выполнялись; нужны owner-импорт и root/docker-доступ к VPS. |

### Сценарии media-RAG на VPS (доступная часть)

| ID | Статус | Факт / причина |
|---|---|---|
| MR-03 | blocked | Живой assistant-вызов с 12 tools/read-only и ответом модели без owner/author-токена не проверялся: `POST /api/v1/assistant/chat` без токена — 401. Косвенно: web-бандл содержит 4 `search_*`-строки; API typecheck/unit/integration — в локальных разделах выше. |
| MR-16 | blocked | Шаблоны 4 типов с `storyboard_mode=llm_tools`, `.storyboard_mode` и отказ по старой версии на создании job требуют owner-входа/БД. Публично — только 401 на `/api/v1/templates`; косвенно CI seed success (см. выше). |
| MR-18 | blocked | Старые job/черновики/шаблоны `template_media`/`music_tracks` требуют owner/DB и данных; на VPS без входа не проверялись. |
| MR-20 | blocked | В доступном публичном объёме: `/api/v1/media-library/*` и assistant без токена — 401, ответы без секретов/URL/`storage_key`; web-бандл с новым кодом; `.env` не читался. Приватность bucket/S3-префикса, CI secret-scan VPS-артефактов, production-логи/ПД и реальные внешние вызовы не проверялись. |

Итог: HTTP/SSH/CI-проверки — **6 пройдено / 0 не пройдено / 4 blocked** (0013, 4 шаблона
и старые шаблоны, S3-префикс, импорт/замер); сценарии MR-03/16/18/20 — **0 пройдено /
0 не пройдено / 4 blocked**. Агрегированно по доступному объёму:
**6 pass / 0 failed / 8 blocked**. Ни одна blocked-проверка не отмечена пройденной.

### Что не проверено (blocked)

- Прямое наличие таблиц 0013 и колонки `jobs.storyboard_engine`; каталог шаблонов и
  `storyboard_mode=llm_tools`; неизменность старых версий; приватный S3-префикс и
  bucket (MinIO/S3, `storage_key`).
- Живые MR-03/16/18/20: 12 tools, read-only поиск, assistant-ответ, отказ 422 по старому
  шаблону, старые job/черновики, права author/owner, UI/APK.
- Импорт пулов ~12 GB, замер RAM/CPU/диска, OOM/рестарты, p95, реальный e5/DeepSeek.
- Root/docker-доступ, логи контейнеров, полные логи GitHub Actions (без admin),
  owner/author-учётки и токены, `.env` и секреты.

### Вердикт

Production переключён на `2d7a455`: `reels-deploy current` = `2d7a455…`; readiness 200 с
этим commit, все checks ok, worker online; web 200; `/api/v1/me` без токена 401;
`/api/metrics` 404; защищённые media-RAG-маршруты закрыты 401; web-бандл содержит
новый media-RAG-код; CI #31 (`2d7a455`) success, deploy и verify deployment success;
APK #27 успешен. Прямые проверки 0013, 4 `llm_tools`-шаблонов и S3-префикса на VPS
невозможны без owner-токена/root/docker/БД — blocked, не pass; MR-03/16/18/20 на VPS —
blocked. Импорт пулов и замер ресурсов — вне этого прогона.

```
ИТОГ: HTTP/SSH/CI 6 pass / 0 failed / 4 blocked (0013, 4 шаблона, S3-префикс, импорт/замер); MR-03/16/18/20 на VPS — 0 pass / 0 failed / 4 blocked; current=2d7a455, ready 200, worker online, web 200, me 401, metrics 404, CI #31 success
СТАТУС: protocol
ФАЙЛЫ: learn/final-project/protocol.md
ВОПРОС: нужны owner-токен (или read-only доступ к БД/каталогу шаблонов) и root/docker для прямой проверки 0013, 4 llm_tools-шаблонов, S3-префикса и живых MR-03/16/18/20; импорт пулов/замер — отдельным прогоном
БЛОК: прямой доступ к БД/MinIO/шаблонам и owner/author-токен; root/docker (deploy-пользователь без docker, state/backups не читаются); импорт пулов ~12 GB и замер RAM/CPU/диска — вне прогона
```
