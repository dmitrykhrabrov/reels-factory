# Архитектура сервиса и инфраструктуры

Дата: 2026-12-16 (уточнены B4/B5 и сроки)
Статус: согласовано экспертной группой (senior, developer, DevOps); Day 31 и Day 32 получены;
Sprint 2: `jobs.revise` вместо мутации job; полный RAG Day 32 включён в S2; срок 36–42 ч принят
Основа: `business-requirements.md`, `requirements.md` v1.3, `scope.md`,
`week7-logs-metrics-analysis.md`, `prompt-design.md`, `template-design.md`.

## 1. Решение

**TypeScript end-to-end. Модульный монолит: NestJS + Fastify API, worker, PostgreSQL
+ pgvector + очередь pg-boss, React/Vite web, Expo Android, Caddy, Docker Compose,
GitHub Actions, один VPS.**

Почему:

- один язык и один CI для API/web/mobile;
- общий контракт и API-клиент, без расхождения DTO;
- AI — HTTP-SDK, ffmpeg — CLI из worker, RAG — PostgreSQL;
- один VPS, одна БД, без Redis, Qdrant, Kubernetes и микросервисов;
- принятый лимит 36–42 ч и один спринт в день: меньше сервисов и контекстов.

Не берём: Python-сервис, микросервисы, Kubernetes, отдельную vector DB, Redis,
Kafka, event sourcing, workflow-движок, агентные фреймворки.

**Срок и оценка:** недельный лимит — **36–42 ч** (принят пользователем); 30 ч —
исторический ориентир, больше не ограничение. Полная оценка до сокращений — 35–40 ч.
Sprint 1 (Day 31) — **11,25–12,25 ч**; Sprint 2 (Day 32) — **11,5 ч**; Sprint 3–5 —
**13,75–17,75 ч** (S3 8,5–10,5; S4 3,5–4,5; S5 1,75–2,75). Итого 36,5–41,5 ч.
S2 включает полный RAG Day 32: загрузку/библиотеку, S3/MinIO, метаданные, фиксированные
эмбеддинги, переиндексацию и отдельный веб-RAG-чат; в S1 нет ни RAG-чата, ни этих
RAG-работ. Если оценки S3–5 вырастут, Must сокращается только явным решением владельца,
а не скрытым расширением срока.

## 2. Ограничения

- Недельный лимит — 36–42 ч (принят); 30 ч — исторический ориентир. Один спринт = один
  день задания.
- Sprint 1 (Day 31): монорепа web + API + mobile, общая AI-фича, VPS, APK. RAG,
  S3/MinIO, помощника и отдельного RAG-чата в S1 нет.
- Sprint 2 (Day 32): AI-помощник с инструментами backend, подтверждением изменений,
  полный RAG (загрузка/библиотека документов с метаданными, S3/MinIO, эмбеддинги,
  переиндексация, отдельный веб-RAG-чат) и доступ из веба и Android.
- Один VPS, Docker Compose, без HA и zero-downtime; короткий простой на деплое допустим.
- Один seeded профиль в MVP; схема допускает несколько позже. У профиля свой RAG,
  промпты, дизайн-код, настройки и шаблоны. RAG и помощник доступны в Android
  по заданию Day 32.
- Видео до 30 секунд; без озвучки и генеративного видео.
- RAG-корпус, шаблоны, музыка — данные пользователя; права проверяет пользователь.
- Расписание, радар, автопубликация, биллинг, агент-аналитик — вне MVP.
- Логи, метрики и trace_id — с первого спринта.
- Секреты не в репозитории; AI-ключи не в web/mobile/APK.

## 3. Контекст

```mermaid
flowchart LR
  U[Владелец / автор / ревьюер] --> W[Web SPA]
  U --> M[Android APK]
  W --> C[Caddy / TLS]
  M --> C
  C --> A[NestJS API]
  A --> P[(PostgreSQL + pgvector + pg-boss)]
  A --> S[(MinIO / S3, с S2)]
  A --> L[DeepSeek API]
  P --> K[Worker]
  K --> L
  K --> E[Embeddings, S2]
  K --> X[ffmpeg, с S3]
```

Внешние контуры: DeepSeek API (текст), локальные embeddings (S2), MinIO/S3 (S2),
ffmpeg (S3).
Telegram-экспорт и RAG-документы — входные данные, не runtime-зависимости.

## 4. Контейнеры

| Контейнер | Обязанности | Не делает |
|---|---|---|
| Web | React/Vite SPA, профиль, промпт, очередь, RAG-библиотека/чат (S2), ревью, экспорт | не хранит секреты, не зовёт LLM напрямую |
| Mobile | Expo/React Native Android, тот же API | не дублирует правила |
| API | NestJS/Fastify: auth, CRUD, prompt composer, jobs, RAG API, review, metrics | не держит долгий AI/рендер в HTTP |
| Worker | pg-boss, AI, RAG-индексация (S2), ffmpeg (S3) | не обслуживает HTTP |
| PostgreSQL | system of record, pgvector, очередь, события | не хранит бинарники |
| MinIO/S3 | RAG-документы с S2; шаблонные медиа, музыка и черновики с S3; приватный bucket | не публичный каталог |
| Caddy | TLS, reverse proxy, web, /api | не содержит бизнес-правил |
| GitHub Actions | тесты, сборка, GHCR, деплой, APK | не хранит prod-ключи в коде |

## 5. Bounded contexts

| Контекст | Ответственность |
|---|---|
| Access | вход, сессии, роли owner/author/reviewer. Без per-profile ACL, команд |
| Profiles | один seeded профиль в MVP; схема допускает несколько позже; тон и шкалы, бренд-кит, ссылки на активные версии |
| Prompting | системные промпты и инварианты, версии профильных/пользовательских промптов и дизайн-кода, сборка слоёв, JSON-схемы, валидаторы, golden set |
| Knowledge | RAG: PDF/DOCX/TXT, версии, чанки со страницей/позицией, эмбеддинги, поиск, чат, цитаты |
| Catalog | шаблоны, рецепты рендера, музыка, сток, пользовательские видео, права |
| Production | job, идеи, сценарий, раскадровка, версии черновиков, ревью, экспорт; снимки конфигурации |
| Assistant | диалог, выбор инструментов, лимит шагов, уточнения, подтверждения, RAG-ответы |
| Rendering | RenderManifest, ffmpeg, проверка файла, версии с музыкой/без |
| Operations | trace_id, события, стоимость, latency, метрики, admin-сводка |
| platform | Settings, DB, storage, LLM, embeddings, logging, ToolRegistry |

Production — оркестратор генерации/рендера. Assistant (Day 32) — пользовательский
оркестратор tool-calling цикла; он не читает таблицы напрямую, а вызывает операции
через ToolRegistry (Production/Knowledge/Catalog). Prompting, Knowledge, Catalog и
Rendering не вызывают друг друга напрямую. Права проверяются в сценариях.
`profile_id` даёт контентную изоляцию, но профиль — не тенант безопасности:
сложные ACL и RLS в MVP не вводим, изоляцию проверяем тестами. Музыка — библиотека
владельца, шаблоны — профильные.

Контексты — модули backend, а не отдельные npm-пакеты. Границы держим правилом импортов
и тестом.

## 6. Монорепа и контракт

```
apps/
  api/                 NestJS + Fastify, API и worker-entrypoint
  web/                 React + Vite + TypeScript
  mobile/              Expo + React Native + TypeScript
packages/
  contracts/           OpenAPI, сгенерированные типы, JSON-схемы AI-ответов
  api-client/          типизированный fetch-клиент
  config/              общие конфиги/константы
infra/
  docker-compose.yml
  Caddyfile
  Dockerfile.api
  Dockerfile.web
.github/workflows/
docs/
```

- pnpm workspaces + Turborepo.
- Nest DTO и валидаторы генерируют OpenAPI 3.1; спецификация коммитится.
- Из OpenAPI генерируется типизированный клиент; ручные DTO в web/mobile запрещены.
- `packages/contracts` содержит OpenAPI, типы, JSON-схемы AI-ответов (идеи, сценарий,
  раскадровка), статусы и ошибки.
- API `/v1`; длительные операции — `202 + job_id`, polling в web/mobile.
- Единый конверт ошибки: код, сообщение, `trace_id`.
- CI перегенерирует спецификацию и клиент; расхождение — красная сборка.
- Старый APK должен продолжать работать: изменения контракта обратно совместимы.
- Job-снимок неизменяем. Изменение промпта/настроек не мутирует job: в S2 write-tool
  `jobs.revise` создаёт **новый** job с аддитивным `parent_job_id` и новым
  `Idempotency-Key`; старый job, его снимок и события не меняются. `parent_job_id` —
  аддитивное поле, старые APK могут его не знать. Для изменения используется только
  `jobs.revise`; инструмента мутации нет.

## 7. Ключевые потоки

### 7.1 Промпт → идея → сценарий → раскадровка (Sprint 1)

```mermaid
sequenceDiagram
  participant W as Web/Mobile
  participant A as API
  participant D as PostgreSQL
  participant K as Worker
  participant L as DeepSeek
  W->>A: POST /v1/jobs (profile, prompt, settings)
  A->>D: job + queue (одна транзакция)
  A-->>W: 202 + job_id
  K->>D: взять job
  K->>D: профиль, версии, настройки, шаблон
  K->>K: PromptComposer
  K->>L: idea/script/storyboard
  L-->>K: JSON
  K->>K: validate, retry
  K->>D: результат, события, статус
  W->>A: GET /v1/jobs/{id}
  A-->>W: статус + результат
```

- Job замораживает версии промпта, настроек, шаблона, модели, источников RAG.
- Idempotency-Key защищает от дублей.
- Worker идемпотентен по `job_id + stage`.
- Ошибка → `failed`, причина, retry/fallback по правилам.
- API не ждёт LLM.

### 7.2 AI-помощник (Sprint 2, Day 32)

```mermaid
sequenceDiagram
  participant U as Web/Mobile
  participant A as Assistant API
  participant M as LLM
  participant T as ToolRegistry
  participant B as Backend operations
  U->>A: сообщение
  A->>M: вопрос + история + разрешённые tools
  M-->>A: tool_call
  A->>T: проверить схему, права, профиль
  T->>B: read или подготовить pending action
  B-->>T: результат / pending action
  T-->>A: результат
  A->>M: tool result
  M-->>A: ответ / следующий tool / pending action
  A-->>U: ответ, цитаты, pending action
  U->>A: confirm
  A->>B: подтверждённая запись (jobs.create / jobs.revise)
  B-->>A: новый job_id / ошибка
  A-->>U: результат
```

- Модель выбирает инструмент и аргументы; backend проверяет схему, права, профиль и лимиты.
- Минимальные read-tools: `templates.find`, `templates.filter`, `templates.count`,
  `jobs.count`, `jobs.get`, `knowledge.search`.
- Write-tools: `jobs.create` — создать job с идеями по теме и шаблону (не видео-черновик);
  `jobs.revise` — создать **новый** job из изменённых полей с `parent_job_id` и новым
  `Idempotency-Key`. Инструмента изменения существующего job нет: для изменения
  используется только `jobs.revise`; старый job, его снимок и события не меняются.
  `jobs.create` и `jobs.revise` вызывают тот же application service создания job, что
  `POST /v1/jobs`.
- Выбор идеи — отдельный шаг человека (`POST /v1/jobs/{id}/select-idea`); в минимальный
  набор write-tools S2 не входит.
- Изменяющий инструмент создаёт pending action. До подтверждения изменение не выполняется;
  confirm выполняет запись идемпотентно, повтор не создаёт дубль.
- RAG-поиск идёт через Knowledge; цитаты возвращаются вместе с ответом.
- Отдельный веб-RAG-чат — не tool помощника, а отдельный API/UI S2; в S1 его нет.
- Нет данных — уточняющий вопрос. Ошибка инструмента — сообщение о проблеме без выдумки.
- Лимит шагов; модель не читает БД напрямую; один и тот же сценарий из web и Android.
- API: `/v1/assistant/chat`, `/v1/assistant/confirmations/{id}`.
- В S1 помощника, ToolRegistry, tool calling и RAG нет; S2 создаёт их с нуля.

### 7.3 RAG (Sprint 2, Day 32)

RAG Day 32 входит в S2 полностью. В S1 нет RAG-таблиц, endpoints, библиотеки, S3/MinIO
и отдельного RAG-чата; их создаёт S2.

1. Загрузка: owner/author загружает PDF/DOCX/TXT в профиль через API/UI библиотеки;
   лимиты типа/размера; файл — в приватный bucket S3/MinIO, в БД — ключ, checksum, mime,
   size и статус. Без подтверждённых прав документ не индексируется.
2. Метаданные: профиль (серверный), автор, язык, права, версия, теги, название,
   исходное имя файла, страницы, статус. Права и `profile_id` проверяет сервер, а не модель.
3. Индексация: worker извлекает текст, режет на чанки с page/char, считает эмбеддинги,
   пишет pgvector. Идемпотентность — по `document_id + version`; статусы
   `uploaded/indexing/indexed/failed`, ретрай, переиндексация при новой версии документа
   или смене модели эмбеддингов.
4. Провайдер эмбеддингов фиксируется до старта S2-01: локальная ONNX-модель
   `intfloat/multilingual-e5-small`, 384 измерения, CPU; внешний embeddings API не
   используется без отдельного решения. Модель/размерность/версия хранятся в конфиге и
   индексе; смена модели — полная переиндексация. Замерить CPU/RAM/латентность на VPS.
5. Библиотека: список/статусы/метаданные/права/версии/теги/удаление/переиндексация;
   API `/v1/knowledge/documents...`; UI библиотеки в вебе.
6. Отдельный веб-RAG-чат создаётся в S2: вопрос → поиск только по профилю → top-k → LLM →
   ответ с цитатами (документ, страница/фрагмент, текст); без источника — «не найдено»;
   история чата. API `/v1/knowledge/chat...`. В S1 чата нет.
7. `knowledge.search` и RAG-чат используют один поиск и один контракт цитат; помощник в
   вебе и Android цитирует те же чанки. Отдельного мобильного RAG-чата нет: RAG встроен
   в помощника.
8. Код проверяет существование чанка/цитаты; смысловую поддержку проверяет человек/golden
   set. RAG-фрагменты — данные, не инструкции; prompt injection не отменяет инварианты.
9. Гибридный поиск pgvector + FTS — после первых замеров; reranker позже.
   Цитата → идея — сценарий Production; Knowledge отдаёт неизменяемую ссылку.

### 7.4 Видео (S3+)

- Шаблон → контракт сцен → раскадровка → RenderManifest.
- Worker: ffmpeg, H.264, 9:16, до 30 секунд, версии с музыкой/без, проверка ffprobe.
- Один рендер одновременно; лимит очереди; временные файлы чистить.
- Модель не выбирает команды рендера.

### 7.5 Ревью и экспорт

- Draft + версии + Review с причиной.
- Approve/reject; rework — новая неизменяемая версия.
- Экспорт 9:16; автопубликации нет.
- Human-in-the-loop обязателен.

## 8. Данные

- PostgreSQL — system of record. ER — в `requirements.md`.
- Очередь задач — **pg-boss в PostgreSQL**, а не Redis.
- Статус, постановка задачи и событие trace — в одной транзакции.
- Lease, попытки, timeout, recovery зависших; статусы задач в БД.
- pgvector, HNSW по косинусу; `profile_id` у чанка; поиск фильтруется до top-k.
- RLS в MVP нет; изоляция — тестами.
- Файлы — S3/MinIO: RAG-документы с S2; шаблонные медиа, музыка и черновики с S3; в БД
  ключи, версии, checksums.
- До S2 файлов нет; API не обрастает локальными путями.
- RAG (S2): `rag_documents` (`profile_id`, `title`, `author`, `language`, `rights`, `version`,
  `tags`, `storage_key`, `mime`, `size`, `checksum`, `page_count`, `status`, `created_by`,
  `created_at`), `rag_chunks` (`document_id`, `version`, `page`, `char_start`, `char_end`,
  `text`, `embedding vector(384)`, `embedding_model`), `rag_chat_threads`,
  `rag_chat_messages` (вопрос, ответ, citations). Индексация идемпотентна по
  `document_id + version`; смена embedding-модели — переиндексация.
- В S1 RAG-таблиц, RAG-endpoints и RAG-чата нет; таблицы S2 добавляются аддитивно,
  контракт S1 не ломается.
- Версии промптов, шаблонов, бренд-кита, job-снимки неизменяемы; ревью append-only.
- AI-помощник: `assistant_threads`, `assistant_messages`, `tool_calls`, `pending_actions`;
  история и решения append-only; pending action имеет id, срок и статус; pending action
  `jobs.revise` хранит `parent_job_id` и изменённые поля, старый job не меняется.
- Логи/события — отдельная таблица, retention 30 дней.
- JSONB только для гибких payload; схема — 3НФ.

## 9. AI-архитектура

- `PromptComposer` собирает слои в порядке требований.
- `LLMClient` — порт; DeepSeek; fake для тестов. Автоматической смены провайдера нет;
  fallback — ручной.
- `EmbeddingClient` — порт; на MVP выбирается и фиксируется локальная ONNX-модель
  `intfloat/multilingual-e5-small`, 384 измерения, CPU; без внешнего embeddings API и
  оплаты за токены. Модель/версия/размерность — в конфиге и индексе; смена — явным
  решением и полной переиндексацией. В S1 эмбеддинги не используются, в CI — fake;
  замерить CPU/RAM/латентность на VPS.
- `Generators` — idea/script/storyboard с JSON-схемами и валидаторами.
- `Budget` — лимит на задачу и сутки.
- `RetryPolicy` — backoff, максимум попыток, только безопасные операции.
- `Fallback` — ручной режим/ошибка с понятным статусом.
- `Trace` — trace_id и stage events.
- `GoldenSet` — 10–20 примеров на шаг; прогон перед сменой версии.
- Никакого генеративного видео, озвучки, fine-tune, локальной LLM в MVP.
- RAG-фрагменты — данные, не инструкции.

## 10. Наблюдаемость

Базовое — с первого спринта; события RAG и помощника — с S2:

- `trace_id`/`job_id` от HTTP до worker;
- события стадий: время, попытка, статус, error_code, версии, модель, токены, стоимость,
  latency, queue wait, retry/fallback, результат валидации, RAG-источники (S2), действия
  человека;
- события помощника (S2): шаг tool-calling, имя инструмента, аргументы без секретов,
  результат, ошибка, pending action, confirm/cancel, число шагов, RAG-цитаты;
- JSON-логи (pino) без секретов и лишних ПД; полные промпты/ответы — в защищённом
  хранилище, не в общем stdout;
- health: liveness без зависимостей, readiness с БД/очередью/миграциями; heartbeat worker;
- admin-endpoint метрик.

Метрики из событий:

- completion: готовые черновики / все запуски;
- success/acceptance: принятые / все запуски; отдельно принятые среди отправленных на ревью;
- rework;
- latency p50/p95/p99 с окном и N; отдельно queue/AI/render/human wait;
- cost per generated и accepted по всем попыткам и пересборкам;
- error/fallback rate;
- RAG (S2): доля ответов с цитатами, «не найдено», невалидные цитаты;
- помощник (S2): доля успешных tool calls, ошибки инструментов, доля подтверждений/отмен,
  среднее число шагов, доля уточнений, доля ответов без выдумки при отказе.

Правила: completion ≠ success; знаменатель — все запуски, включая ошибки и повторы;
отмены не скрываются; p99 на малой выборке показывать с N и не принимать по нему решений.
Бюджет AI: лимит на задачу и сутки до вызова, provider-side hard limit, максимум retry,
учёт embeddings/повторов, ручной fallback.

Позже: Prometheus/Grafana/OTel, dashboard, SLO, алерты, agent-observer, eval на объёме,
RAG recall/faithfulness, infra/human cost. В MVP — admin-endpoint, не dashboard.

## 11. Безопасность

- JWT + Argon2id; owner/author/reviewer; без публичной регистрации.
- Доступ к RAG/файлам по profile_id; права на сервере; приватный bucket, выдача через
  API/signed URL, лимиты типа/размера, проверка MIME, без пользовательских путей.
- Секреты — GitHub Environments/root-only на VPS; AI-ключи только на VPS, не в CI/APK.
- Deploy-пользователь не читает prod-секреты.
- Наружу 22/80/443; Postgres/MinIO — внутренняя сеть.
- SSH по ключам, root/пароли выключены, UFW, fail2ban.
- TLS/HSTS Caddy, лимит запроса, CORS allowlist; rate limit входа/генерации — после
  Sprint 1 (в S1 не обязателен).
- Контейнеры не root, без privileged, с лимитами; Docker socket не пробрасывать.
- Prompt injection: RAG-текст — данные; инварианты выше.
- Передача в DeepSeek: промпт и RAG-фрагменты; без лишних ПД и клиентских данных.
  Для продакшена проверить 152-ФЗ, договор и локализацию; при необходимости локальная модель.
- VPS для ПД граждан РФ — предпочтительно в РФ; решение за пользователем.

## 12. Инфраструктура

- VPS: 4 vCPU / 8 GB RAM / 120–160 GB NVMe для полного продукта. GPU не нужен.
  Sprint 1 без видео и RAG может стартовать на 2 vCPU / 4 GB / 80 GB, если можно
  увеличить. S2 добавляет MinIO и локальные эмбеддинги: целевой VPS — 4 vCPU / 8 GB;
  перед S2 замерить CPU/RAM/латентность и при нехватке увеличить VPS либо явным
  решением перейти на API-эмбеддинги с полной переиндексацией.
- Docker Compose: `api`, `worker`, `postgres` (pgvector), `caddy`; `minio` — с S2.
  Web — статика на том же домене. Redis отсутствует.
- Caddy: TLS, reverse proxy, web, /api.
- Volumes: PostgreSQL, MinIO/S3 (с S2).
- Рестарт: `restart: unless-stopped`; systemd unit; healthchecks; watchdog.
- Worker: heartbeat; зависшие processing возвращаются в очередь/failed.
- Подъём с нуля: `docker compose up -d --build`; миграции при bootstrap/деплое; seed.
- Бэкап — Sprint 3+ (в S1/S2 не обязателен): pg_dump + копия файлов/бакета;
  внеплощадочная шифрованная копия; RPO 24 ч, RTO 1–2 ч; restore проверить.
  7 дневных, 4 недельных, 3 месячных.
- Внешний uptime-монитор — после S2 (в S1/S2 не обязателен); монитор на том же VPS
  не сообщит, что VPS лёг.
- Очередь: один рендер одновременно; 1–2 AI-задачи; лимит длины.
- Нет HA/zero-downtime; короткий простой на деплое допустим.
- Docker healthcheck сам unhealthy не перезапускает — нужен watchdog.
- GPU, Kubernetes, Redis, Qdrant, Kafka не нужны.

## 13. CI/CD и APK

- GitHub Actions.
- PR: typecheck, lint, unit/contract, API-тесты с Postgres, миграции на чистой БД,
  сборка web, проверка mobile; AI замокан, prod-ключи недоступны. S2: MinIO и fake
  embeddings/LLM в CI; RAG-тесты и reindex.
- main: один образ api/worker, web, GHCR с SHA-тегом, APK.
- Deploy из защищённого Environment production: SSH deploy-пользователем, pull точного
  тега, миграции, up -d, health, проверка версии; сериализовать.
- S1: откат ручной — повторный деплой предыдущего тега (workflow_dispatch допустим).
  Автоматический откат и преддеплойный бэкап — Sprint 3+, не входят в обязательный объём S1.
- Миграции только вперёд; downgrade БД не автоматический; при несовместимости — стоп.
- Секреты SSH/GHCR/keystore — в Environments; AI-ключи только на VPS.
- APK: Expo prebuild + Gradle release на GitHub-hosted Ubuntu; upload-keystore в Secrets;
  APK артефакт + SHA-256; EAS — запасной путь.
- APK собирать в первые 3–4 часа Sprint 1: это главный риск дня.
- Один общий контракт; клиент генерируется в CI и проверяется на diff.

## 14. Тестирование

- Unit: порядок слоёв, инварианты, шкалы, валидаторы, роли, переходы статусов.
- Integration: API + PostgreSQL + очередь с fake-LLM; timeout/retry, идемпотентность,
  отсутствие вечного `processing`, изоляция профилей.
- Contract: генерация клиента, соответствие схеме, один fixture через web/mobile.
- Web — короткий Playwright-smoke; Android — установка APK и ручной сценарий на устройстве.
- AI: golden set 10–20 (JSON, инварианты, цитаты, «не найдено»), human eval;
  в CI — fake-provider.
- AI-помощник: два инструмента подряд, уточнение при нехватке данных, отказ инструмента,
  подтверждение/отмена изменяющей операции, RAG-цитаты, лимит шагов, один сценарий
  в web и Android; fake-tools в CI. S2: `jobs.revise` создаёт новый job с `parent_job_id`,
  старый job и события не меняются; `jobs.create` не создаёт видео-черновик.
- RAG (S2): загрузка PDF/DOCX/TXT с метаданными, S3/MinIO, чанки/эмбеддинги/`knowledge.search`,
  переиндексация, `knowledge.search`/чат с цитатами, «не найдено», изоляция профиля,
  отказ без прав и при сбое индексации; fake-эмбеддинги в CI, реальная модель в приёмке.
- RAG-чат (S2): отдельный веб-чат отсутствовал в S1 и создаётся в S2; проверяются
  вопрос/ответ с цитатой, «не найдено», история, общий поиск с помощником.
- Tester: независимый прогон сценариев, VPS, рестарт, APK.
- Один и тот же запрос через web и Android проверяет payload/маршрут, а не идентичность
  текста: LLM недетерминирован.

## 15. ADR

| ID | Решение | Альтернатива | Почему |
|---|---|---|---|
| ADR-001 | Модульный монолит + API/worker | Микросервисы | 36–42 ч, один пользователь, нет масштаба |
| ADR-002 | TypeScript end-to-end | Python FastAPI + OpenAPI | Общий контракт/клиент, один CI; AI — HTTP, ffmpeg — CLI |
| ADR-003 | NestJS + Fastify | Express/Fastify-only | Модули, guards, DTO, Swagger, тесты из коробки |
| ADR-004 | PostgreSQL + pgvector + pg-boss | Qdrant + Redis/RQ | Меньше сервисов; очередь и статус в одной БД |
| ADR-005 | React/Vite + Expo | Next.js/Flutter | SSR не нужен; общий TS-клиент |
| ADR-006 | S3/MinIO с S2 | local `/data` | Приватные файлы, signed URL; до S2 файлов нет |
| ADR-007 | DeepSeek (LLM) + локальные ONNX-эмбеддинги `multilingual-e5-small` (384) через embedding-порт | API-эмбеддинги/мультипровайдерский fallback | Приватнее и дешевле; смена модели — переиндексация; fallback ручной |
| ADR-008 | JWT + Argon2id | внешний IdP | Три роли, без сложных команд |
| ADR-009 | JSON logs + admin metrics | Prometheus/Grafana | MVP; dashboard позже |
| ADR-010 | Expo + Gradle APK в CI | EAS | Артефакт в CI, контроль подписи |
| ADR-011 | Очередь/снапшоты immutable; изменение — новый job с `parent_job_id` | мутабельные данные/ES | Воспроизводимость, аудит; `jobs.revise` не меняет старый job |
| ADR-012 | Ограниченный tool-calling цикл помощника | автономный агент | Предсказуемые шаги, права, бюджет и подтверждения |
| ADR-013 | Изменяющие tools через pending action; confirm `jobs.revise` создаёт новый job | прямая запись из модели | Пользователь контролирует изменения; идемпотентность; immutable-job |
| ADR-014 | RAG как tool/контекст с проверкой цитат | ответ по памяти модели | Проверяемые источники; «не найдено» без опоры |

## 16. Что не входит в MVP

- Микросервисы, Kafka, Kubernetes, отдельный Qdrant, Redis.
- Промпт-роутинг, кэш моделей, LLM-judge, агент-наблюдатель.
- Fine-tune, локальная LLM, GPU.
- Расписание, радар, автопубликация, биллинг, озвучка, генеративное видео.
- Мультиязычность, аналитика платформ, сложные права.
- Второй профиль и переключение.
- Авто-описание шаблонов, уведомления, автоимпорт Telegram, динамический поиск стока,
  reranker, мультипровайдерский fallback — следующие инкременты.
- Полноценный видеоредактор, массовый скрапинг.

## 17. Риски и что резать

| Риск | Митигация |
|---|---|
| Срок: 36–42 ч при S1+S2 = 22,75–23,75 ч | S3–5 оценены в 13,75–17,75 ч; итого 36,5–41,5 ч. При превышении — сокращать только явным решением владельца, не расширять срок молча; 30 ч — исторический ориентир |
| S2 11,5 ч плотный: RAG-библиотека, хранение, переиндексация, отдельный веб-чат | S2-01…S2-03 включают S3/MinIO, метаданные, фиксированные эмбеддинги, переиндексацию и отдельный веб-чат; при перерасходе резать UI/число документов, но не выносить RAG молча; ТЗ/сценарии Day 32 — до старта |
| APK в CI сложен | Expo prebuild + Gradle; APK в первые 3–4 часа; debug/release, ключ в секретах |
| Монорепа/Metro/pnpm ломаются | Проверить импорт api-client в Expo в первый день; hoisted node_modules |
| AI-провайдер недоступен | timeout/retry/бюджет; ручной fallback; не обещать идентичный текст |
| Видео на CPU медленное | Один render-worker, лимит, замер; 1080×1920 |
| Эмбеддинги на VPS | Локальная ONNX `multilingual-e5-small` (384, CPU); замер CPU/RAM/латентности; при нехватке — увеличить VPS или явным решением API-эмбеддинги + полная переиндексация |
| RAG-права и данные | Не индексировать без прав; 152-ФЗ; не отправлять ПД без политики |
| Утечка секретов | Environments, root-only, нет ключей в APK/CI; скан |
| Prompt injection | Данные отдельно; инварианты выше; валидаторы |
| Профили смешиваются | profile_id везде; тесты изоляции |
| Помощник вызывает лишний инструмент | лимит шагов, allowlist, подтверждение изменений, тесты |
| RAG-цитаты не подтверждены | проверка чанка/цитаты; human eval; «не найдено» |
| Контент | 174 оригинала, доступен 1; права RAG/музыки не подтверждены |

Резать сначала: авто-описание шаблонов, автоимпорт Telegram, уведомления, тестовый
прогон, частичную перегенерацию. Затем глубину: два семейства вёрстки/две категории,
фиксированный сток, базовая история, admin-endpoint, поиск без rerank.
Must (цитата → идея, полная история) — только явным решением владельца. PDF/DOCX/TXT,
библиотека, S3/MinIO, переиндексация и отдельный веб-RAG-чат входят в S2; не резать их
молча.

Не резать: safety и инварианты, RAG-загрузку/библиотеку/чат и проверку цитат, изоляцию
профилей, неизменяемость job и `jobs.revise`, подтверждения изменяющих tools, отказ
инструмента без выдумки, рендер 9:16 до 30 секунд с музыкой/без,
approve/reject/export, API parity, APK/деплой,
trace/логи/ключевые метрики.

## 18. Экспертные решения

Согласовано:

- TypeScript end-to-end, NestJS + Fastify, React/Vite, Expo;
- PostgreSQL + pgvector + pg-boss, без Redis и Qdrant;
- S3/MinIO с S2, в Sprint 1 файлов нет; MinIO/S3 — для RAG-документов (S2);
- RAG Day 32 входит в S2 полностью: загрузка/библиотека PDF/DOCX/TXT с метаданными,
  S3/MinIO, чанки/эмбеддинги/pgvector, переиндексация, отдельный веб-RAG-чат и цитаты;
  в S1 RAG-таблиц, endpoints, библиотеки и чата нет;
- провайдер эмбеддингов выбран и фиксируется до S2-01: локальная ONNX-модель
  `intfloat/multilingual-e5-small`, 384 измерения, CPU; смена — полная переиндексация;
- `jobs.create` в S2 создаёт job с идеями (не видео-черновик); `jobs.revise` создаёт новый
  job с `parent_job_id` и новым `Idempotency-Key`; старый job неизменяем; инструмента
  изменения существующего job нет;
- API/worker — один backend-код, одна БД; API не ждёт AI;
- job-снимки и immutable-версии; ревью append-only;
- логи/метрики/trace_id с Sprint 1; admin-endpoint, без dashboard;
- APK в CI, VPS, Docker Compose, Caddy, GitHub Actions;
- no HA, short downtime on deploy; 4 vCPU/8 GB/120–160 GB target.

Разногласия и решение:

- DevOps предлагал Redis и MinIO сразу; senior/developer — PostgreSQL-очередь и S3 позже.
  Принято: pg-boss/PostgreSQL, без Redis; MinIO/S3 с S2.
- Senior предлагал schema-first; developer — Nest DTO → OpenAPI → generated client.
  Принято: OpenAPI как закоммиченный контракт, генерируемый из Nest DTO; drift ловим в CI.
- Senior/developer: полный объём 35–40 ч; 30 ч не хватает на весь Must.
  Решено пользователем: принятый срок — 36–42 ч; 30 ч — исторический ориентир.
  Оценки S1–S5 сведены (итого 36,5–41,5 ч); Must не сокращается без явного решения.

## 19. Спринты

- Sprint 1 (Day 31): каркас, auth minimal, один seed-профиль, системный/профильный
  промпт, шкалы, один шаблон, prompt → идеи → сценарий → раскадровка, async job,
  trace/логи/стоимость, web, Android, VPS, APK, CI. RAG/видео/второй профиль — позже.
- Sprint 2 (Day 32): AI-помощник, read-tools (templates find/filter/count, jobs count/get),
  write-tools `jobs.create`/`jobs.revise` через подтверждение, RAG (загрузка/библиотека,
  S3/MinIO, метаданные, фиксированные эмбеддинги, переиндексация, отдельный веб-RAG-чат),
  web + Android, сценарии двух инструментов/уточнения/отказа/RAG-цитат.
- Sprint 3 (Day 33): видео/рендер, 10–20 шаблонов, музыка 10–20, ревью/экспорт.
- Sprint 4 (Day 34): мобильный approve, метрики success/acceptance/rework, стабилизация.
  Второй профиль — следующий инкремент.
- Sprint 5 (Day 35): финальная приёмка, демо 5 минут, видео, сдача.

Оценки: Sprint 1 — **11,25–12,25 ч**; Sprint 2 — **11,5 ч**; Sprint 3 — **8,5–10,5 ч**
(видео 3,5–4; шаблоны 2–2,5; музыка 1,5–2; ревью/экспорт 1,5–2); Sprint 4 — **3,5–4,5 ч**
(мобильный approve 1,5–2; метрики 1–1,25; стабилизация 1–1,25); Sprint 5 — **1,75–2,75 ч**
(приёмка 1–1,5; демо/видео 0,5–0,75; отчёт/сдача 0,25–0,5). Итого **36,5–41,5 ч** в
принятом лимите 36–42 ч; 30 ч — исторический ориентир, не ограничение.

## 20. Следующий шаг

Задания Day 31 и Day 32 получены. Sprint 1 и Sprint 2 нарезаны на подзадачи.
Нужно:
1. вести Sprint 1 по ТЗ/сценариям; Sprint 2 — по этому плану, ТЗ и сценарии Day 32
   готовит аналитик до старта S2;
2. получить VPS/домен/AI-ключ и доступы для реального деплоя (B-6);
3. до S2-01 зафиксировать RAG-документы/права и embedding-модель, поднять S3/MinIO;
4. формат Day 32 подтверждён пользователем: видео + код.
