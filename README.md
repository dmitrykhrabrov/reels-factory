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
Получены Day 31 и Day 32. Day 32 добавляет AI-помощника с инструментами, подтверждениями
и RAG; по нему RAG и помощник возвращаются в мобильное приложение. Второй профиль
остаётся сокращённым. Принятый лимит — 36–42 ч; 30 ч — исторический ориентир.
Sprint 1 — 11,25–12,25 ч, Sprint 2 — 11,5 ч; Sprint 3–5 — 13,75–17,75 ч; итого
36,5–41,5 ч. Sprint 2 включает полный RAG Day 32; в Sprint 1 RAG и отдельного
RAG-чата нет.
Режим: один спринт = один день задания. Sprint 1 — Day 31, Sprint 2 — Day 32.
Sprint 1 стартует; ТЗ считается утверждённым; роли запускаются субагентами.
Каркас вне ролевого контура откачен. Мобильный RAG подтверждён; формат Day 32 —
видео + код. Нужны доступы (VPS/домен/AI-ключ) для реального деплоя.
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
                                    # invalid_json | invariant_violation | timeout | slow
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

## Sprint 2: помощник, pending actions и RAG (backend)

Backend Sprint 2 реализован в `apps/api`: ровно 8 tools (`templates.find/filter/count`,
`jobs.count/get`, `knowledge.search`, `jobs.create/revise`), синхронный помощник
`POST /v1/assistant/chat` (≤5 шагов, ≤1 write, дедлайн 25 с), pending actions
`POST /v1/assistant/confirmations/{id}` (TTL 600 с, confirm/cancel, state machine
`pending|confirmed|cancelled|expired|failed`), RAG-библиотека
`/v1/knowledge/documents...` (загрузка PDF/DOCX/TXT, версии, метаданные/права/теги,
архив, переиндексация) и отдельный RAG-чат `/v1/knowledge/chat`. Списки своих
диалогов — `GET /v1/assistant/threads` и `GET /v1/knowledge/chat/threads`
(`updated_at DESC`, курсор, preview первого сообщения; только свой пользователь и
профиль). Управление библиотекой — только `owner`; `author` читает метаданные,
ищет, цитирует и пользуется чатом/помощником. S1 endpoints/поля/события сохранены;
добавлены nullable `parent_job_id`, S2-таблицы (pgvector `vector(1536)` + HNSW) и
nested-метрики `assistant`/`rag` в `GET /v1/admin/metrics`.

### S2 env и fake-режимы

```bash
export EMBEDDING_PROVIDER=fake        # fake (тесты/локально) | openai (prod, только VPS .env)
export FAKE_EMBEDDING_MODE=success    # success | error | slow | invalid_dimensions
export FAKE_ASSISTANT_MODE=success    # success | two_read_tools | read_then_write | clarify |
                                      # tool_error | loop_limit | timeout
export FAKE_TOOL_MODE=off             # off | error | timeout (+ FAKE_TOOL_NAME из allowlist)
export FAKE_RAG_MODE=success          # success | invalid_citation | no_answer | tool_error
```

`EMBEDDING_PROVIDER=openai` требует `OPENAI_API_KEY` только в env/VPS `.env`; ключ не
попадает в CI/APK/web/репозиторий/логи. В CI используются fake-эмбеддинги, тесты не
требуют реального ключа. Fake-режимы и `EMBEDDING_PROVIDER=fake` запрещены в
production (readiness `503`, worker не стартует). Модель эмбеддингов фиксирована:
`text-embedding-3-large`, 1536 измерений; иная размерность — ошибка конфигурации.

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
`OPENAI_API_KEY`/`LLM_API_KEY`/S3-ключи в логи и ответы не попадают.

## Текущий статус реализации

В workspace есть backend (`apps/api`), web (`apps/web`, React/Vite), mobile
(`apps/mobile`, Expo/React Native), общий контракт (`packages/contracts`),
сгенерированный клиент (`packages/api-client`), общие несекретные константы
(`packages/config`) и инфраструктура (`infra`). Web и mobile используют один
OpenAPI-контракт и один клиент. Backend Sprint 2 (помощник, pending actions, RAG,
S3/MinIO-порт, метрики) готов; web/mobile UI и инфраструктура S2 — отдельные роли.
Для реального деплоя нужны VPS/домен/AI-ключ и приватный bucket S3/MinIO; видео,
ревью/экспорт — Sprint 3 и позже.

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
- Границы: [learn/final-project/scope.md](learn/final-project/scope.md)
- Контур: [learn/contour.md](learn/contour.md)
- Статус: [learn/final-project/STATE.md](learn/final-project/STATE.md)
