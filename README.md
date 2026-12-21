# Финальный проект: сервис коротких вертикальных видео

Рабочее название: Reels Factory (условно).

## Текущий этап

Discovery завершён. Границы согласованы, бизнес-требования v1.2 зафиксированы.
Требования v1.3 приняты; добавлены FR/NFR по логам и метрикам из Week 7,
AI-помощник с инструментами/подтверждениями/RAG.
В MVP один профиль; мобильный approve остаётся; по Day 32 мобильный помощник с RAG
возвращён.
Архитектура согласована: TypeScript end-to-end, NestJS + Fastify, React/Vite, Expo,
PostgreSQL + pgvector + pg-boss, без Redis, S3/MinIO с S2, Caddy, Docker Compose, VPS.
Получены Day 31 и Day 32; Sprint 1 и Sprint 2 реализованы, production на S2-контуре
(S1 принят условно). Принятый лимит — **до 49 ч** (решение 2026-12-18; прежний лимит
36–42 ч — история); 30 ч — исторический ориентир. Sprint 1 — 11,25–12,25 ч,
Sprint 2 — 11,5 ч, Sprint 3 (Day 33) — **14–18 ч** (медиа 8,5–10,5 + мониторинг/агент
4,5–6,0 + S2-amendment e5-base/768 1,0–1,5), Sprint 4 — 3,5–4,5 ч, Sprint 5 — 1,75–2,75 ч;
итого **42–49 ч** в пределах лимита до 49 ч. Sprint 2 включает полный RAG Day 32
(загрузка/библиотека, S3/MinIO, метаданные, эмбеддинги, переиндексация, отдельный
веб-RAG-чат); в Sprint 1 RAG и отдельного RAG-чата нет.
Режим: один спринт = один день задания. Sprint 1 — Day 31, Sprint 2 — Day 32,
Sprint 3 — Day 33.
Принят вариант B: видео-MVP + RAG-библиотека, радар вторым инкрементом, свой VPS.
Первый пользователь — жена, психолог и ревьюер. Instagram, Android APK,
faceless-видео с текстом, без озвучки и генеративного видео.
Музыка — пользовательская библиотека 10–20 треков; сервис не публикует видео.
Расписание вне MVP; в MVP только пользовательский промпт.
Промпт собирается из системных промптов, инвариантов, пользовательских правил
(профиль, дизайн-код, шаблон), RAG, настроек и промпта конкретного видео.
Системные промпты меняет только владелец; автор настраивает профиль, свой промпт
и шкалы: температуру, жесткость, юмор, серьезность. В MVP один профиль; схема данных
допускает несколько позже. Мобильный approve остаётся; мобильный AI-помощник с RAG
возвращён по Day 32.
Логи пишутся максимально подробно; агент-аналитик — позже, на демо не показываем.
Архитектура: [docs/architecture.md](docs/architecture.md).

### Sprint 3 (Day 33): оба контура

Решение пользователя 2026-12-18: S3 = медиа-контур (видео/рендер, 10–20 шаблонов,
музыка 10–20 треков, ревью/экспорт) + мониторинг/агент-наблюдатель Day 33
(Prometheus + Grafana на том же VPS, per-request метрики, read-only monitoring API,
отдельный observer-worker, отчёт по расписанию, алерты, проверка намеренной поломкой).
Формат Day 33 — видео + код. Решения: Q-S3-1=A — отдельный сервис observer +
owner-only read-only `/v1/monitoring/ask`, S2-помощник и 8 tools не меняются;
Q-S3-2 — Telegram-бот владельца только для исходящих отчётов/алертов, вопросы — через
web/API, не через бота; Q-S3-3 — лимит до 49 ч, S4/S5 не трогать, Must не сокращать.
Ревью черновиков выполняет owner; роль `reviewer` в S3 не активируется
(`USER_ROLES`/OpenAPI/generated client/seed не расширяются), автор не одобряет свой
черновик. Решение 2026-12-18: owner-ревьюер видит видео draft-версии до approve через
read-only inline preview (`GET /v1/drafts/{id}/versions/{version}/preview`); скачивание/
экспорт — только после approve, отдельного download-draft нет; observer к ревью не
относится. Observer — отдельный сервис Compose (не модуль внутри worker), читает метрики
только через read-only API, audit пишет только через внутренний endpoint; LLM observer
не использует. S4/S5 не начаты.
ТЗ и сценарии S3 — `learn/final-project/tz-sprint-03.md` и
`learn/final-project/scenarios-sprint-03.md` (ревью preview — OK; сценарии согласованы,
блок «Сценарии: согласованы» получен; preview-реализация разрешена); план —
`learn/final-project/sprints/sprint-03-day33.md`.

### Sprint 3.5 (Remotion-визуал): worker-образ и проверка рендера

Sprint 3.5 (2026-12-18; 21–29 ч; выполняется до Day 34/35, Q-B1; Day 34/35 не входят)
переводит рендер 4 типов шаблонов (`photo_slideshow`, `meme_caption`,
`author_intro_memes`, `quote_card`) на Remotion 4.0.550; одна композиция на тип,
экземпляр шаблона — конфиг. ТЗ/сценарии/план: `learn/final-project/tz-sprint-3.5.md`,
`learn/final-project/scenarios-sprint-3.5.md`, `learn/final-project/sprints/sprint-03.5.md`;
ADR-023 и §22 — `docs/architecture.md`. Фиксированные медиа шаблонов — приватный
S3/MinIO (`S3_MEDIA_PREFIX`), права/checksum подтверждает owner; внешних URL/скачиваний
в рантайме нет.

- API/worker-образ (`infra/Dockerfile.api`, Node 20) содержит ffmpeg/ffprobe, собранный
  бандл 4 композиций (`/app/remotion-bundle`), закреплённый Chrome Headless Shell
  (`/opt/chrome-headless-shell/chrome-headless-shell`; версия из `@remotion/renderer`
  4.0.550 — 158.0.8127.2) и шрифты с кириллицей `DejaVu Sans`/`Liberation Sans`
  (`/usr/share/fonts/truetype`). Бандл, браузер и шрифты устанавливаются на этапе
  сборки образа; в рантайме не скачиваются. Env: `REMOTION_BUNDLE_DIR`,
  `REMOTION_CHROMIUM_PATH`, `REMOTION_FONTS_DIR`, `REMOTION_CONCURRENCY=1`,
  `REMOTION_DISABLE_SANDBOX=false` (имена — в `.env.example`; `--no-sandbox` только
  отдельным решением с зафиксированным риском).
- Один рендер одновременно: `RENDER_CONCURRENCY=1` и `REMOTION_CONCURRENCY=1`. Worker
  `mem_limit` поднят до 2560m (`shm_size: 512mb`) — предварительное решение до
  обязательного замера 30-с ролика 1080×1920/30 fps на VPS 4 vCPU/8 GB; если замер
  покажет peak RSS выше ~2,5 ГБ, OOM или деградацию `/health/ready`/S1–S3 — отдельный
  render-worker отдельным решением. Сам замер в этом заходе не выполнялся (нет
  Docker/VPS в среде DevOps); процедура — `docs/runbook.md` §20, `infra/RUNBOOK.md` §18.
- Сборка бандла и короткий реальный рендер (4 композиции, 1080×1920/30 fps/H.264, без
  аудио):
  ```bash
  REMOTION_BUNDLE_DIR=/tmp/remotion-bundle \
  REMOTION_FONTS_DIR=/usr/share/fonts/truetype \
    pnpm --filter @reels/remotion run bundle

  # Chrome Headless Shell: в образе уже есть; локально/в CI — загрузить
  # закреплённую версию (в рантайме worker этого шага нет). Скрипт печатает
  # только путь и глушит прогресс-лог Remotion, чтобы не ломать подстановку:
  export REMOTION_CHROMIUM_PATH="$(node infra/scripts/ensure-remotion-browser.cjs)"

  REMOTION_BUNDLE_DIR=/tmp/remotion-bundle \
    pnpm --filter @reels/remotion run test:render
  ```
  CI (`.github/workflows/ci-cd.yml`) собирает тот же бандл, ставит Chrome/шрифты на
  runner, выполняет реальный `test:render` и отдельно проверяет образ (бандл, Chrome
  Headless Shell, шрифты и env при отключённой сети).
- Добавление шаблона/медиа, запуск/отладка, замер ресурсов и лицензии — `docs/runbook.md`
  §20 и `infra/RUNBOOK.md` §18. Лицензия: Remotion бесплатен для частного лица и
  организаций до 3 сотрудников; иное использование — отдельное решение пользователя;
  Chromium/Chrome Headless Shell и шрифты DejaVu/Liberation — по своим лицензиям
  (см. runbook).
- F-18 (design-code.v3, A+B2+H2): активные seed-версии `quote_card` v7, `quote_micro` v6,
  `photo_slideshow`/`meme_caption`/`author_intro_memes` v2 (hook 60/3 строки, main/quote
  120/6, v2-зоны quote_card/`main`-группы). Стадия script лечит остаточные переполнения
  адресным repair: 1 initial + до 2 repair в пределах `AI_MAX_ATTEMPTS`, patch только
  проблемных слотов, полная ревалидация, видимая пометка `script_variants[].repair`.
  Эталоны v3 — отдельным набором `pnpm --filter @reels/remotion run reference-frames:v3`
  (каталог `docs/reference-frames/sprint-3.5-v3`, v1/v2-кадры не перезаписываются; при
  `spawn EPERM`/недоступном Chrome или бандле — blocked, без подмены макетом).

### S2-amendment 2026-12-18: локальные embeddings e5-base (768)

Действующее решение (датированное дополнение к Sprint 2, действует в S3):
`learn/final-project/amendments/2026-12-18-rag-e5-base.md`. Production embeddings —
локальная ONNX `intfloat/multilingual-e5-base`, 768 измерений; OpenAI embeddings
(`text-embedding-3-large`, 1536 — история S2) больше не используются, `OPENAI_API_KEY`
для эмбеддингов не требуется и не используется. Причина: с VPS `api.openai.com` →
403 `unsupported_country_region_territory`, а прежняя readiness проверяла только
конфигурацию. E5: префиксы `query:`/`passage:`, mean pooling/L2-нормализация, лимит
512 токенов, token-aware chunking/truncation; revision/путь/checksum закреплены;
модель в образе/детерминированном кэше без скачивания с Hugging Face в рантайме;
readiness проверяет локальную модель. Миграция — новая forward-миграция
`vector(1536)` → `vector(768)` и HNSW 768, переиндексация существующих RAG-документов
(если их нет — фиксация проверкой); применённые миграции не редактируются.
S2-помощник, 8 tools, pending/confirm, RAG-контракты чата/поиска/citations и DeepSeek
сохраняются; S1/S2-критерии не переписываются. Внешняя стоимость embeddings = 0;
локальные токены/вызовы/latency/ошибки учитываются; `AI_DAILY_BUDGET_USD` для LLM не
ломается. CI/тесты — без реального OpenAI-ключа и без сетевых вызовов HF/OpenAI;
`EMBEDDING_PROVIDER=local` или `fake` там, где допустимо; приёмка ingestion → search →
citations на e5-base/768. Старый OpenAI-ключ не используется; его отзыв — отдельно
пользователем.

## Что уже готово

- `AGENTS.md` — правила работы и текущий этап.
- `learn/contour.md` — контур финального проекта: роли, переходы, гейты.
- `learn/roles/` — роли: продукт, аналитик, старший, разработчик, тестировщик, devops, ментор.
- `learn/final-project/STATE.md` — текущий статус.
- `docs/business-analysis.md` — бизнес-анализ, варианты границ, экономика и риски.
- `docs/business-requirements.md` — бизнес-требования для аналитика.
- `docs/product-questionnaire.md` — анкета для бизнес-интервью.
- `docs/use-cases.md` — use cases, сценарии и бизнес-правила.
- `docs/user-stories.md` — user stories с приоритетами и критериями приёмки.
- `docs/prompt-design.md` — prompt design code: слои, настройки, логи, агент-аналитик.
- `docs/template-design.md` — визуальный дизайн-код шаблонов и источники описаний.
- `docs/telegram-template-export-analysis.md` — разбор Telegram-экспорта шаблонов.
- `docs/week7-logs-metrics-analysis.md` — логи, метрики и наблюдаемость из Week 7.
- `docs/architecture.md` — архитектура сервисов и инфраструктуры.
- `docs/demo-scenario.md` — черновик сценария демо.
- `learn/final-project/sprints/` — спринты, один спринт = один день задания.
- `learn/final-project/tz-sprint-03.md`, `learn/final-project/scenarios-sprint-03.md`,
  `learn/final-project/sprints/sprint-03-day33.md` — ТЗ, сценарии и план Sprint 3.
- `learn/final-project/amendments/2026-12-18-rag-e5-base.md` — S2-amendment:
  локальные embeddings e5-base/768.
- `learn/final-project/amendments/2026-12-18-draft-preview.md` — решение S3:
  read-only preview draft-версии до approve.

## Sprint 1: локальный запуск и проверки

Требования: Node.js >= 20.19 (нужен для Vite 7/Expo 55; CI и Docker используют
Node 20 latest), pnpm 9.15.0, PostgreSQL 16/17. В Sprint 1 pgvector не
используется; тесты проходят на обычном PostgreSQL. Команды ниже предполагают
установленный pnpm 9.15.0; если его нет, замените `pnpm` на
`npx --yes --cache .npm-cache pnpm@9.15.0`.

Секреты — только через переменные окружения. `.env` не коммитить; имена переменных
перечислены в `.env.example`. Node-приложение не загружает `.env` автоматически:
экспортируйте переменные в оболочке или передавайте их через окружение/Compose.

### Установка, сборка, статические проверки

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm lint
```

`pnpm lint` использует общий `eslint.config.mjs`; `packages/api-client/src/types.gen.ts`
исключён как сгенерированный файл.

### Контракт и drift-check

```bash
pnpm contracts:generate   # OpenAPI 3.1 из Nest DTO + api-client из OpenAPI
pnpm contract:check       # перегенерация и git diff по openapi.json/types.gen.ts
```

`contract:check` требует git-репозиторий и закоммиченные сгенерированные файлы.

### Web и mobile локально

```bash
pnpm --filter @reels/web dev      # React/Vite, использует packages/api-client
pnpm --filter @reels/mobile start # Expo; Android-сборка — по infra/RUNBOOK
```

Web и mobile получают один и тот же OpenAPI-контракт через
`packages/api-client`; собственные DTO в приложениях не заводятся.

CI `android-apk.yml` всегда собирает standalone release APK (без Metro/dev-сервера).
При наличии всех четырёх Android-секретов это обычный release-signed APK; без них —
release-сборка с подписью debug-keystore, помеченная `debug-signed release`. Debug
APK публикуется только дополнительным артефактом и требует Metro. Подробности —
`apps/mobile/README.md` и `infra/RUNBOOK.md`.

### База данных, миграции и seed

Задайте `DATABASE_URL`, затем:

```bash
pnpm build
pnpm db:migrate
pnpm db:seed
```

`db:migrate` и `db:seed` идемпотентны: повторный запуск не создаёт дублей. Пароли
seed-пользователей приходят только из `SEED_OWNER_PASSWORD` и `SEED_AUTHOR_PASSWORD`;
email — из `SEED_OWNER_EMAIL` и `SEED_AUTHOR_EMAIL`. Без этих переменных seed
завершается ошибкой.

### Запуск API и worker локально

API и worker — один backend-код (`apps/api`) с разными entrypoint. В отдельном
окне/терминале:

```bash
pnpm dev:api
pnpm dev:worker
```

Оба процесса требуют `DATABASE_URL` и `JWT_SECRET` (не короче 32 символов). Worker
также использует `WORKER_ID` (если не задан, генерируется) и пишет heartbeat в
таблицу `worker_heartbeats`. Проверки:

- `GET /health/live` — без зависимостей;
- `GET /health/ready` — БД, pg-boss-очередь, применённые миграции; при неготовности
  `503`; в ответе есть `commit` из `APP_COMMIT_SHA`;
- публично через Caddy: `https://<домен>/api/health/live` и `/api/health/ready`.

### Тесты

Unit-тесты (fake-LLM, PromptComposer, валидаторы, идемпотентность, метрики):

```bash
pnpm test:unit
```

Интеграционные тесты и обязательный `worker-redelivery` требуют PostgreSQL и
переменную `TEST_DATABASE_URL`. **Без `TEST_DATABASE_URL` интеграционные тесты
пропускаются** (skip), поэтому для приёмки и CI она обязательна:

```bash
export TEST_DATABASE_URL='postgresql://user:password@127.0.0.1:5432/reels_test'
pnpm test:integration
pnpm test:worker-redelivery
```

В PowerShell: `$env:TEST_DATABASE_URL='postgresql://...'`.

Интеграционный harness выполняет миграции, очищает (`TRUNCATE ... CASCADE`) и
заново заполняет тестовую БД. Никогда не указывайте `TEST_DATABASE_URL` на
production- или рабочую БД с нужными данными.

`pnpm test:worker-redelivery` — обязательная команда TZ §8.5: в тестовой БД с
fake-LLM дважды запускает обработчик одной пары `job_id + stage` и проверяет, что
второй артефакт/событие не создаются, AI не вызывается повторно и стоимость не
растёт. В CI она запускается отдельным шагом.

Полный прогон backend-тестов:

```bash
pnpm test
```

### Fake-LLM и бюджеты

Для локальных тестов и CI:

```bash
export LLM_PROVIDER=fake
export FAKE_LLM_MODE=success        # success | transient_provider_error | provider_error |
                                    # invalid_json | invariant_violation | timeout | slow |
                                    # repair_once | repair_partial | repair_stuck (F-18)
export FAKE_LLM_STAGE=idea          # idea | script | storyboard
export FAKE_LLM_DELAY_MS=50
export AI_JOB_BUDGET_USD=10
export AI_DAILY_BUDGET_USD=1000
```

Режимы переключаются только через env с перезапуском API/worker; через API/UI они
недоступны. `LLM_PROVIDER=fake` запрещён в production: readiness возвращает `503`,
worker не стартует. Для реального провайдера задаются `LLM_PROVIDER=deepseek`,
`LLM_API_KEY`, `LLM_MODEL`, `LLM_BASE_URL`; ключ не попадает в web/APK/логи.
Лимиты job и суточный лимит (UTC) проверяются до каждого AI-вызова; при исчерпании
job получает `BUDGET_EXCEEDED` с `details.scope = job | daily`.

### Sprint 4 (Day 34): роутинг моделей, кэш, лимиты, таймаут очереди

- **Роутинг моделей**: `LLM_MODEL` (основная, pro) и `LLM_CHEAP_MODEL` (дешёвая,
  flash) под одним ключом DeepSeek; пустой `LLM_CHEAP_MODEL` → всё на `LLM_MODEL`.
  idea и style-profile `preview` → cheap; script/storyboard/assistant(с tools)/repair →
  primary. Фактическая модель — в `ai.response`/`assistant.llm.call`/
  `style_profile.llm.call`/`ai_exchanges.model`; `jobs.model` — снимок основной.
  Стоимость — по цене фактической модели (`AI_CHEAP_*` для cheap).
- **Кэш ответов LLM** в PostgreSQL `ai_response_cache` (миграция `0014`, без Redis):
  ключ — sha256 (провайдер, модель, temperature, max_tokens, messages, schemaName,
  jsonResponse, hasTools); `AI_CACHE_ENABLED` (дефолт `true` вне fake, `false` в fake),
  `AI_CACHE_TTL_SEC`, `AI_CACHE_MAX_ENTRIES`. Повтор → `ai.cache.hit` cost 0, провайдер
  не вызывается, `ai.response` не пишется; запись — только после валидного ответа.
- **Лимит** `RATE_LIMIT_AI_PER_MIN` (20; 0 — off) на пользователя (скользящее окно 60 с;
  in-process, один процесс API): `POST /v1/jobs`, `/v1/assistant/chat`,
  `/v1/style-profile/preview`, `/v1/knowledge/reindex` (+documents/:id/reindex,
  revise/select-script); 429 `RATE_LIMITED` + `Retry-After` + `details{scope:"rate_limit",
  retry_after_sec, limit, window_sec}`; replay `Idempotency-Key` не отклоняется.
- **Дневной бюджет** проверяется до создания job в `POST /v1/jobs`: 429 `BUDGET_EXCEEDED`
  (`details{scope:"daily", resets_at 00:00 UTC, retry_after_sec}` + `Retry-After`).
- **Очередь/семафор**: `AI_QUEUE_WAIT_TIMEOUT_MS` (120000; 0 — off) → `queued`-job
  `failed` `AI_QUEUE_TIMEOUT` + событие `ai.queue_timeout`; `AI_CONCURRENCY` (2; 0 — off)
  — семафор LLM-вызовов API, занят до дедлайна → `ASSISTANT_TIMEOUT`/`AI_TIMEOUT`
  (`reason="ai_queue_busy"`).
- **Метрики**: `reels_ai_cache_requests_total{result,kind,stage}`,
  `reels_ai_queue_timeouts_total`, `reels_rate_limit_rejected_total{endpoint}`,
  `reels_ai_semaphore_in_flight`; `reels_ai_*{model}` += `deepseek-v4-pro`/`deepseek-flash`.
- **Документы**: `learn/final-project/day34-report.md` (каркас замера до/после),
  `infra/RUNBOOK.md` §19, `docs/runbook.md` §23; нагрузочный скрипт —
  `infra/scripts/day34-loadtest.mjs` (секреты только из env).
- **Границы**: peak/off-peak цены не автоматизированы (env + фиксация в отчёте);
  лимит/семафор in-process не разделяются между несколькими инстансами API; Redis,
  OpenRouter и доп. провайдеры не добавляются.

## Sprint 2: помощник, pending actions и RAG (backend)

Backend Sprint 2 реализован в `apps/api`: ровно 8 tools (`templates.find/filter/count`,
`jobs.count/get`, `knowledge.search`, `jobs.create/revise`), синхронный помощник
`POST /v1/assistant/chat` (≤5 шагов, ≤1 write, дедлайн 25 с), pending actions
`POST /v1/assistant/confirmations/{id}` (TTL 600 с, confirm/cancel, state machine
`pending|confirmed|cancelled|expired|failed`), RAG-библиотека
`/v1/knowledge/documents...` (загрузка PDF/DOCX/TXT, версии, метаданные/права/теги,
архив, переиндексация). F-15: единый чат assistant+RAG — `POST /v1/assistant/chat`
(поиск по библиотеке через `knowledge.search` для содержательных вопросов,
проверяемые citations, `grounding`/`fallback_message`); вложения
`POST /v1/assistant/attachments` — только `owner`; отдельный RAG-чат
`/v1/knowledge/chat` и старые RAG-треды удалены. Список своих диалогов —
`GET /v1/assistant/threads` (`updated_at DESC`, курсор, preview первого сообщения;
только свой пользователь и профиль). Управление библиотекой — только `owner`; `author` читает метаданные,
ищет, цитирует и пользуется чатом/помощником. S1 endpoints/поля/события сохранены;
добавлены nullable `parent_job_id`, S2-таблицы (история S2: pgvector `vector(1536)` +
HNSW; действующая S2-amendment — `vector(768)`/HNSW 768 отдельной forward-миграцией
в S3) и nested-метрики `assistant`/`rag` в `GET /v1/admin/metrics`.

### S2 env и fake-режимы

```bash
export EMBEDDING_PROVIDER=fake        # fake (тесты/локально) | local (prod, S2-amendment e5-base; ONNX — реализация)
export FAKE_EMBEDDING_MODE=success    # success | error | slow | invalid_dimensions
export FAKE_ASSISTANT_MODE=success    # success | two_read_tools | read_then_write | clarify |
                                      # tool_error | loop_limit | timeout
export FAKE_TOOL_MODE=off             # off | error | timeout (+ FAKE_TOOL_NAME из allowlist)
export FAKE_RAG_MODE=success          # success | invalid_citation | no_answer | tool_error
```

Действующая конфигурация (S2-amendment 2026-12-18): production — локальная ONNX
`intfloat/multilingual-e5-base`, 768 измерений, `EMBEDDING_PROVIDER=local`
(не `openai`; ONNX — реализация провайдера); `OPENAI_API_KEY` для эмбеддингов не
требуется и не используется,
OpenAI embeddings не вызываются. Модель закреплена (revision/путь/checksum), доступна
в образе/детерминированном кэше без скачивания с Hugging Face в рантайме; readiness
проверяет загрузку/размерность 768/версию модели, а не ключ. E5: префиксы
`query:`/`passage:`, pooling/L2-нормализация, лимит 512 токенов, token-aware
chunking/truncation; имена переменных — `EMBEDDING_MODEL`, `EMBEDDING_MODEL_REVISION`,
`EMBEDDING_MODEL_PATH`, `EMBEDDING_MODEL_SHA256`, `EMBEDDING_DIMENSIONS=768`,
`EMBEDDING_MAX_TOKENS=512` и др. (полный контракт — `amendments/2026-12-18-rag-e5-base.md`
и `tz-sprint-03.md` §7). Fake-режимы и `EMBEDDING_PROVIDER=fake` запрещены в production
(readiness `503`, worker не стартует); в CI — `EMBEDDING_PROVIDER=fake` или `local`
(локальный e5-base/768) без реального OpenAI-ключа и без сетевых вызовов HF/OpenAI.

История S2 (не действующая конфигурация): OpenAI embeddings `text-embedding-3-large`,
1536 измерений, `EMBEDDING_PROVIDER=openai` и `OPENAI_API_KEY` только в VPS `.env`;
причина замены — с VPS `api.openai.com` → 403 `unsupported_country_region_territory`,
а readiness проверяла только конфигурацию. Миграция `vector(1536)` → `vector(768)`,
HNSW 768 и переиндексация существующих RAG-документов — в S3; применённые миграции не
редактируются; `chunk_id`/страницы/цитаты сохраняются.

RAG-файлы хранятся через порт объекта: в production обязателен приватный
S3/MinIO (`S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`,
`S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE=true`, `S3_PREFIX=rag/`); в тестах и
локально без `S3_ENDPOINT` используется in-memory реализация того же порта. Bucket не
публичный; ключи и объекты наружу не отдаются. `POST /v1/knowledge/documents` и
`.../versions` принимают `multipart/form-data` (`Idempotency-Key` обязателен).
OCR нет: скан/пустой текст даёт `failed` с `RAG_NO_TEXT`.

### S2-тесты и контракт

Команды те же (`pnpm test:unit`, `pnpm test:integration`), но для миграций S2 тестовая
БД должна поддерживать pgvector (CI: образ `pgvector/pgvector:pg16`). Интеграционные
файлы: `assistant-two-tools`, `assistant-clarify`, `assistant-tool-failure`,
`pending-action-lifecycle`, `jobs-create`, `jobs-revise-parent`, `rag-upload-index`,
`rag-reindex-idempotent`, `rag-isolation`, `rag-citations`, `assistant-rag`,
`assistant-rag-citation-required`, `assistant-tool-answer`,
`assistant-budget-loop-timeout`, `rag-prompt-injection`, `migrations-additive`,
`s1-regression`, `contract-drift`. Для `contract-drift` дополнительно выполняется
`pnpm contract:check` (детерминированная генерация OpenAPI → api-client и проверка
`git diff`); `pnpm contracts:generate` перегенерирует
`packages/contracts/openapi.json` и `packages/api-client/src/types.gen.ts`.
События S2 пишутся в `job_events` (assistant) и `rag_document_events` (RAG) без
сырых текстов документов/сообщений/промптов и без секретов;
`LLM_API_KEY`/S3-ключи/`TELEGRAM_BOT_TOKEN` в логи и ответы не попадают;
`OPENAI_API_KEY` для эмбеддингов не используется (S2-amendment).

## Текущий статус реализации

В workspace есть backend (`apps/api`), web (`apps/web`, React/Vite), mobile
(`apps/mobile`, Expo/React Native), общий контракт (`packages/contracts`),
сгенерированный клиент (`packages/api-client`), общие несекретные константы
(`packages/config`) и инфраструктура (`infra`). Web и mobile используют один
OpenAPI-контракт и один клиент. Backend Sprint 2 (помощник, pending actions, RAG,
S3/MinIO-порт, метрики) реализован и развёрнут (production на S2-контуре;
S1 принят условно). Sprint 3 (Day 33) — медиа-контур и мониторинг/наблюдатель — ревью
preview — OK; сценарии согласованы, preview-реализация разрешена. Разработчик/фронтенд
получают команду на preview; текущие тесты/lock и исправления `music_track_id`/
`Idempotency-Key`/`202` продолжаются. Действующая S2-amendment (e5-base/768, миграция
1536→768, переиндексация) входит в S3; текущий S2-код исторически использует OpenAI 1536.
VPS/домен/CI получены; для S3 нужны данные владельца (10–20 шаблонов и треков), секреты
Telegram-бота и локальная модель e5-base в образе/кэше.

## Рекомендация

Принят вариант B: видео-MVP + RAG, расписание и радар — следующие инкременты.
В MVP один триггер — пользовательский промпт. Автопубликация, озвучка и генеративное
видео — вне MVP. В MVP один профиль, второй — позже. Визуальный дизайн-код шаблонов — отдельный
артефакт. Логи — Must, агент-аналитик — позже; автоприменения нет.

## Ссылки

- Бизнес-анализ: [docs/business-analysis.md](docs/business-analysis.md)
- Бизнес-требования: [docs/business-requirements.md](docs/business-requirements.md)
- Анкета: [docs/product-questionnaire.md](docs/product-questionnaire.md)
- Use cases: [docs/use-cases.md](docs/use-cases.md)
- User stories: [docs/user-stories.md](docs/user-stories.md)
- Prompt design: [docs/prompt-design.md](docs/prompt-design.md)
- Template design: [docs/template-design.md](docs/template-design.md)
- Telegram export: [docs/telegram-template-export-analysis.md](docs/telegram-template-export-analysis.md)
- Week 7 logs/metrics: [docs/week7-logs-metrics-analysis.md](docs/week7-logs-metrics-analysis.md)
- Архитектура: [docs/architecture.md](docs/architecture.md)
- Демо: [docs/demo-scenario.md](docs/demo-scenario.md)
- Спринты: [learn/final-project/sprints/README.md](learn/final-project/sprints/README.md)
- Sprint 1: [learn/final-project/sprints/sprint-01-day31.md](learn/final-project/sprints/sprint-01-day31.md)
- Sprint 2: [learn/final-project/sprints/sprint-02-day32.md](learn/final-project/sprints/sprint-02-day32.md)
- Sprint 3: [learn/final-project/sprints/sprint-03-day33.md](learn/final-project/sprints/sprint-03-day33.md)
- ТЗ Sprint 3: [learn/final-project/tz-sprint-03.md](learn/final-project/tz-sprint-03.md)
- Сценарии Sprint 3: [learn/final-project/scenarios-sprint-03.md](learn/final-project/scenarios-sprint-03.md)
- ТЗ Sprint 3.5: [learn/final-project/tz-sprint-3.5.md](learn/final-project/tz-sprint-3.5.md)
- Сценарии Sprint 3.5: [learn/final-project/scenarios-sprint-3.5.md](learn/final-project/scenarios-sprint-3.5.md)
- План Sprint 3.5: [learn/final-project/sprints/sprint-03.5.md](learn/final-project/sprints/sprint-03.5.md)
- S2-amendment e5-base: [learn/final-project/amendments/2026-12-18-rag-e5-base.md](learn/final-project/amendments/2026-12-18-rag-e5-base.md)
- S3 preview draft-версии: [learn/final-project/amendments/2026-12-18-draft-preview.md](learn/final-project/amendments/2026-12-18-draft-preview.md)
- Границы: [learn/final-project/scope.md](learn/final-project/scope.md)
- Контур: [learn/contour.md](learn/contour.md)
- Статус: [learn/final-project/STATE.md](learn/final-project/STATE.md)
