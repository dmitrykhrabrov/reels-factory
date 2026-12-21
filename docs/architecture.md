# Архитектура сервиса и инфраструктуры

Дата: 2026-12-16 (Sprint 2); 2026-12-18 (Sprint 3 + S2-amendment e5-base +
preview draft-версии до approve; Sprint 3.5 — Remotion/визуал)
Статус: Sprint 1 согласован экспертной группой (senior, developer, DevOps); Sprint 2
уточнён под S3/MinIO и 152-ФЗ; Sprint 3 — оба контура по решению пользователя
2026-12-18, S1/S2-архитектура не переписывается. **S2-amendment 2026-12-18:** production
embeddings — локальная ONNX `intfloat/multilingual-e5-base`, 768; OpenAI embeddings
(`text-embedding-3-large`, 1536) больше не используются; см.
`learn/final-project/amendments/2026-12-18-rag-e5-base.md`, ADR-022, ADR-007 (в части
embeddings — superseded). S2-история сохраняется.
Sprint 2: `jobs.revise` вместо мутации job; полный RAG Day 32 включён в S2.
Sprint 3 (Day 33): Prometheus + Grafana + отдельный сервис observer на том же VPS,
read-only monitoring API, внутренний audit-endpoint, отчёты/алерты; медиа-контур
(ffmpeg/шаблоны/музыка/ревью/экспорт); ADR-009 обновлён, добавлены ADR-016…ADR-022;
подробно — §21. Решение 2026-12-18: read-only preview draft-версии до approve,
скачивание/экспорт — только после approve (`amendments/2026-12-18-draft-preview.md`);
ревью preview — OK; сценарии согласованы, preview-реализация разрешена.
S4/S5 не начинаются; мобильный approve и финальная приёмка не входят в S3.
**Sprint 3.5 (2026-12-18):** 4 типа Remotion (`photo_slideshow`, `meme_caption`,
`author_intro_memes`, `quote_card`), нормативный дизайн-код, фиксированные медиа
шаблонов, интеграция в render/job/RenderManifest и preview/export; **ADR-023**
заменяет рендер-часть ADR-018 (Remotion + Chromium в worker; ffmpeg — кодирование/
аудио/транскод); ADR-018/история не переписываются; S1–S3 критерии/контракты не
переоткрываются; подробно — §22 v1.3 (2026-12-18). Q-S35-1=B (каталог 4 типов; legacy не поддерживается),
Q-S35-2=A (новый короткий demo), Q-S35-3=A (минимальный owner-контур), Q-S35-4=B,
Q-S35-5, Q-S35-6; MVP-правило 2026-12-18: legacy/обратная совместимость S3.5 не
требуется; B-S35-v1.2-1=A (шаблон/версия фиксируются при создании job), B-S35-v1.2-2
(legacy-требования отменены); Q-B10 открыт.
**Post-test v1.5 (2026-12-19, ADR-024):** S2-помощник/RAG не «неизменны»: единый чат
(F-15), per-user style (F-16), ProfilePanel скрыт (F-17), F-08 script-first/backend
mapping, F-09/F-12 design-code.v2 (B), F-14 diagnostics; S1–S3 критерии не
переписываются; синхронизация S2 — §23/ADR-024; сценарии v1.5 согласованы (основание:
решение владельца о полном делегировании design-code/эталонов 2026-12-20).
Основа: `business-requirements.md`, `requirements.md` v1.3 + S3-дополнение + §14
(Sprint 3.5 v1.3), `scope.md`,
`week7-logs-metrics-analysis.md`, `prompt-design.md`, `template-design.md`,
`tz-sprint-03.md`, `sprint-03-day33.md`, `tz-sprint-3.5.md`, `sprint-03.5.md`,
`remotion-template-types.md`.

## 1. Решение

**TypeScript end-to-end. Модульный монолит: NestJS + Fastify API, worker, PostgreSQL
+ pgvector + очередь pg-boss, React/Vite web, Expo Android, Caddy, Docker Compose,
GitHub Actions, один VPS.**

Почему:

- один язык и один CI для API/web/mobile;
- общий контракт и API-клиент, без расхождения DTO;
- AI — HTTP-SDK, ffmpeg — CLI из worker, RAG — PostgreSQL;
- один VPS, одна БД, без Redis, Qdrant, Kubernetes и микросервисов;
- принятый лимит до 49 ч (S3, решение 2026-12-18; ранее 36–42 ч) и один спринт в день:
  меньше сервисов и контекстов.

Не берём: Python-сервис, микросервисы, Kubernetes, отдельную vector DB, Redis,
Kafka, event sourcing, workflow-движок, агентные фреймворки.

**Срок и оценка:** недельный лимит — **до 49 ч** (решение пользователя 2026-12-18,
Q-S3-3; ранее принятый лимит 36–42 ч заменён явно); 30 ч — исторический ориентир,
больше не ограничение. Полная оценка до сокращений — 35–40 ч.
Sprint 1 (Day 31) — **11,25–12,25 ч**; Sprint 2 (Day 32) — **11,5 ч**; Sprint 3 (Day 33,
оба контура по решению пользователя 2026-12-18) — **14–18 ч** (медиа 8,5–10,5;
мониторинг/агент 4,5–6,0; S2-amendment e5-base/768 1,0–1,5); Sprint 4 — 3,5–4,5 ч;
Sprint 5 — 1,75–2,75 ч. Итого
**42–49 ч** в пределах лимита до 49 ч; S4/S5 не переоткрываются и не сокращаются;
Must не сокращается (Q-S3-3).
S2 включает полный RAG Day 32: загрузку/библиотеку, S3/MinIO, метаданные, фиксированные
эмбеддинги, переиндексацию и отдельный веб-RAG-чат; в S1 нет ни RAG-чата, ни этих
RAG-работ.

## 2. Ограничения

- Недельный лимит — до 49 ч (S3, решение 2026-12-18; ранее 36–42 ч); 30 ч — исторический
  ориентир. Один спринт = один день задания.
- Sprint 1 (Day 31): монорепа web + API + mobile, общая AI-фича, VPS, APK. RAG,
  S3/MinIO, помощника и отдельного RAG-чата в S1 нет.
- Sprint 2 (Day 32): AI-помощник с инструментами backend, подтверждением изменений,
  полный RAG (загрузка/библиотека документов с метаданными, S3/MinIO, pgvector,
  переиндексация, отдельный веб-RAG-чат) и доступ из веба и Android. Embeddings — по
  S2-amendment 2026-12-18: локальная ONNX e5-base/768 (OpenAI 1536 — историческое
  решение S2); RAG-фрагменты уходят в текущий LLM (DeepSeek) на ответ; 152-ФЗ: без
  персональных данных, только документы с подтверждёнными правами.
- Один VPS, Docker Compose, без HA и zero-downtime; короткий простой на деплое допустим.
- Один seeded профиль в MVP; схема допускает несколько позже. У профиля свой RAG,
  промпты, дизайн-код, настройки и шаблоны. RAG и помощник доступны в Android
  по заданию Day 32.
- Видео до 30 секунд; без озвучки и генеративного видео.
- RAG-корпус, шаблоны, музыка — данные пользователя; права проверяет пользователь.
- Расписание, радар, автопубликация, биллинг, агент-аналитик — вне MVP.
- Sprint 3 (Day 33): оба контура — медиа (видео/рендер, 10–20 шаблонов, музыка 10–20,
  ревью/экспорт) и мониторинг/агент-наблюдатель (Prometheus + Grafana на том же VPS,
  per-request метрики, read-only API, отчёты/алерты, проверка поломкой). S4/S5 и
  мобильный approve не входят; S1/S2 не переоткрываются; агент-наблюдатель — read-only,
  не агент-аналитик промптов, без автоприменения.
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
  K --> E[Локальные ONNX e5-base, 768 (S2-amendment)]
  K --> X[ffmpeg, с S3]
```

Внешние контуры: DeepSeek API (текст/assistant/чат), MinIO/S3 (S2), ffmpeg (S3);
локальные embeddings e5-base/768 — внутри API/worker (OpenAI Embeddings API больше не
используется, S2-amendment).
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
| Access | вход, сессии, роли owner/author; `reviewer` не активируется в S3 (ревью — owner; S1/S2-контракты не переписываются). Без per-profile ACL, команд |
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
владельца, шаблоны — профильные. Управление RAG-библиотекой (загрузка, новые версии,
метаданные/права, теги, переиндексация, архив, скачивание файла) — только владелец
(решение пользователя; `requirements.md` §9, `prompt-design.md` §4.2, UC-08); автор
использует поиск/чат/цитаты и читает метаданные; управление для автора запрещено (403).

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

- Job замораживает версии промпта, настроек, шаблона, модели; источники RAG — с S2 (в S1 RAG нет).
- Idempotency-Key защищает от дублей.
- Worker идемпотентен по `job_id + stage`.
- Ошибка → `failed`, причина, retry/fallback по правилам.
- API не ждёт LLM.

### 7.2 AI-помощник (Sprint 2, Day 32)

**История S2 (superseded 2026-12-19, ADR-024/§23):** ниже — исходный контракт S2.
Действующий: один assistant-чат; отдельный RAG-чат/`POST /v1/rag-chat/*` удалён,
старые RAG-треды удалены (не архив/не read-only); вложения/статьи из чата — только
owner; поиск по содержательным/библиотечным вопросам — всегда, служебные — без поиска,
модель может вызвать поиск; пустой результат — явный fallback с пометкой; citations
проверяемые; 8 tools/allowlist/pending/safety сохраняются (история S2; для новой версии
действует ADR-025/§24 (2026-12-20): allowlist 8→12, 4 read-only поисковых инструмента;
S2-история и старые job не переписываются).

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
- Минимальный фиксированный набор: read-tools `templates.find`, `templates.filter`,
  `templates.count`, `jobs.count`, `jobs.get`, `knowledge.search`; write-tools
  `jobs.create` (job с идеями, не видео/черновик) и `jobs.revise` (новый job с
  `parent_job_id` и новым `Idempotency-Key`; старый job, снимок и события не меняются).
  Инструмента изменения существующего job нет; выбор идеи — отдельный шаг человека.
- Модель не получает `profile_id`/роль в аргументах и не может их задать; профиль
  подставляет сервер из аутентифицированного контекста; дополнительные tools — только
  отдельным решением пользователя/старшего.
- Решение 2026-12-20 (ADR-025/§24, D-1.2=A): для новой версии добавлены 4 read-only
  поисковых инструмента (`search_music`, `search_video_memes`, `search_photo_memes`,
  `search_photo_images`), allowlist — 12; без pending/confirm; профиль/лимиты серверные.
  S2-история и старые job/контракты не переписываются.
- Read-tools выполняются сразу; write-tool создаёт pending action и не пишет до confirm.
  Confirm/cancel идемпотентны, TTL 10 минут; повтор/истечение/чужая заявка — явные
  ошибки; подтверждает только инициатор; модель не может подтвердить за пользователя.
- `assistant/chat` и `knowledge/chat` — синхронные с жёстким таймаутом (25 с/20 с),
  лимитом шагов 5 и управляемой ошибкой; длинная генерация job остаётся async 202.
- RAG-поиск идёт через Knowledge; `knowledge.search` и RAG-чат используют один поиск и
  один контракт цитат; цитаты возвращаются вместе с ответом. Фрагменты — данные, не
  инструкции. Нет данных — уточнение; ошибка инструмента — сообщение о проблеме без выдумки.
- Отдельный веб-RAG-чат — не tool помощника, а отдельный API/UI S2; на Android RAG
  встроен в помощника, отдельного мобильного RAG-чата нет.
- `jobs.create`/`jobs.revise` вызывают тот же application service, что `POST /v1/jobs`;
  `profile_id` серверный; S1-контракт остаётся совместимым.
- API: `/v1/assistant/chat`, `/v1/assistant/confirmations/{id}`,
  `/v1/assistant/threads/{id}`, `/v1/knowledge/documents...`, `/v1/knowledge/chat...`.
- В S1 помощника, ToolRegistry, tool calling и RAG нет; S2 создаёт их с нуля.

### 7.3 RAG (Sprint 2, Day 32)

**История S2 (superseded 2026-12-19, ADR-024/§23):** отдельный веб-RAG-чат и
`/v1/knowledge/chat...` ниже — исходный контракт S2; действующий — единый assistant-чат
(§7.2, §23). Библиотека/загрузка/индексация/поиск/цитаты сохраняются; старые
RAG-треды удаляются (не архив/не read-only).

RAG Day 32 входит в S2 полностью. В S1 нет RAG-таблиц, endpoints, библиотеки, S3/MinIO
и отдельного RAG-чата; их создаёт S2.

1. Загрузка: только владелец (owner) загружает PDF/DOCX/TXT в профиль через API/UI библиотеки;
   лимиты типа/размера; файл — в приватный bucket S3/MinIO, в БД — ключ, checksum, mime,
   size и статус. Без `rights_confirmed=true` и `no_personal_data=true` документ не сохраняется и не индексируется.
2. Метаданные: профиль (серверный), автор, язык, права, версия, теги, название,
   исходное имя файла, страницы, статус. Права и `profile_id` проверяет сервер, а не модель.
3. Индексация: worker извлекает текст, режет на чанки с page/char, считает эмбеддинги,
   пишет pgvector. Идемпотентность — по `document_id + version`; статусы
   `uploaded/indexing/indexed/failed`, ретрай, переиндексация при новой версии документа
   или смене модели эмбеддингов.
4. Эмбеддинги — по S2-amendment 2026-12-18: локальная ONNX
   `intfloat/multilingual-e5-base`, 768 измерений; OpenAI `text-embedding-3-large` 1536
   больше не используются. Префиксы `query:`/`passage:`, mean pooling + L2-нормализация,
   лимит 512 токенов, token-aware chunking/truncation; модель закреплена по revision/
   пути/checksum и поставляется в образе/кэше без скачивания с HF в рантайме. Readiness
   проверяет загрузку/размерность/версию локальной модели, а не ключ; production не
   требует `OPENAI_API_KEY` и не вызывает OpenAI. Фрагменты документов и запросы идут в
   текущий LLM (DeepSeek) на ответ; 152-ФЗ: без персональных данных, только документы с
   подтверждёнными правами. Модель/размерность хранятся в конфиге и индексе; смена —
   полная переиндексация. Подробно — `amendments/2026-12-18-rag-e5-base.md`.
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
  **Sprint 3.5 (ADR-023, §22):** для 4 типов — Remotion (бандл + Chromium) с
  RenderManifest v2; ffmpeg — кодирование/аудио/транскод. Legacy v1/ffmpeg-путь
  рендера не требуется.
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
  `text`, `embedding vector(768)`, `embedding_model`), `rag_chat_threads`,
  `rag_chat_messages` (вопрос, ответ, citations). Индексация идемпотентна по
  `document_id + version`; смена embedding-модели — переиндексация. HNSW ≤2000,
  локальная `intfloat/multilingual-e5-base`/768 (S2-amendment; исторически S2 был
  OpenAI 1536); S3/MinIO — приватный bucket. Forward-миграция 1536→768 — безопасным
  путём (промежуточная колонка/индекс, переиндексация, переключение; удаление старой
  колонки отдельной миграцией), без потери `chunk_id`/страниц/цитат.
- В S1 RAG-таблиц, RAG-endpoints и RAG-чата нет; таблицы S2 добавляются аддитивно,
  контракт S1 не ломается.
- Версии промптов, шаблонов, бренд-кита, job-снимки неизменяемы; ревью append-only.
- AI-помощник: `assistant_threads`, `assistant_turns`, `assistant_messages`,
  `assistant_tool_calls`, `assistant_pending_actions`; история и решения append-only;
  pending action имеет id, срок и статус; pending action `jobs.revise` хранит
  `parent_job_id` и изменённые поля, старый job не меняется. `jobs.parent_job_id` —
  аддитивное nullable-поле; S1-контракт не меняется.
- Логи/события — отдельная таблица, retention 30 дней.
- JSONB только для гибких payload; схема — 3НФ.

## 9. AI-архитектура

- `PromptComposer` собирает слои в порядке требований.
- `LLMClient` — порт; DeepSeek для стадий job, assistant и RAG-чата (tool calling; проверка поддержки — блокер старта); fake для тестов. Автоматической смены провайдера нет;
  fallback — ручной.
- `EmbeddingClient` — порт; по S2-amendment 2026-12-18 — локальная ONNX
  `intfloat/multilingual-e5-base`, 768 измерений; OpenAI embeddings (1536) больше не
  используются. Модель закреплена по revision/пути/checksum, поставляется в образе/кэше
  без скачивания с HF в рантайме; readiness проверяет загрузку/768/версию, а не ключ;
  `OPENAI_API_KEY` не требуется. Модель/размерность — в конфиге и индексе; смена
  модели/размерности — только явным решением и полной переиндексацией. В S1 эмбеддинги
  не используются; в CI — локальный e5-base/768 (артефакт образа) или fake там, где
  допустимо; внешняя стоимость эмбеддингов 0, локальные токены/latency/ошибки
  учитываются, `AI_DAILY_BUDGET_USD` для LLM сохраняется.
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

- `trace_id`/`job_id` от HTTP до worker; в S2 — HTTP → assistant/RAG → tool → pending action, подтверждение и новый job;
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
- RAG (S2 + S2-amendment): доля ответов с цитатами, «не найдено», невалидные цитаты;
  латентность поиска/индексации/локальных эмбеддингов e5-base/768, токены/ошибки;
  внешняя стоимость эмбеддингов 0, локальные вызовы/CPU/latency видны;
- помощник (S2): доля успешных tool calls, ошибки инструментов, доля подтверждений/отмен,
  среднее число шагов, доля уточнений, доля ответов без выдумки при отказе; trace_id
  HTTP → assistant/RAG → tool → pending action; стоимость LLM + embeddings.

Правила: completion ≠ success; знаменатель — все запуски, включая ошибки и повторы;
отмены не скрываются; p99 на малой выборке показывать с N и не принимать по нему решений.
Бюджет AI: лимит на задачу и сутки до вызова, provider-side hard limit, максимум retry,
учёт embeddings/повторов, ручной fallback.

Sprint 3 (Day 33): отдельный слой мониторинга — Prometheus + Grafana + отдельный сервис
observer на том же VPS в Compose (provisioning как код), `/metrics` API/worker/observer,
per-request экспорт (стоимость/токены, latency, инструменты/число вызовов, ошибки,
retry/повторы), read-only monitoring API (owner и read-only agent token), observer
(отчёт по расписанию, детерминированные ответы/алерты, audit через внутренний endpoint),
проверка намеренной поломкой.
JSON-логи, события и admin-endpoint сохраняются; per-request детали — из существующих
событий S1/S2, агрегаты — Prometheus; без дублирования источника истины. Dashboard —
S3, а не «позже». Агент-наблюдатель — read-only и не агент-аналитик промптов;
автоприменение изменений промптов запрещено. Позже: OTel, SLO, eval на объёме,
RAG recall/faithfulness, infra/human cost, внешний uptime-монитор. Подробно — §21.

## 11. Безопасность

- JWT + Argon2id; owner/author; `reviewer` не активируется в S3 (ревью черновиков
  выполняет owner; `USER_ROLES`/OpenAPI/generated client/seed не расширяются; S1/S2-
  контракты не переписываются); без публичной регистрации.
- Доступ к RAG/файлам по profile_id; права на сервере; приватный bucket, выдача через
  API/signed URL, лимиты типа/размера, проверка MIME, без пользовательских путей.
- Секреты — GitHub Environments/root-only на VPS; `LLM_API_KEY` (DeepSeek), S3/Telegram/
  observer-токены — только в VPS `.env`, не в CI/APK/репозитории; `OPENAI_API_KEY` для
  эмбеддингов больше не требуется (S2-amendment: локальная e5-base/768); в CI — локальный
  e5-base/768 (артефакт образа) или fake там, где допустимо.
- Deploy-пользователь не читает prod-секреты.
- Наружу 22/80/443; Postgres/MinIO — внутренняя сеть.
- SSH по ключам, root/пароли выключены, UFW, fail2ban.
- TLS/HSTS Caddy, лимит запроса, CORS allowlist; rate limit входа/генерации — после
  Sprint 1 (в S1 не обязателен).
- Контейнеры не root, без privileged, с лимитами; Docker socket не пробрасывать.
- Prompt injection: RAG-текст — данные; инварианты выше.
- Передача в DeepSeek: промпт, вопрос и RAG-фрагменты (LLM). Эмбеддинги — локальные
  e5-base/768 (S2-amendment), RAG-фрагменты больше не уходят в OpenAI; старый
  OpenAI-ключ не используется. Без персональных данных; загрузка RAG требует явных
  `rights_confirmed=true` и `no_personal_data=true`, права подтверждает владелец.
  152-ФЗ: проверить договор/локализацию и трансграничную передачу DeepSeek до
  прод-эксплуатации; при запрете — смена провайдера/модели только отдельным решением
  пользователя.
- VPS для ПД граждан РФ — предпочтительно в РФ; решение за пользователем.

## 12. Инфраструктура

- VPS: 4 vCPU / 8 GB RAM / 120–160 GB NVMe для полного продукта. GPU не нужен.
  Sprint 1 без видео и RAG может стартовать на 2 vCPU / 4 GB / 80 GB, если можно
  увеличить. S2 добавляет MinIO; S2-amendment добавляет локальные ONNX-эмбеддинги
  e5-base/768: нужен CPU/RAM (оценка +0,6–1 GB на процесс, 1–2 ядра, образ +0,3–1,2 GB;
  замерить на VPS); целевой VPS — 4 vCPU / 8 GB; замерить RAM/латентность e5-base и
  MinIO. GPU не нужен.
- Docker Compose: `api`, `worker`, `postgres` (pgvector), `caddy`; `minio` — с S2;
  с S3 — `prometheus`, `grafana` и отдельный `observer` (self-hosted, закреплённые
  образы, provisioning из репозитория). Web — статика на том же домене. Redis
  отсутствует; Alertmanager, ClickHouse, OTel-коллектор, Langfuse, Sentry не
  добавляются.
- Caddy: TLS, reverse proxy, web, /api; Grafana — только owner через TLS `/monitoring/`
  с отдельной аутентификацией; Prometheus, observer и `/metrics` API/worker/observer не
  публикуются; внутренний audit-endpoint observer не проксируется.
- Volumes: PostgreSQL, MinIO/S3 (с S2); с S3 — `prometheus_data`, `grafana_data`;
  у observer отдельного volume нет. Prometheus retention — 30 дней; события S1/S2 — 30
  дней; audit отчётов/алертов/доставок/запусков — 90.
- Мониторинг поднимается вместе с сервисом (bootstrap/deploy/restart, `restart:
  unless-stopped`, systemd, healthchecks Prometheus/Grafana/observer); ручная настройка
  не требуется. Падение мониторинга не влияет на `/health/ready` API; observer сообщает
  о деградации; health мониторинга не является гейтом деплоя API. См. §21.
- Рестарт: `restart: unless-stopped`; systemd unit; healthchecks; watchdog.
- Worker: heartbeat; зависшие processing возвращаются в очередь/failed.
- Подъём с нуля: `docker compose up -d --build`; миграции при bootstrap/деплое; seed.
- Бэкап — Sprint 3+ (в S1/S2 не обязателен): pg_dump + копия файлов/бакета;
  внеплощадочная шифрованная копия; RPO 24 ч, RTO 1–2 ч; restore проверить.
  7 дневных, 4 недельных, 3 месячных.
- Внешний uptime-монитор — после S2 (в S1/S2 не обязателен); монитор на том же VPS
  не сообщит, что VPS лёг.
- Очередь: один рендер одновременно; 1–2 AI-задачи; лимит длины.
- Sprint 3.5 (ADR-023): worker-образ получает Remotion-бандл 4 композиций,
  Chromium/Chrome Headless Shell и шрифты с кириллицей; сборка — в образе, без
  скачивания в рантайме; `mem_limit: 1536m` проверяется замером 30-с ролика (при
  нехватке — лимит 2–2,5 ГБ или отдельный render-worker, явное решение); ffmpeg/
  ffprobe остаются для кодирования/аудио/транскода; legacy v1/ffmpeg-путь рендера не
  требуется; S3.5 не добавляет новых публичных сервисов.
- Нет HA/zero-downtime; короткий простой на деплое допустим.
- Docker healthcheck сам unhealthy не перезапускает — нужен watchdog.
- GPU, Kubernetes, Redis, Qdrant, Kafka не нужны.

## 13. CI/CD и APK

- GitHub Actions.
- PR: typecheck, lint, unit/contract, API-тесты с Postgres, миграции на чистой БД,
  сборка web, проверка mobile; AI замокан, prod-ключи недоступны. S2: MinIO (тестовый
  bucket), fake LLM/tools и локальный e5-base/768 (артефакт образа/кэша) или fake там,
  где допустимо; RAG-тесты и reindex; реальный `OPENAI_API_KEY` в CI не нужен и не
  используется; сетевых вызовов HF/OpenAI в рантайме нет (S2-amendment).
- main: один образ api/worker, web, GHCR с SHA-тегом, APK.
- Sprint 3.5: в образе worker — собранный бандл Remotion, Chromium/Chrome Headless
  Shell, шрифты с кириллицей (без загрузок в рантайме); CI — unit/integration с
  коротким Remotion-рендером (4 типа/фикстуры), проверка сборки образа и отсутствия
  внешних сетевых загрузок; production-ключи не нужны; макет/ffmpeg не подменяет
  Remotion-тест; secret-scan сохраняется.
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
- AI-помощник: два инструмента подряд (read+read и read+write), уточнение при нехватке
  данных, отказ инструмента без выдумки, подтверждение/отмена/повтор/истечение/чужая
  заявка, RAG-цитаты, лимит шагов 5, один сценарий в web и Android; fake-tools в CI.
  S2: `jobs.revise` создаёт новый job с `parent_job_id`, старый job и события не меняются;
  `jobs.create` не создаёт видео-черновик; идея выбирается человеком отдельно.
- RAG (S2 + S2-amendment): загрузка PDF/DOCX/TXT с метаданными и правами, S3/MinIO,
  чанки/локальные эмбеддинги e5-base/768/`knowledge.search`, переиндексация без дублей,
  `knowledge.search`/чат с цитатами, «не найдено», невалидные цитаты, изоляция профиля,
  отказ без прав и при сбое индексации; в CI — локальный e5-base/768 (артефакт образа)
  или fake там, где допустимо, без OpenAI-ключа/сети HF; приёмка на VPS — реальный
  e5-base/768; проверка миграции 1536→768/переиндексации/сохранения `chunk_id`/цитат.
- RAG-чат (S2): отдельный веб-чат отсутствовал в S1 и создаётся в S2; проверяются
  вопрос/ответ с цитатой, «не найдено», история, общий поиск с помощником; на mobile —
  только RAG внутри помощника.
- Tester: независимый прогон сценариев, VPS, рестарт, APK.
- Один и тот же запрос через web и Android проверяет payload/маршрут, а не идентичность
  текста: LLM недетерминирован.

## 15. ADR

| ID | Решение | Альтернатива | Почему |
|---|---|---|---|
| ADR-001 | Модульный монолит + API/worker | Микросервисы | до 49 ч (S3; ранее 36–42 ч), один пользователь, нет масштаба |
| ADR-002 | TypeScript end-to-end | Python FastAPI + OpenAPI | Общий контракт/клиент, один CI; AI — HTTP, ffmpeg — CLI |
| ADR-003 | NestJS + Fastify | Express/Fastify-only | Модули, guards, DTO, Swagger, тесты из коробки |
| ADR-004 | PostgreSQL + pgvector + pg-boss | Qdrant + Redis/RQ | Меньше сервисов; очередь и статус в одной БД |
| ADR-005 | React/Vite + Expo | Next.js/Flutter | SSR не нужен; общий TS-клиент |
| ADR-006 | S3/MinIO с S2 | local `/data` | Приватные файлы, signed URL; до S2 файлов нет |
| ADR-007 | DeepSeek (LLM) + embeddings через embedding-порт. **В части embeddings — superseded (2026-12-18):** было OpenAI `text-embedding-3-large` 1536; действует ADR-022 (локальная ONNX e5-base/768). История решения сохранена. | Локальная ONNX/мультипровайдерский fallback | LLM DeepSeek сохраняется; embeddings: S2-amendment, e5-base/768, OpenAI не используются; смена модели — переиндексация; fallback ручной |
| ADR-008 | JWT + Argon2id | внешний IdP | Три роли, без сложных команд |
| ADR-009 | JSON logs + admin metrics (S1/S2); с S3 — self-hosted Prometheus + Grafana | Langfuse/Sentry/внешние SaaS; Prometheus-only без UI | JSON-логи/события — источник per-request деталей; Prometheus — агрегаты/алерты/временные ряды; Grafana — dashboard; без Redis/ClickHouse/внешних SaaS; приватность и $0 лицензий; ADR-016, §21 |
| ADR-010 | Expo + Gradle APK в CI | EAS | Артефакт в CI, контроль подписи |
| ADR-011 | Очередь/снапшоты immutable; изменение — новый job с `parent_job_id` | мутабельные данные/ES | Воспроизводимость, аудит; `jobs.revise` не меняет старый job |
| ADR-012 | Ограниченный tool-calling цикл помощника | автономный агент | Предсказуемые шаги, права, бюджет и подтверждения |
| ADR-013 | Изменяющие tools через pending action; confirm `jobs.revise` создаёт новый job | прямая запись из модели | Пользователь контролирует изменения; идемпотентность; immutable-job |
| ADR-014 | RAG как tool/контекст с проверкой цитат. **Частично superseded (2026-12-19, ADR-024):** RAG встроен в единый assistant; отдельный RAG-чат убран; поиск/citations сохраняются. | ответ по памяти модели | Проверяемые источники; «не найдено» без опоры |
| ADR-015 | Assistant и RAG-чат синхронные, с жёстким таймаутом и лимитом шагов 5. **Частично superseded (2026-12-19, ADR-024):** один assistant-чат; отдельный RAG-чат убран. | async-очередь/чат | Интерактивный сценарий; длинная генерация job остаётся async 202; таймаут — управляемая ошибка без скрытой записи |
| ADR-016 | Prometheus + Grafana self-hosted на том же VPS (2 контейнера стека + отдельный observer; provisioning как код) | Langfuse/Sentry; внешние SaaS; Alertmanager/ClickHouse | Минимальный стек: per-request метрики/агрегаты/алерты/dashboard; observer отдельным сервисом (Q-S3-1=A); без Redis и лишних сервисов; приватность; $0 лицензий; S3 добавил RAM/диск/инструментацию |
| ADR-017 | Observer-worker + отдельный read-only monitoring API; S2-помощник и 8 tools не меняются на момент S3 (Q-S3-1=A, 2026-12-18). **Частично superseded (2026-12-19, ADR-024):** S2 assistant/RAG/style меняются по F-15/F-16; 8 tools/allowlist/pending сохраняются (история S2/S3; в части «8 tools» частично superseded 2026-12-20, ADR-025: для новой версии allowlist 8→12; старая история не переписывается). | monitoring-tools в S2-помощнике; оба варианта (отклонены) | Наблюдатель не смешивается с пользовательским помощником; S1–S3 критерии не переписываются |
| ADR-018 | Подтверждённая раскадровка → immutable RenderManifest → локальный ffmpeg в worker (один рендер). **Рендер-часть superseded (2026-12-18):** действует ADR-023 (Remotion для 4 типов; ffmpeg — кодирование/аудио/транскод); история решения сохранена. | произвольные ffmpeg-команды модели; платное генеративное видео | Безопасность/воспроизводимость; 9:16 1080×1920 30 fps ≤30 с; ffprobe; S3/MinIO; понятные ошибки без вечного processing |
| ADR-019 | Draft-версии immutable, ревью append-only, rework — новая версия; job-снимок не меняется | мутабельные черновики/перезапись | Аудит, human-in-the-loop, approve→export; пересборка с новой AI-генерацией — новый job (S2), старый неизменяем |
| ADR-020 | Per-request детали — в Postgres (события S1/S2/S3), агрегаты — Prometheus с low-cardinality labels | всё в Prometheus или всё в БД | Не хранить trace_id/job_id/тексты в метках; один источник истины для стоимости/токенов; read API комбинирует оба |
| ADR-021 | Агент читает только read-only monitoring API (owner JWT или scoped agent token); audit — только через внутренний endpoint; без бизнес-БД/Prometheus напрямую | Prometheus API напрямую; Grafana token; owner-JWT в агенте | Профиль/права/аудит/лимиты; агрегаты+top-N в одном API; наблюдатель не получает секретов/бизнес-данных; pg-boss-роль — только очередь |
| ADR-022 | Production embeddings — локальная ONNX `intfloat/multilingual-e5-base`, 768, через embedding-порт; OpenAI embeddings не используются (S2-amendment 2026-12-18) | OpenAI embeddings/облако; локальная e5-small; мультипровайдерский fallback | С VPS OpenAI недоступен (403 unsupported_country_region_territory); e5-base/768, префиксы query:/passage:, pooling/нормализация, 512 токенов, модель в образе/кэше с checksum, readiness по локальной модели; миграция 1536→768/переиндексация; внешняя стоимость 0; DeepSeek LLM сохраняется |
| ADR-023 | Sprint 3.5 (ред. 2026-12-18): рендер 4 типов шаблонов — Remotion (Node + headless Chromium/Chrome Headless Shell + фиксированный бандл композиций и шрифты в образе worker); одна параметризованная композиция на тип, экземпляр = конфиг; шаблон/версия фиксируются при создании job для 4 типов; вход — типизированные props из RenderManifest v2; ffmpeg остаётся для кодирования/аудио/транскода; legacy v1/ffmpeg-путь не требуется; заменяет рендер-часть ADR-018 (история сохранена) | прямой ffmpeg CLI для новых 4 типов; генерация React-кода моделью; отдельный render-сервис «на старте»; публичный/внешний рендер | Q-B9 разрешил ADR-018/зависимости worker; 9:16 1080×1920 30 fps H.264 ≤30 с; детерминизм (pins/seed/без сети), concurrency 1; Chromium non-root/без внешней сети; медиа из приватного S3 с checksum; замер RAM/CPU/образа и `mem_limit` 1536m → при нехватке лимит 2–2,5 ГБ или отдельный render-worker; MVP-правило: legacy не требуется; см. §22 |
| ADR-024 | Post-test v1.5 (ред. 2026-12-19): S2-помощник/RAG не «неизменны»: один assistant-чат (F-15; отдельный RAG-чат убран, внутренний knowledge.search/алиас search-document, citations/fallback/вложения только owner, поиск по содержательным вопросам всегда, старые RAG-треды удаляются, jobs.create через confirm); per-user стилевой слой (F-16; 3 уровня, LLM+предпросмотр, таблицы user_style_profiles/versions, style layer в system для idea/script/storyboard и assistant, не в RAG); ProfilePanel скрыт из основного UI (F-17; API/данные/дисклеймер сохранены, technical owner-only); F-08 — 2 slot-ready-варианта сценария/выбор/backend mapping без LLM-storyboard (для S3.5/старых job; в части storyboard и «ровно 8 tools» частично superseded 2026-12-20, ADR-025: для новой версии — LLM-storyboard с tool-поиском и allowlist 8→12; старые job/история не переписываются); F-14 — provider-поля в assistant; F-09/F-12 — design-code.v2 (B: source/caption две зоны в одной сцене); F-11 — owner_risk. S1–S3 критерии не переписываются; dated ADR. | отдельный RAG-чат; общие стилевые дефолты; скрытие профиля без owner-доступа/дисклеймера; LLM-storyboard (история; для новой версии — ADR-025); право-подделка rights_confirmed | F-15/F-16/F-17 меняют S2-архитектуру/UI/данные; миграции/ADR; safety/8 tools/pending сохраняются (для S2/S3-истории; для новой версии — ADR-025); S2-архитектура синхронизирована §22/§23; сценарии v1.5 согласованы (основание: полное делегирование design-code/эталонов 2026-12-20) |
| ADR-025 | Media-RAG (2026-12-20, D-1.1=A/D-1.2=A): для новой версии шаблонов/новых job — LLM-storyboard `storyboard.v3` с tool-поиском (4 read-only `search_*`, allowlist assistant 8→12, без pending/confirm, профиль/лимиты серверные), backend-mapping для новых job не вызывается; поиск — общий in-process модуль в API/worker (e5/768 + FTS + RRF, топ-5), медиа в приватном S3-префиксе; F-08/D-15/ADR-024 в части storyboard и критерий «ровно 8 tools» заменены для новой версии. Новый job создаётся только по версии с `storyboard_mode="llm_tools"`; по старой версии — отказ на создании (422 `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED`), job не создаётся, backend-mapping не запускается. S1–S3/S3.5-история, старые job/снимки/шаблоны/`template_media`/`music_tracks` сохраняются и не переписываются. | отдельный MCP-сервер/протокол; backend-mapping для новых job; сохранение «ровно 8 tools» как вечного критерия; внешние поиски/LLM-storyboard без tool-валидации | Принятое решение владельца; поиск in-process без нового сервиса; новые job получают проверяемый LLM-storyboard; права/безопасность/лимиты серверные; см. `tz-media-rag.md`, `amendments/2026-12-20-media-rag-adr-025.md`, `amendments/2026-12-20-media-rag-adr-025-new-job-old-template.md`, §24 |

## 16. Что не входит в MVP

- Микросервисы, Kafka, Kubernetes, отдельный Qdrant, Redis.
- Промпт-роутинг, кэш моделей, LLM-judge, агент-аналитик промптов и автоприменение
  изменений промптов (Day 33 observer — только read-only мониторинг и сводки, §21).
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
| Срок: лимит до 49 ч при S1+S2 = 22,75–23,75 ч | Sprint 3 = 14–18 ч (оба контура), S3–5 = 19,25–25,25 ч, итого 42–49 ч в пределах лимита до 49 ч (Q-S3-3, решение 2026-12-18; ранее 36–42 ч). S4/S5 не трогать, Must не сокращать; 30 ч — исторический ориентир |
| S2 11,5 ч плотный: RAG-библиотека, хранение, переиндексация, отдельный веб-чат | S2-01…S2-03 включают S3/MinIO, метаданные, эмбеддинги (S2-amendment: локальная e5-base/768), переиндексацию и отдельный веб-чат; при перерасходе резать UI/число документов, но не выносить RAG молча; ТЗ/сценарии Day 32 — до старта |
| APK в CI сложен | Expo prebuild + Gradle; APK в первые 3–4 часа; debug/release, ключ в секретах |
| Монорепа/Metro/pnpm ломаются | Проверить импорт api-client в Expo в первый день; hoisted node_modules |
| AI-провайдер недоступен | timeout/retry/бюджет; ручной fallback; не обещать идентичный текст |
| Видео на CPU медленное | Один render-worker, лимит, замер; 1080×1920 |
| S2-amendment: локальные e5-base/768 | Модель в образе/кэше с revision/checksum, без HF в рантайме; префиксы query:/passage:, pooling/нормализация, 512 токенов; миграция 1536→768/переиндексация; readiness по локальной модели; OpenAI не используется; ресурсы/латентность замерить; при недоступности — failed/повтор; смена модели — полная переиндексация |
| RAG-права и данные | Не индексировать без `rights_confirmed`/`no_personal_data`; 152-ФЗ: фрагменты идут в DeepSeek (LLM), эмбеддинги локальные e5-base/768 (OpenAI больше не используется, S2-amendment); ПД запрещены; проверить договор/локализацию DeepSeek до прода; управление библиотекой — только owner (решение пользователя), автору запрещено (403) |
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
- провайдер эмбеддингов: **S2-amendment 2026-12-18** — локальная ONNX
  `intfloat/multilingual-e5-base`, 768 (история S2: OpenAI `text-embedding-3-large`
  1536 — superseded); модель в образе/кэше с revision/checksum, readiness по локальной
  модели; OpenAI не используются; смена — полная переиндексация; HNSW ≤2000;
  миграция 1536→768 — forward, безопасным путём;
- RAG-библиотека (решение пользователя): управление — только владелец (загрузка, новые
  версии, метаданные/права, теги, переиндексация, архив, скачивание файла); автор —
  поиск/чат/цитаты/чтение метаданных; управление для автора запрещено (403);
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
  Решено пользователем: лимит — до 49 ч (S3, решение 2026-12-18; ранее 36–42 ч);
  30 ч — исторический ориентир. Оценки S1–S5 сведены с учётом S3=оба контура (итого
  42–49 ч); Must не сокращается (Q-S3-3).
- Пользователь (S2, историческое решение): OpenAI embeddings `text-embedding-3-large`
  1536 вместо локальной ONNX; RAG-фрагменты уходили в OpenAI и текущий LLM; 152-ФЗ — без
  ПД. **S2-amendment 2026-12-18:** из-за 403 unsupported_country_region_territory с VPS
  production embeddings — локальная ONNX e5-base/768; OpenAI больше не используется;
  RAG-фрагменты идут в DeepSeek (LLM); S2-история не переписывается.

## 19. Спринты

- Sprint 1 (Day 31): каркас, auth minimal, один seed-профиль, системный/профильный
  промпт, шкалы, один шаблон, prompt → идеи → сценарий → раскадровка, async job,
  trace/логи/стоимость, web, Android, VPS, APK, CI. RAG/видео/второй профиль — позже.
- Sprint 2 (Day 32): AI-помощник, read-tools (templates find/filter/count, jobs count/get,
  knowledge.search), write-tools `jobs.create`/`jobs.revise` через подтверждение, RAG
  (загрузка/библиотека, S3/MinIO, метаданные/права, pgvector, переиндексация, отдельный
  веб-RAG-чат), web + Android (RAG в помощнике), сценарии двух инструментов/уточнения/
  отказа/RAG-цитат; embeddings — по S2-amendment 2026-12-18: локальная ONNX e5-base/768
  (история S2: OpenAI 1536); S1-критерии не меняются, backlog Day 31 закрывается по ходу
  S2.
- Sprint 3 (Day 33): оба контура — медиа (видео/рендер, 10–20 шаблонов, музыка 10–20,
  ревью/экспорт) и мониторинг/агент-наблюдатель (Prometheus + Grafana, read-only API,
  per-request метрики, отчёты/алерты, проверка намеренной поломкой). S4/S5 и мобильный
  approve не входят; формат Day 33 — видео + код.
- Sprint 4 (Day 34): мобильный approve, метрики success/acceptance/rework, стабилизация.
  Второй профиль — следующий инкремент.
- Sprint 5 (Day 35): финальная приёмка, демо 5 минут, видео, сдача.

Оценки: Sprint 1 — **11,25–12,25 ч**; Sprint 2 — **11,5 ч**; Sprint 3 — **14–18 ч**
(медиа 8,5–10,5: видео 3,5–4; шаблоны 2–2,5; музыка 1,5–2; ревью/экспорт 1,5–2,
включая read-only preview до approve;
мониторинг/агент 4,5–6,0: стек 1,25; экспорт метрик 1; read API 1; observer 1,0;
доставка 0,75; проверка 0,5; S2-amendment e5-base/768 1,0–1,5: провайдер/модель в
образе, миграция 1536→768, переиндексация, тесты); Sprint 4 — **3,5–4,5 ч**
(мобильный approve 1,5–2; метрики 1–1,25; стабилизация 1–1,25); Sprint 5 —
**1,75–2,75 ч** (приёмка 1–1,5; демо/видео 0,5–0,75; отчёт/сдача 0,25–0,5). Итого
**42–49 ч** в пределах лимита до 49 ч (Q-S3-3; ранее лимит 36–42 ч, было 36,5–41,5 ч,
S3 8,5–10,5 ч). S4/S5 не переоткрываются и не сокращаются; Must не сокращается
(Q-S3-3), скрытое сокращение запрещено. 30 ч — исторический ориентир.

## 20. Следующий шаг

Day 31 принят условно; Sprint 2 развёрнут на production (CI run #12 success, readiness
200, worker online). Sprint 3 (Day 33) — оба контура по решению пользователя
2026-12-18. Нужно:
1. ревью preview — OK (2026-12-18, read-only preview draft-версии до approve) по
   `tz-sprint-03.md`, `scenarios-sprint-03.md`, этому документу (§21),
   `sprint-03-day33.md`; прежние ревью — история; сценарии согласованы, блок «Сценарии:
   согласованы» получен; preview-реализация разрешена;
2. решения пользователя получены: Q-S3-1=A (отдельный сервис observer + owner-only
   read-only `/v1/monitoring/ask`; S2-помощник/8 tools не меняются), Q-S3-2=Telegram-бот
   владельца только для исходящих, Q-S3-3=лимит до 49 ч (S3 14–18 ч, итог 42–49 ч),
   preview draft-версии до approve (2026-12-18; скачивание/экспорт — только после
   approve); S2-amendment: локальные e5-base/768, OpenAI не используются;
3. данные владельца: 10–20 шаблонов с правами, 10–20 треков; `ffmpeg`/`ffprobe` в
   worker-образе; `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` — только VPS;
   `LLM_API_KEY` (DeepSeek) — только VPS; `OPENAI_API_KEY` для эмбеддингов не требуется;
4. реализация/DevOps/тестировщик по S3; S4/S5 не начинаются; мобильный approve — S4;
   push — только по прямой команде пользователя. S1/S2-критерии не меняются.

## 21. Sprint 3 (Day 33): медиа-контур, мониторинг и агент-наблюдатель

Раздел аддитивный: S1/S2-архитектура §1–§20 сохраняется, кроме обновления ADR-009
(§15) и оценок/границ (§19); S1/S2-контракты, снимки, события и 8 tools не меняются
(история S3; для новой версии/новых job — ADR-025/§24: allowlist 8→12, LLM-storyboard
с tool-поиском; S1–S3/S3.5-история и старые job не переписываются).

### 21.1 Контуры и границы

- A. Медиа: подтверждённая раскадровка → RenderManifest → worker ffmpeg (локально,
  9:16, 1080×1920, 30 fps, ≤30 с); версии с музыкой/без; S3/MinIO; шаблоны 10–20;
  музыка 10–20; immutable draft-версии; ревью; экспорт; web/Android parity в пределах
  S3; мобильный approve — S4.
- B. Мониторинг: Prometheus + Grafana + отдельный сервис observer на том же VPS;
  `/metrics` API/worker/observer; per-request метрики; read-only monitoring API; observer
  (не модуль внутри worker); отчёт по расписанию; алерты; проверка намеренной поломкой.
- Ревью черновиков S3 выполняет owner; `reviewer` не активируется (`USER_ROLES`/
  OpenAPI/generated client/seed не расширяются; S1/S2-контракты не переписываются).
- S2-amendment 2026-12-18: production embeddings — локальная ONNX e5-base/768; OpenAI
  embeddings не используются; S2-помощник/8 tools/pending/RAG-контракты/DeepSeek
  сохраняются.
- Day 33 — не агент-аналитик промптов и не автоприменение: наблюдатель только читает
  метрики/состояние в рамках прав/профиля; не меняет промпты, настройки, шаблоны,
  tools, бюджет, данные; UC-16/FR-39 остаются вне S3. Наблюдатель — не пользователь:
  его отчёт не запускает write-операции.
- S2-набор ровно 8 tools сохраняется (ADR-017, Q-S3-1=A, решение 2026-12-18; история S3;
  для новой версии — ADR-025/§24: allowlist 8→12, 4 read-only поисковых инструмента;
  S2/S3-история и старые job не переписываются);
  расширение помощника monitoring-tools отклонено и не добавляется.

### 21.2 Мониторинг: сервисы, сеть, доступ, автоматический подъём

- Compose: существующие `api`, `worker`, `postgres`, `minio`, `caddy` + `prometheus`,
  `grafana` и отдельный сервис `observer` (закреплённые образы; observer — тот же
  worker-образ, свой entrypoint/запуск/расписание/правила/доставка, не модуль внутри
  worker). Alertmanager не добавляется: алерты доставляет observer (один путь, без
  дублей с Grafana). Redis/ClickHouse/OTel/внешние SaaS нет.
- Prometheus: scrape `api:3000/metrics`, `worker:<WORKER_METRICS_PORT>/metrics` и
  `observer:<OBSERVER_METRICS_PORT>/metrics`, интервал/retention из env, TSDB volume
  `prometheus_data`; HTTP API только внутренняя сеть; наружу не публикуется.
- Grafana: datasource и dashboard — provisioning из репозитория (как код); volume
  `grafana_data`; наружу только через Caddy по TLS на `https://<DOMAIN>/monitoring/` с
  owner-аутентификацией и выключенными анонимным доступом/регистрацией; Prometheus
  API не через Grafana наружу.
- Observer: отдельный сервис Compose, не публикует портов; читает метрики только через
  read-only monitoring API, audit пишет только через внутренний endpoint
  (`/v1/internal/monitoring/observer/*`, service token, private-сеть); для pg-boss-
  очереди `reels-observer` — отдельная роль/соединение только на очередь, без бизнес-
  и audit-таблиц; LLM-ключи/порт observer не нужны (детерминирован).
- Авто-подъём: Docker Compose/bootstrap/deploy/`restart: unless-stopped`/systemd;
  healthchecks Prometheus `/-/healthy`, Grafana `/api/health`, observer — собственный
  healthcheck/heartbeat (внутренний); bootstrap создаёт volumes; CI проверяет
  promtool/provisioning/compose-config/observer. Ручная настройка не нужна.
- Готовность приложения не зависит от Prometheus/Grafana/observer: `/health/ready` API
  проверяет БД/очередь/миграции/конфиг/S3, но не мониторинг; `/metrics` API/worker/
  observer — только внутренняя сеть (Caddy не проксирует). Сбой мониторинга не роняет
  API/worker; observer сообщает о деградации. **Health мониторинга не является гейтом
  деплоя API**: deploy проверяет `/health/ready` API; здоровье Prometheus/Grafana/
  observer — отдельный диагностический сигнал.
- Retention: Prometheus 30 дней; события S1/S2/S3 30 дней; audit отчётов/алертов/
  доставок/запусков observer 90 дней; очистка по расписанию. Внешний uptime-монитор
  остаётся вне S3 (монитор на том же VPS не сообщит, что VPS лёг); ограничение
  фиксируется.
- RAM/диск: +3 сервиса (prometheus, grafana, observer) и volumes Prometheus/Grafana в
  рамках целевого VPS 4 vCPU/8 GB; лимиты контейнеров/healthchecks и retention; при
  нехватке — замер и явное решение, а не скрытое отключение мониторинга.

### 21.3 Метрики по каждому запросу: модель данных и источники

- Два уровня: `model_call` (вызов LLM/embeddings: provider/model/stage/kind, токены
  prompt/completion/embedding, стоимость, latency, статус, error_code, attempt/retry)
  и `request` (job/assistant-turn/RAG-chat-turn: суммарные стоимость/токены/latency,
  инструменты и число вызовов, ошибки, retry/replay, attempts, trace/job/turn, статус).
- Источники: per-request детали и top-N — существующие события/таблицы S1/S2
  (`job_events`, `assistant_turns`, `assistant_tool_calls`, `rag_document_events`,
  `rag_chat_turns`) и аддитивные события S3; агрегаты/временные ряды/алерты —
  Prometheus. `ai_exchanges` (полные промпты/ответы) не отдаётся наружу. Стоимость/
  токены не пересчитываются другим способом; единый источник — события/поля S1/S2;
  observer детерминирован (LLM нет), в `AI_DAILY_BUDGET_USD` не входит. Heartbeat
  worker (`reels_worker_heartbeat_age_seconds`, `reels_worker_up`) экспортирует API по
  `worker_heartbeats`, поэтому остановка worker видна и без его `/metrics`.
- Prometheus-метрики: `reels_ai_requests_total`, `reels_ai_tokens_total`,
  `reels_ai_cost_usd_total`, `reels_ai_request_duration_seconds`, `reels_ai_retries_total`,
  `reels_tool_calls_total`, `reels_ai_errors_total`, `reels_ai_requests_replayed_total`,
  `reels_budget_used_usd`, `reels_budget_limit_usd`, `reels_budget_exceeded_total`,
  `reels_queue_depth`, `reels_queue_oldest_age_seconds`, `reels_render_jobs_total`,
  `reels_render_duration_seconds`, `reels_worker_heartbeat_age_seconds`,
  `reels_observer_runs_total`, `reels_observer_deliveries_total`,
  `reels_observer_alerts_fired_total`. Метки — только low-cardinality из allowlist; без
  trace_id/job_id/user_id/document_id/текстов/аргументов/error_message; error_code —
  ограниченный список. p50/p95/p99 — с n; знаменатель — все запуски, включая ошибки/
  повторы; окна/единицы фиксируются; completion ≠ success; p99 на малой выборке не
  используется для решений.
- Существующие admin metrics S1/S2, JSON-логи pino, trace_id и события сохраняются;
  их формулы/поля не меняются; S3-слой не дублирует источник истины.

### 21.4 Read-only monitoring API и агентский доступ

- API `/v1/monitoring/*` (read-only): `summary` (расход/токены/latency/error_rate/
  retry_rate/tools/budget/sources), `top` (cost/latency), `requests` (фильтры/сортировка/
  cursor/limit), `requests/{id}` (per-call/tools/errors/retries), `tool-calls`,
  `timeseries`, `budget`, `alerts`, `reports`; owner-only мутации/триггер отчёта
  (`POST /reports`) и `POST /ask` — owner. Подробности полей — `tz-sprint-03.md` §2.4.
- Доступ агента: `MONITORING_AGENT_TOKEN` (bearer, secret, только VPS), scope
  `monitoring:read`, один профиль, только перечисленные GET; не owner-JWT, не JWT
  пользователя, не доступ к БД/Prometheus/секретам; не даёт доступа к внутреннему
  audit-endpoint и не позволяет писать. Rate limit/лимиты; 401/403/429/503;
  `profile_id` серверный; `degraded` при недоступности источника вместо нулей.
- Служебная запись observer отделена от read API: `POST /v1/internal/monitoring/
  observer/{reports|alerts|deliveries|runs}`, `OBSERVER_SERVICE_TOKEN` (secret, только
  VPS), только private-сеть, Caddy не проксирует; пишет только audit-таблицы observer
  (`monitoring_*`), не бизнес-данные; payload — только агрегаты/ids/коды, без текстов/
  промптов/ПД/секретов.
- Read-only: публичный API не меняет бизнес-данные/промпты/настройки/tools/бюджет; не
  отдаёт тексты документов/промптов/ответов, аргументы/результаты tools, ПД, секреты,
  JWT, `ai_exchanges`. Аудит запросов (trace/actor/окно/фильтры) без секретов.
- Prometheus API доступен наблюдателю только внутри API-слоя; агенту не выдаются
  Grafana/Prometheus-токены. Наблюдатель не owner и не может подтверждать действия
  человека.

### 21.5 Observer (отдельный сервис)

- Решение Q-S3-1=A: `observer` — отдельный процесс/сервис Compose (тот же worker-образ,
  свой entrypoint/запуск/расписание/правила/доставка), не модуль внутри worker;
  pg-boss-расписание/очередь `reels-observer`; сам ходит в read-only monitoring API за
  периодом; строит отчёт (расход, top-N дорогих/медленных, доля ошибок/error_code,
  tools/retry, бюджет) и отвечает на вопросы по данным через `POST /v1/monitoring/ask`/
  web; периодически оценивает алерты (error spike, budget) и немедленно доставляет
  сообщение. Формулировка детерминированная (шаблоны по числам/ids); LLM в S3 observer не
  используется, LLM-ключи/порт не нужны, в `AI_DAILY_BUDGET_USD` не входит. S2-помощник
  и 8 tools не меняются.
- Разведение чтения/записи: observer читает метрики **только** через monitoring API;
  audit (`monitoring_reports`, `monitoring_alerts`, `monitoring_deliveries`,
  `monitoring_observer_runs`) пишет **только** через внутренний endpoint API
  (`OBSERVER_SERVICE_TOKEN`, private-сеть, Caddy не проксирует); прямого доступа к
  бизнес-таблицам/audit-таблицам/пользовательским JWT/полным промптам/ПД/секретам нет;
  pg-boss-роль observer — только на собственную очередь `reels-observer`.
- Отчёт по расписанию (период — предыдущие 24 ч UTC, настраиваемо), идемпотентен по
  типу+периоду; алерты: порог/окно/n/cooldown/дедупликация/resolved; доставка —
  Telegram-бот владельца, только исходящие (Q-S3-2), retry/backoff, видимый `failed`;
  секреты `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` — только VPS; содержимое — только
  агрегаты/ids/коды/окно/порог, без секретов/ПД/текстов. Входящий
  webhook/polling/whitelist не используются.
- Агент не меняет промпты/настройки/шаблоны/tools/бюджет/данные; не предлагает/не
  применяет изменения промптов (не UC-16); отчёт наблюдателя не является решением
  человека и не запускает бизнес-write-операции. Вопросы — только через web/API
  (`POST /v1/monitoring/ask`), не через Telegram-бота.
- События/аудит: `observer.run.*`, `observer.metrics.fetched`, `observer.report.*`,
  `observer.alert.*`, `observer.delivery.failed` — в audit-таблицах observer/логах (не в
  `job_events`/бизнес-таблицах); trace/период/статус/доставка; retention 90 дней аудита.
- Намеренная поломка — §2.7 TZ: worker stop (observer остаётся жив и присылает
  алерт/отчёт с числами), AI-ошибки fake на тестовом стенде, бюджет на тестовом стенде,
  недоступность Prometheus; агент называет проблему по метрикам; ложных алертов на
  здоровом сервисе нет; восстановление/отсутствие дублей.

### 21.6 Медиа-контур: рендер, шаблоны, музыка, ревью/экспорт

- Поток: job S1 (идеи → выбор → сценарий/раскадровка; снимок неизменяем) → человек
  подтверждает раскадровку → draft + запрос рендера (`Idempotency-Key`) → проверка
  совместимости шаблона → RenderManifest → очередь `reels-render` (pg-boss) → worker
  ffmpeg/ffprobe (один рендер одновременно) → приватный S3/MinIO → draft-версия
  `ready`/`failed` → ревью (owner): read-only preview до approve → approve →
  экспорт/скачивание; до approve скачивание/экспорт недоступны; отдельного
  download-draft нет; `reviewer` не активируется; observer к ревью/preview не относится.
- RenderManifest фиксирует версию шаблона/TemplateSpec, сцены/длительности/тексты/
  ассеты, шрифты/палитру/безопасные зоны, трек, выходные параметры (9:16, 1080×1920,
  30 fps, ≤30 с, H.264), версию схемы, checksum; собирается кодом; модель/пользователь
  не задают произвольные ffmpeg-команды/пути/фильтры. S3/MinIO — приватные префиксы
  (шаблонные медиа, музыка, рендеры/черновики) в существующем bucket; публичных URL и
  публичного bucket нет; бинарники не в БД; выдача через API.
- Надёжность: concurrency 1, очередь/лимит, timeout, retry с backoff и лимитом,
  idempotency по job+draft-версии, lease/heartbeat/sweep, восстановление зависших,
  частичный файл не `ready`, временные файлы очищаются; ошибка не оставляет job/draft в
  вечном processing; ffprobe проверяет параметры/аудио и отклоняет несоответствие.
  Платное генеративное видео/TTS/замена лица не используются.
- Шаблоны: TemplateSpec (`template-design.md`): id/version/title/category/language/
  durationSec≤30/sceneCount 3–6/9:16 1080×1920 30 fps/tags/slots (kind/required/
  maxChars/description)/style/palette/fonts/logo/authorVideo/musicMood/rights/source/
  examples/status draft/active/archived; 10–20 active, 2–3 категории; версии
  неизменяемы (`template_versions`), текущая — в `templates` (S1); owner-only
  управление; author — чтение активных (`reviewer` не активируется); совместимость со
  сценарием/раскадровкой (слоты/лимиты/сцены/длительность/права) проверяется до
  рендера; несовместимость — явная ошибка, без молчаливой обрезки/подмены.
- Музыка: `music_tracks` (10–20 active; title/artist/mood/duration/mime/size/checksum/
  storage_key/rights/подтверждение/status), файл — приватный S3; owner управляет,
  author выбирает/заменяет активный трек; замена — новая draft-версия; `without_music`
  создаётся всегда, `with_music` — только если трек выбран (без трека — только
  `without_music`, не пустой файл); права — ответственность пользователя; без поиска/
  скачивания трендовой музыки и автопубликации.
- Ревью/экспорт: `drafts`/`draft_versions` (immutable; manifest; файлы/checksums/
  ffprobe; статусы), `reviews` (append-only; `decided_by` — owner; approve/reject с
  причиной, reject без причины запрещён; автор не одобряет свой черновик; `reviewer`
  не активируется; повтор решения — 409), `exports` (approved; with_music/without_music
  по фактически созданным вариантам; через API); rework — новая версия, старая
  неизменяема; job-снимок не меняется;
  новая AI-генерация — новый job (S2 `jobs.revise`/`POST /v1/jobs`); human-in-the-loop
  обязателен; автопубликации нет; мобильный approve — S4.
- Preview до approve (решение 2026-12-18): `GET /v1/drafts/{id}/versions/{version}/
  preview` — read-only inline-поток из S3/MinIO через API; owner (ревью) и author своего
  черновика, чужие/недоступные — 401/403/404; `variant=with_music|without_music`
  (по умолчанию `with_music`, если создан, иначе `without_music`); `Content-Type:
  video/mp4`, `Content-Disposition: inline` (не attachment), `Accept-Ranges: bytes`;
  Range 206/416; не создаёт `exports`, не эмитит `export.generated/downloaded`, не даёт
  разрешение на скачивание; отдельного download-draft нет; trace/аудит
  `draft.version.previewed`; скачивание/экспорт — только после approve; observer к
  ревью/preview не относится. Новых таблиц/миграций preview не требует.
- Web/Android: S1/S2-экраны/контракты сохранены; web — полный S3 (шаблоны/музыка/
  рендер/ревью с read-only preview до approve, экспорт); Android — выбор активного
  шаблона S3 и статус/результат job/черновика в объёме контракта (preview — только если
  уже используется общий endpoint, без новых mobile review/preview-экранов);
  approve/rework/owner-библиотеки — не в S3/S4; один API/generated client; старый APK
  работает.
- **Sprint 3.5 (ADR-023, §22):** для 4 типов (`photo_slideshow`, `meme_caption`,
  `author_intro_memes`, `quote_card`) рендер — Remotion (бандл + Chromium + шрифты в
  образе worker); одна параметризованная композиция на тип, экземпляр = конфиг;
  RenderManifest v2; фиксированные медиа шаблонов по сценам; preview/approve/export
  остаются новым путём. ffmpeg — только для кодирования/аудио/транскода. Legacy-
  шаблоны вне 4 типов не поддерживаются (Q-S35-1=B); legacy v1/ffmpeg-путь рендера,
  старые job/draft/v1-манифесты не требуются.
- **Media-RAG (2026-12-20, ADR-025, §24; D-1.1=A, D-1.2=A):** только для новой версии
  шаблонов/новых job storyboard строит LLM с tool-поиском (`storyboard.v3`), backend-
  mapping для новых job не вызывается; 4 read-only поисковых инструмента, allowlist 12;
  поиск — общий in-process модуль в API/worker (без MCP/внутреннего HTTP), медиа — из
  приватного S3-префикса, локальные e5/768. S1–S3/S3.5-история, старые job/снимки/
  шаблоны/`template_media`/`music_tracks` сохраняются и не переписываются.

### 21.7 Данные и миграции S3 (аддитивно, кроме S2-amendment)

Новые таблицы: `template_versions`, `music_tracks`, `drafts`, `draft_versions`,
`render_runs`, `reviews`, `exports`, `monitoring_reports`, `monitoring_alerts`,
`monitoring_deliveries`, `monitoring_observer_runs`. `reviews` — `decided_by` (owner),
`reviewer` не активируется. Observer audit (`monitoring_reports/alerts/deliveries/runs`)
пишется только через внутренний endpoint API с `OBSERVER_SERVICE_TOKEN`; observer не
имеет прямого доступа к бизнес- и audit-таблицам; его pg-boss-роль — только на очередь
`reels-observer`.
S1/S2-таблицы (`users`, `profiles`, `tone_settings`, `prompts`, `prompt_versions`,
`templates`, `jobs`, `job_ideas`, `job_selections`, `job_artifacts`, `job_events`,
`ai_exchanges`, `queue_outbox`, `worker_heartbeats`, `assistant_*`, `rag_*`) и их
данные/seed не переписываются; при необходимости — только аддитивные nullable-поля с
обоснованием. Миграции S3 — новые таблицы/колонки/индексы; старые миграции не
редактируются; down-миграции автоматически не применяются; повторный bootstrap
идемпотентен. **Исключение — S2-amendment:** отдельная forward-миграция
`vector(1536)` → `vector(768)` и HNSW 768; безопасный путь — промежуточная nullable-
колонка/новый индекс, переиндексация существующих RAG-документов, переключение чтения;
удаление старой колонки/индекса — отдельной последующей миграцией; тексты/страницы/
`char_start`/`char_end`/`chunk_id`/цитаты сохраняются. 3НФ; JSONB — только manifest/
payload/гибкие снимки; бинарники — S3. Preview draft-версии (2026-12-18) не добавляет
таблиц/колонок/миграций и не пишет в `exports`; использует существующий storage key
версии (`with_music_storage_key?`/`without_music_storage_key`).
Индексы под мониторинг (created_at/профиль/статус/trace) и версии/рендеры — аддитивные.
S1/S2-контракты/снимки/события/8 tools не ломаются (история S2/S3; для новой версии/
новых job — ADR-025/§24: allowlist 8→12, 4 read-only поисковых инструмента,
`storyboard.v3`; S1–S3/S3.5-история и старые job не переписываются);
регрессия/contract/seed проверяются
в CI. Подробности полей — `tz-sprint-03.md` §5.

### 21.8 Env и секреты S3

Имена (значения — только VPS/секреты; `.env` не читается/не печатается): `METRICS_ENABLED`,
`WORKER_METRICS_PORT`, `PROMETHEUS_IMAGE`, `GRAFANA_IMAGE`, `PROMETHEUS_RETENTION`,
`PROMETHEUS_SCRAPE_INTERVAL`, `GRAFANA_ADMIN_USER`, `GRAFANA_ADMIN_PASSWORD`,
`GRAFANA_ROOT_URL`, `MONITORING_AGENT_TOKEN`, `MONITORING_API_URL`,
`OBSERVER_SERVICE_TOKEN`, `OBSERVER_DATABASE_URL`, `OBSERVER_AUDIT_API_URL`,
`OBSERVER_HEALTH_PORT`, `OBSERVER_METRICS_PORT`,
`OBSERVER_SCHEDULE_CRON`, `OBSERVER_REPORT_PERIOD_HOURS`, `OBSERVER_QUEUE_NAME`,
`MONITORING_ERROR_RATE_THRESHOLD`, `MONITORING_ERROR_RATE_WINDOW_SEC`,
`MONITORING_ALERT_MIN_REQUESTS`, `MONITORING_BUDGET_ALERT_RATIO`,
`MONITORING_ALERT_COOLDOWN_SEC`, `MONITORING_AUDIT_RETENTION_DAYS`,
`MONITORING_REPORT_CHANNEL` (фиксирован `telegram`), `TELEGRAM_BOT_TOKEN`,
`TELEGRAM_CHAT_ID`, `MONITORING_DELIVERY_TIMEOUT_MS`, `RENDER_QUEUE_NAME`,
`RENDER_CONCURRENCY`, `RENDER_TIMEOUT_MS`, `RENDER_MAX_ATTEMPTS`, `RENDER_LEASE_MS`,
`RENDER_HEARTBEAT_MS`, `RENDER_SWEEP_INTERVAL_MS`, `RENDER_TMP_DIR`, `FFMPEG_PATH`,
`FFPROBE_PATH`, `S3_MEDIA_PREFIX`, `MUSIC_MAX_FILE_BYTES`, `MUSIC_ALLOWED_MIME`,
`TEMPLATE_MAX_ACTIVE`, `TEMPLATE_MAX_SCENES`, `TEMPLATE_MAX_DURATION_SEC`.
S2-amendment: `EMBEDDING_PROVIDER` (local, не openai; ONNX — реализация провайдера;
тесты/CI — `local` или `fake`), `EMBEDDING_MODEL`
(`intfloat/multilingual-e5-base`), `EMBEDDING_MODEL_REVISION`, `EMBEDDING_MODEL_PATH`,
`EMBEDDING_MODEL_SHA256`, `EMBEDDING_DIMENSIONS=768`, `EMBEDDING_MAX_TOKENS=512`,
`EMBEDDING_QUERY_PREFIX`, `EMBEDDING_PASSAGE_PREFIX`, `EMBEDDING_BATCH_SIZE`,
`EMBEDDING_TIMEOUT_MS`, `EMBEDDING_MAX_RETRIES`, `EMBEDDING_RETRY_BASE_MS`,
`EMBEDDING_ONNX_THREADS`; `OPENAI_EMBEDDING_*`/обязательный `OPENAI_API_KEY` не действуют.
S1/S2-переменные и их смысл сохраняются (кроме embeddings). Секреты
(`GRAFANA_ADMIN_PASSWORD`, `MONITORING_AGENT_TOKEN`, `OBSERVER_SERVICE_TOKEN`,
`OBSERVER_DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `LLM_API_KEY`,
S3-ключи) — только VPS/CI-секреты (CI — fake/тестовые приёмники); не в GitHub/CI/APK/
web/репозитории/логах/отчётах; `LLM_PROVIDER=fake`/`EMBEDDING_PROVIDER=fake` в
production запрещены. Observer не получает `OPENAI_API_KEY`/`LLM_API_KEY` (LLM в S3
observer не используется); его `OBSERVER_DATABASE_URL` — роль только на pg-boss-очередь.
Полная таблица — `tz-sprint-03.md` §7 и `amendments/2026-12-18-rag-e5-base.md`.

### 21.9 CI, тесты и приёмка S3

- CI: promtool check config/rules; provisioning Grafana; compose-config (включая
  observer); `/metrics` smoke; typecheck/lint/unit/integration/contract-drift;
  S1/S2-regression; миграции additive/повторный bootstrap (S2-amendment — отдельная
  forward-миграция 1536→768); secret-scan (репозиторий/логи/веб-бандл/APK); fake-режимы;
  prod-ключи не нужны, тестовый MinIO — эфемерный; e5-base/768 — локальный артефакт/
  кэш образа, без сети HF/OpenAI. На S3 — тесты render/template/music/review/preview/
  export/monitoring/observer/alerts/degradation/e5-base/768/миграция/переиндексация.
- Web: Playwright/smoke — шаблоны/музыка, подтверждение раскадровки/рендер, версии,
  preview draft-версии до approve (inline, без attachment/export/download-draft),
  ревью/approve/reject/rework, скачивание/экспорт только после approve;
  мониторинг/dashboard — owner; Android: APK, выбор шаблона, статус/результат; без
  approve/review (S4) и новых mobile review/preview-экранов.
- Приёмка на VPS: реальный ffmpeg/ffprobe, приватный S3, реальный DeepSeek (LLM S2),
  локальная e5-base/768 (S2-amendment; без OpenAI), Prometheus/Grafana/observer, отчёт/
  алерты, намеренная поломка в согласованном окне; preview draft-версии до approve и
  скачивание только после approve; live не подменяется fake; следы — видео, код,
  протокол, метрики/ids/trace, скриншоты, CI run, SHA APK. Сценарии —
  `scenarios-sprint-03.md` S3-01…S3-22.

### 21.10 Последствия для архитектуры

- +3 сервиса (Prometheus, Grafana, отдельный observer) и 2 volumes; +instrumentation
  API/worker/observer;
  +provisioning/CI; +RAM/диск (лимиты/retention); готовность приложения не зависит от
  мониторинга. Без Redis/ClickHouse/Alertmanager/внешних SaaS; приватность сохранена.
- S1/S2-контракты/снимки/события/8 tools не ломаются (история S2/S3; для новой версии/
  новых job — ADR-025/§24: allowlist 8→12, LLM-storyboard с tool-поиском,
  `storyboard.v3`; S1–S3/S3.5-история и старые job не переписываются);
  S3-таблицы/endpoints/поля
  аддитивны; миграции S3 аддитивны; исключение — отдельная forward-миграция
  S2-amendment 1536→768 (промежуточная колонка/индекс, переиндексация, переключение;
  удаление старой колонки отдельной миграцией), применённые миграции не редактируются.
  Агент-наблюдатель read-only, не промпт-аналитик; audit — только через внутренний
  endpoint; автоприменение запрещено. S4 (мобильный approve, success/acceptance/rework,
  стабилизация) и S5 не начаты.
- Оценка S3 14–18 ч; неделя 42–49 ч в пределах лимита до 49 ч (Q-S3-3, решение
  2026-12-18; ранее 36–42 ч). S4/S5 не переоткрываются и не сокращаются; Must не
  сокращается. Формат Day 33 — видео + код.

### 21.11 Решения и следующий шаг

- Решения пользователя 2026-12-18 зафиксированы и открытых продуктовых вопросов по S3
  не оставляют: Q-S3-1=A (отдельный сервис observer + owner-only read-only
  `/v1/monitoring/ask`; S2-помощник/8 tools не меняются); Q-S3-2=Telegram-бот владельца
  только для исходящих отчётов/алертов, вопросы — через web/API, не через бота;
  Q-S3-3=лимит до 49 ч (S3 14–18 ч, итог 42–49 ч), S4/S5 не трогать, Must не сокращать.
  S2-amendment: локальная e5-base/768, OpenAI не используются; ревью — owner, `reviewer`
  не активируется; observer audit — только через внутренний endpoint; LLM observer не
  используется; preview draft-версии до approve (2026-12-18): read-only inline, без
  attachment/export/download-draft, скачивание/экспорт — только после approve; observer
  к ревью/preview не относится. Стек Prometheus + Grafana + observer зафиксирован
  (ADR-016/ADR-022).
- Следующий шаг: ревью preview — OK (2026-12-18) по `tz-sprint-03.md`,
  `scenarios-sprint-03.md`, `docs/architecture.md`, `sprint-03-day33.md`; сценарии
  согласованы, блок «Сценарии: согласованы» получен; preview-реализация разрешена;
  прежние OK/блок — история.
- Нужны 10–20 шаблонов с правами, 10–20 треков, `ffmpeg`/`ffprobe` в worker-образе,
  секреты канала/agent token — только VPS; доступ к VPS/CI — по текущим правилам.

## 22. Sprint 3.5 (Remotion-рендер и визуал)

Версия §22: v1.3 (2026-12-18; D-13/D-14/D-15, Q-S35-4/5/6, B-S35-v1.2-1=A,
B-S35-v1.2-2, MVP-правило). S1–S3-архитектура (§1–§21) и критерии не
переписываются; ADR-018 в части рендера заменён ADR-023 (история сохранена).
Решения 2026-12-18: Q-B1…Q-B11; Q-S35-1=B (каталог 4 типов; legacy не требуется),
Q-S35-2=A (новый короткий demo), Q-S35-3=A (минимальный owner-контур), Q-S35-4=B,
Q-S35-5, Q-S35-6; B-S35-v1.2-1=A (шаблон/версия фиксируются при создании job),
B-S35-v1.2-2 (legacy-требования отменены); Q-B11=B (новый объём/превышение лимита
49 ч приняты); Q-B10 открыт. MVP-правило: обратная совместимость с legacy v1/v2,
старыми job-снимками, старым APK и прежней функциональностью не требуется; старые
решения могут быть заменены/удалены.

### 22.1 Контур и цель

- Отладка текущего функционала + визуал рендера: 4 типа Remotion
  (`photo_slideshow`, `meme_caption`, `author_intro_memes`, `quote_card`), нормативный
  дизайн-код (`design-code.v1`; v2 для quote_card v6 — F-09/F-12/B) и исправление переполнения текста/safe zones,
  фиксированные медиа шаблонов по сценам, интеграция в job/render/RenderManifest и
  preview/export, новый короткий demo.
- AI-конвейер создания шаблонов не реализуется (Q-B8); AI-анализ видео/ASR/vision/OCR
  не подключается; F-08 — 2 slot-ready-варианта сценария; для S3.5/старых job —
  backend mapping без LLM-storyboard. **Для новой версии (2026-12-20, ADR-025/§24,
  D-1.1=A) storyboard-часть F-08 заменена:** новые job получают LLM-storyboard с
  tool-поиском (`storyboard.v3`), backend-mapping не вызывается; S3.5-история и старые
  job/снимки не переписываются. S2-помощник/RAG не «неизменны» с 2026-12-19 (F-15/F-16,
  ADR-024); 8 tools/pending/confirm/DeepSeek сохраняются для S2-истории; для новой
  версии allowlist 8→12 (D-1.2=A); S1–S3 критерии не переписываются.
- Одна параметризованная композиция на тип; экземпляр шаблона = неизменяемая версия
  с конфигом (сцены, медиа, тайминги, слоты, палитра, шрифты, переходы); новый
  экземпляр того же типа не требует нового кода/рендерера.

### 22.2 Рендер и worker

- `apps/renderer` (рабочее имя) — пакет 4 Remotion-композиций и общих типов props;
  `remotion`/`@remotion/bundler`/`@remotion/renderer` (и React) закреплены в
  `pnpm-lock.yaml`; бандл собирается в образ worker на этапе сборки.
- В образе worker: Node 20, собранный бандл, Chromium/Chrome Headless Shell с
  библиотеками, шрифты с кириллицей (`DejaVu Sans`, `Liberation Sans`, проектные),
  ffmpeg/ffprobe. В рантайме браузер/шрифты/бандл не скачиваются.
- Поток: `reels-render` (один рендер одновременно) → проверка manifest v2 → загрузка
  медиа из приватного S3 во временный каталог с проверкой SHA-256 (видео при
  необходимости транскодируется ffmpeg в Chromium-совместимый формат без звука) →
  Remotion renderer с типизированными props (1080×1920, 30 fps, H.264, ≤30 с,
  video-only) → при выбранном треке ffmpeg собирает `with_music` (как S3) →
  ffprobe → приватный S3 → `ready`/`failed`; временные файлы очищаются; lease/
  heartbeat/sweep/retry/idempotency сохраняются.
- Детерминизм: без `Math.random`/времени/внешней сети; seed из `manifest.checksum`/
  `job_id`; закреплённые версии Remotion/Chromium/шрифтов/бандла/дизайн-кода;
  одинаковый вход — одинаковый визуальный результат/тайминги.
- Chromium — non-root, без внешней сети; `--no-sandbox` только при зафиксированном
  риске; контейнер не публикует браузер/порт; медиа/URL/код/фильтры от модели/
  пользователя запрещены.
- Ресурсы: замер 30-с ролика (время/RAM/CPU/размер образа) и сравнение с ffmpeg;
  `mem_limit: 1536m` проверяется; при нехватке — поднять лимит (2–2,5 ГБ) или вынести
  отдельный render-worker; VPS 4 vCPU/8 GB; CI-тест короткой композиции.
- ffmpeg остаётся для кодирования/музыки/транскода; для 4 типов — только Remotion.
  Legacy v1/ffmpeg-путь рендера и legacy-шаблоны не требуются (Q-S35-1=B; MVP-правило).
  ADR-023 — см. §15/§22.5.

### 22.3 Данные, API, каталог

- Новая таблица `template_media` (профиль, kind photo/video/meme/author_video,
  storage_key, mime, size, checksum, width/height/duration_sec, права/подтверждение,
  status active/archived, created_by/created_at/updated_at, idempotency); бинарники —
  только S3/MinIO; удаление запрещено, только архив.
- `template_versions.spec` (JSONB) получает `composition_type`,
  `design_code_version`, `composition` (сцены, медиа по сценам, текстовые слоты/роли,
  переходы, фон; `mute=true`) и согласованные текстовые лимиты; новые версии 4 типов —
  только текстовые слоты; медиа задаются сценами. Legacy-версии/поля и обратная
  совместимость не требуются.
- `draft_versions.manifest` получает `render-manifest.v2` (движок, тип, версии
  шаблона/бандла/дизайн-кода, safe zones, сцены/слоты/медиа, музыка, выход,
  allowlist-операции, checksum); для 4 типов — Remotion; legacy v1/ffmpeg-манифесты и
  старые job-снимки не требуются; без молчаливой подмены движка.
- API: `POST/GET /v1/template-media`, `GET /v1/template-media/{id}`,
  `GET /v1/template-media/{id}/file`, `PATCH /v1/template-media/{id}` (owner-only);
  `POST /v1/templates`, `POST /v1/templates/{id}/versions` получают
  `composition_type`/`design_code_version`/`composition`; роли `owner`/`author` не
  расширяются; `reviewer` не активируется; старый APK/обратная совместимость API не
  требуются. Для 4 типов шаблон/версия фиксируются при создании job и не меняются на
  подтверждении/рендере; смена шаблона там отклоняется. Для S3.5/старых job storyboard
  для 4 типов строит backend из замороженного шаблона; модель генерирует 2
  slot-ready-варианта сценария, backend маппит выбранный в текстовые слоты; отдельного
  LLM-storyboard нет. **Для новой версии (2026-12-20, ADR-025/§24, D-1.1=A) новый job
  получает LLM-storyboard с tool-поиском; 2 slot-ready-варианта/выбор/ревизия
  сохраняются; backend-mapping для новых job не вызывается.** CTA пишет
  модель, запрещены призывы «сохрани/поделись» (список словоформ — TZ §2.6);
  preview/approve/export/медиа-функции остаются новым путём.
- Каталог 4 типов: активны только 4 типа; legacy-шаблоны вне 4 типов не
  поддерживаются и могут быть удалены/архивированы; маппинг/конвертация legacy и
  старые job/draft/v1-манифесты не требуются. Seed: `quote_card`/`quote_micro` →
  `quote_card` новой версии (цветной фон, 3/4 сцены, текстовые слоты, согласованные
  `maxChars`).
- Дизайн-код: `design-code.v1` фиксирует safe zones 250/350/60, шкалу шрифтов,
  интерлиньяж, лимиты строк/высоты, минимальный шрифт 42 px, контраст ≥4.5:1,
  подложки/скрим, позиции слотов 4 типов, переходы cut/fade/slide/wipe/zoom, сетку;
  `design-code.v2` (quote_card v6, F-09/F-12/B) — list-роль/нумерация, висячий отступ
  ≥48 и фактический по ширине маркера (71–94 px), единый layoutText/SceneRenderer/
  RenderManifest; quote 48–88/5–6, cta 42–72/3, source/caption две зоны в одной сцене
  (y 250..830/870..1450, не ниже 42), maxChars static B2 (v6 120/80/80/60) + layoutText;
  `docs/template-design.md` синхронизирует продукт; design-code/эталоны — по полному
  делегированию владельца 2026-12-20 (визуальный риск принят); эталонные кадры/
  фикстуры — в CI/приёмке.

### 22.4 Безопасность, наблюдаемость, ресурсы

- Фиксированный бандл, типизированные и провалидированные props; модель/пользователь
  не поставляют код/URL/пути/фильтры/медиа; неизвестные типы/операции отклоняются;
  бандл/браузер не публикуются; медиа — приватный S3 с checksum; секреты — только
  окружение/VPS/CI; `.env` не читается/не печатается; ПД/152-ФЗ учитываются.
- Наблюдаемость: render-события/логи фиксируют движок, тип/версию шаблона,
  версию дизайн-кода/бандла, длительности, коды ошибок, отказы валидации, retry;
  метрики low-cardinality; тексты/секреты/ПД не логируются; без дублей событий.
- Ресурсы/эксплуатация: VPS 4 vCPU/8 GB, worker 1536m → замер; при нехватке — лимит/
  render-worker; образ/CI собираются с Chromium/бандлом/шрифтами; bootstrap/deploy
  поддерживают зависимости; health/readiness и сервис не деградируют; лицензия
  Remotion (частное лицо/до 3 человек; иное — отдельное решение) проверена.

### 22.5 Границы, legacy, оценка

- MVP-правило 2026-12-18: обратная совместимость с legacy v1/v2, старыми
  job-снимками, старым APK, старыми контрактами и прежней функциональностью не
  требуется; старые решения могут быть заменены/удалены. В частности, отменены:
  S1–S3-совместимость, чтение старых job/draft/v1-манифестов, только аддитивные
  API/миграции, перевод owner-шаблонов вне seed, неизменность S2-помощника/8 tools/
  RAG/pending/confirm/DeepSeek, «API-изменения аддитивные».
- Текущие preview/approve/export/медиа-функции S3 остаются новым путём; это не
  legacy-регрессия. S1–S3 критерии, ТЗ и сценарии задним числом не переписываются и
  остаются историей. `USER_ROLES`/seed/роль `reviewer` не расширяются; мобильные
  изменения не входят; S4/S5 и Day 34/35 не начинаются.
- Оценка Sprint 3.5 — 21–29 ч (дизайн-код/текст 2–3, каталог/новая версия seed 1–2,
  Remotion в worker 3–4, медиа-модель 3–4, 4 композиции 7–9, интеграция/тесты 3–4,
  demo/доки/deploy 2–3); Day 34 — 10–14 ч после; Day 35 не входит; превышение лимита
  49 ч принято (Q-B11=B); ранее принятый итог недели — 42–49 ч (прежняя карта; Q-B10).
  Решения Q-S35 оценку не меняют.
- Must Sprint 3.5 (4 типа, дизайн-код/текст, медиа шаблонов, интеграция
  render/job/manifest/preview/export, demo, безопасность) не сокращается без явного
  решения пользователя; legacy/S1–S3-совместимость в Must не входит; Q-B10 (карта
  S4/S5 в `sprints/README.md`) остаётся открытым.

### 22.6 Следующий шаг

- ТЗ/сценарии Sprint 3.5 v1.5 (post-test) обновлены по F-01/F-04/F-06…F-17 и
  синхронизированы; сценарии согласованы (основание: решение владельца о полном
  делегировании design-code/эталонов 2026-12-20); следующий шаг — ревью старшего
  (документ). `tz-sprint-3.5.md` и `scenarios-sprint-3.5.md` — `согласовано: да`.
  План `sprint-03.5.md`.
- Нужны фиксированные медиа с правами или явным `owner_risk` (общее исключение
  F-11/v1.5; основание/кто/когда/аудит, не `rights_confirmed=true`) и активные шаблоны
  4 типов (минимум по одному
  каждого типа; 10–20 активных шаблонов/треков — зависимость S3); доступ к VPS/CI — по
  текущим правилам; `.env` не читается/не печатается; push — только по прямой команде
  пользователя.

## 23. Post-test v1.5 (2026-12-19, ADR-024): S2-синхронизация

- **F-15:** единый assistant-чат; отдельный RAG-чат/`rag-chat` view удаляется (API —
  удалён/410); библиотека/загрузка/индексация/поиск/цитаты сохраняются; внутренний
  `knowledge.search` (алиас `search-document`; MCP позже); вложения/статьи из чата —
  только owner; поиск по содержательным/библиотечным вопросам — всегда, служебные —
  без поиска, модель может вызвать поиск; fallback «в библиотеке не найдено/ответ без
  опоры на документы» с явной пометкой; старые RAG-треды удаляются (не архив/не
  read-only); `jobs.create` через pending/confirm; 8 tools/allowlist/safety/pending
  сохраняются (история S2/S3; для новой версии — ADR-025/§24: 8→12, 4 read-only
  поисковых инструмента; S2/S3-история не переписывается).
- **F-16:** per-user style: таблицы `user_style_profiles`/
  `user_style_profile_versions`; 3 уровня; LLM+предпросмотр; style layer в system
  idea/script/storyboard и assistant, **не в RAG**; temperature — параметр; миграция
  из `tone_settings`/профильных настроек; safety/запрет копирования выше.
- **F-17:** ProfilePanel скрыт из основного UI; API/данные/промпты/дисклеймер
  сохранены; технические детали — owner-only/отдельный раздел.
- **F-08:** 2 slot-ready-варианта сценария/выбор/ревизия новой версией; для S3.5/старых
  job — backend mapping без отдельного LLM-storyboard; статус `awaiting_script`.
  **Для новой версии (2026-12-20, ADR-025/§24, D-1.1=A) storyboard-часть заменена:**
  новые job — LLM-storyboard с tool-поиском; S3.5-история и старые job не переписываются.
- **F-09/F-12:** design-code.v2 (quote 48–88/5–6, cta 42–72/3, source/caption две зоны
  в одной сцене B, safe zones 250/350/60, list-роль, maxChars static B2, эталоны).
- **F-14:** provider_code/type/status в assistant events/API; allowlist/8 tools/safety/
  pending не меняются (история S2/S3; для новой версии — ADR-025/§24: 8→12, 4 read-only
  поисковых инструмента; S2/S3-история не переписывается); F-11 owner_risk — общее
  исключение из всех проверок прав (основание/кто/когда/аудит), не `rights_confirmed=true`.
- S1–S3 критерии/контракты не переписываются; S2-архитектура синхронизирована
  ADR-024/§23; сценарии v1.5 согласованы (основание: решение владельца о полном
  делегировании design-code/эталонов 2026-12-20).
- **Media-RAG (2026-12-20, ADR-025, §24):** решения D-1.1=A/D-1.2=A применяются только к
  новой версии/новым job; F-08 в части storyboard и критерий «ровно 8 tools» заменены
  для них; S1–S3/S3.5-история, старые job/снимки/шаблоны и `template_media`/
  `music_tracks` сохраняются и не переписываются.

## 24. Media-RAG (2026-12-20, ADR-025): поиск медиа и LLM-storyboard с tool-поиском

Версия §24: v1.1 (2026-12-20; уточнение MR-16). Решения пользователя D-1.1=A, D-1.2=A
(`requirements.md` §15.7); ТЗ — `learn/final-project/tz-media-rag.md`; сценарии —
`learn/final-project/scenarios-media-rag.md` (согласованы 2026-12-20 19:55, повторно
20:10 и 22:05); amendment — `learn/final-project/amendments/2026-12-20-media-rag-adr-025.md`;
уточнение §2 (новый job только по шаблону с `storyboard_mode="llm_tools"`, отказ на
создании) — `learn/final-project/amendments/2026-12-20-media-rag-adr-025-new-job-old-template.md`.
Раздел аддитивный: S1–S3/S3.5-архитектура (§1–§23) сохраняется; изменения §7.2/§21.6/
§21.7/§21.10/§22.1/§22.3/§23 и ADR-017/024 относятся **только** к новой версии/новым job
и не переписывают историю, старые job/снимки/шаблоны и `template_media`/`music_tracks`.

- **Границы версии.** Новый job использует только версию шаблона с `storyboard_mode:
  "llm_tools"`, media-слотами, `duration_range`, `transition_options`, `audio_policy`;
  метка job — `storyboard_engine: "llm_tools"`; `storyboard.v3`/`render-manifest.v3` —
  рабочие имена. Новый job по активной старой версии без этих полей (включая
  S3.5-шаблоны) — явная ошибка **на создании** (все пути: `POST /v1/jobs`, confirm
  pending `jobs.create`/`jobs.revise`, `jobs.revise` с `parent_job_id`):
  `TEMPLATE_STORYBOARD_MODE_UNSUPPORTED` (422); неполная `llm_tools`-схема —
  `TEMPLATE_INVALID`; archived — `TEMPLATE_INCOMPATIBLE`. Job/снимок не создаются,
  событие `job.created` не пишется, backend-mapping не запускается, молчаливая замена
  шаблона/версии/движка запрещена; автоматическая конвертация не требуется. Старые job
  живут и не переписываются. Backend-mapping для новых job не вызывается; F-08
  script-first (2 slot-ready-варианта, выбор, ревизия) сохраняется.
- **Allowlist/tools.** 8 прежних tools + 4 read-only поисковых = 12
  (`search_music`, `search_video_memes`, `search_photo_memes`, `search_photo_images`).
  Без pending/confirm/записи; `profile_id`/роль/лимиты серверные; топ-5 фиксирован.
  Существующие 8 tools/pending/confirm/safety сохраняются; критерий «ровно 8 tools»
  действует для S2/S3-истории и заменён для новой версии (D-1.2=A).
- **Поиск.** Общий in-process модуль-библиотека: в процессе API (assistant-чат) и в
  процессе worker (storyboard-этап), без внутреннего HTTP-хопа, MCP и нового сервиса.
  Гибрид: локальные e5/768 (S2-amendment) + PostgreSQL FTS + RRF → топ-5; раздельные
  пороги; фильтры active/kind/toxic/NSFW; `archived` не выдаётся. Внешние поиски,
  rerank/аудио-эмбеддинги и `OPENAI_API_KEY` не используются. Worker входит в замер
  RAM/CPU.
- **Данные/S3.** `media_assets`, `media_asset_texts`, `media_search_index` — аддитивно;
  бинарники — только существующий приватный S3/MinIO bucket + новый приватный префикс;
  в БД — `storage_key`/checksum/mime/size/метаданные; публичных URL нет; выдача через
  API; owner-импорт/права/`owner_risk`, author на `/v1/media-library/*` — 403;
  импорт/индексация идемпотентны; API/worker не скачивают медиа из внешней сети
  (AI-вызовы сохраняются).
- **Storyboard/render.** Storyboard-этап — асинхронный worker, tool-loop модели;
  `asset_id` только из результатов текущего generation; видео целиком (trim/in/out/
  скорость запрещены), сумма ≤30; аудио 0/1 с `start_sec` 0 или смены кадра; тексты —
  только из выбранного script; CTA/safety/инварианты; валидация backend и retry с
  обратной связью; лимиты tool-вызовов/раундов/таймаута/бюджета. Превью/подтверждение
  человеком до рендера; RenderManifest v3 из валидированного storyboard; preview/approve/
  export — по S3/S3.5; `reviewer` не активируется.
- **Env (рабочие имена, без значений):** `S3_MEDIA_LIBRARY_PREFIX`,
  `MEDIA_IMPORT_MAX_FILE_BYTES`, `MEDIA_IMPORT_MAX_BATCH_FILES`,
  `MEDIA_IMPORT_ALLOWED_IMAGE_MIME`, `MEDIA_IMPORT_ALLOWED_VIDEO_MIME`,
  `MEDIA_IMPORT_ALLOWED_AUDIO_MIME`, `MEDIA_CANDIDATE_LIMIT`, `RRF_K`,
  `MEDIA_VECTOR_MIN_SCORE`, `MEDIA_LEXICAL_MIN_RANK`, `MEDIA_MUSIC_MIN_SCORE`,
  `MEDIA_SEARCH_TIMEOUT_MS`, `STORYBOARD_MAX_TOOL_CALLS`, `STORYBOARD_MAX_ROUNDS`,
  `STORYBOARD_TIMEOUT_MS`. Переиспользуются `EMBEDDING_*` (local e5/768), `S3_*`,
  `LLM_*`/`AI_*`, `AI_MAX_ATTEMPTS`, `AI_DAILY_BUDGET_USD` и действующие render/env;
  полный перечень — в контракте/`.env.example` без значений. `.env` не читается/не
  печатается; секреты — только VPS/CI.
- **История.** S1–S3/S3.5-критерии, ТЗ, сценарии, статусы, старые job/снимки/черновики,
  `storyboard.v2`/`render-manifest.v1/v2`, старые шаблоны и `template_media`/
  `music_tracks` сохраняются и не переписываются; новый job не смешивает новый пул с
  пользовательской библиотекой.

## 25. Day 34 (Sprint 4, 2026-12-21): кэш AI-ответов в PostgreSQL, лимиты, роутинг моделей

Датированная запись (ADR, проект решения). Статус: документ, `согласовано: да`
(гейт «Сценарии: согласованы» закрыт по делегированию 2026-12-21 01:55; ревью
старшего — OK 2026-12-21). Раздел
аддитивный: §1–§24 и S1–S3/S3.5-критерии не переписываются. ТЗ —
`learn/final-project/tz-day34.md`; сценарии — `scenarios-day34.md`; план —
`sprints/sprint-04-day34.md`; требования — `requirements.md` §16.

- **Решение 1 — кэш в PostgreSQL, без Redis.** Повторяющиеся AI-ответы кэшируются в
  таблице `ai_response_cache` (аддитивная миграция `0014`; `cache_key` = sha256 от
  провайдера/фактической модели/temperature/max_tokens/схемы/messages/tools-флага;
  TTL `AI_CACHE_TTL_SEC`, лимит `AI_CACHE_MAX_ENTRIES` с вытеснением старейших по
  `last_used_at`; purge истёкших — worker sweep). Redis не вводится (ADR-004/009,
  §1/§12: один VPS, одна БД, без новых сервисов). Область — все вызовы `LlmClient`
  (job idea/script/repair/storyboard, assistant, style preview); запись — только
  после валидного ответа; hit пишет `ai.cache.hit` с `cost_usd=0` (провайдер не
  вызывается), `jobs.cost_usd` не растёт; fake-режим — кэш выключен (`AI_CACHE_ENABLED`);
  кэш не отдаётся через API/логи; шифрование — вне объёма; кэш эмбеддингов/поиска
  медиа — вне Day 34. Метрика `reels_ai_cache_requests_total{result,kind,stage}`
  (без high-cardinality).
- **Решение 2 — лимиты и бюджет (in-process, без Redis).** `RATE_LIMIT_AI_PER_MIN`
  (20/мин, per-user, скользящее окно) на `POST /v1/jobs`, `POST /v1/assistant/chat`,
  `POST /v1/style-profile/preview`, `POST /v1/knowledge/reindex` (+ `documents/:id/
  reindex`, revise/select-script при LLM): 429 `RATE_LIMITED` + `Retry-After` (новый
  аддитивный код). Идемпотентный replay (`Idempotency-Key`) не отклоняется и лимит не
  расходует — проверка после replay-проверки. Дневной бюджет `AI_DAILY_BUDGET_USD`
  (UTC) проверяется до создания job в `POST /v1/jobs` (429 `BUDGET_EXCEEDED`,
  `resets_at` 00:00 UTC, `Retry-After`) и до каждого LLM-вызова (как сейчас);
  `AI_JOB_BUDGET_USD` — без изменения. Счётчики in-process приемлемы для одного
  инстанса API; при нескольких инстансах — ограничение документируется (Redis не
  добавляется).
- **Решение 3 — роутинг моделей под одним ключом DeepSeek.** `LLM_MODEL` =
  `deepseek-v4-pro` (основная), `LLM_CHEAP_MODEL` = `deepseek-flash`; один
  `LLM_BASE_URL`/`LLM_API_KEY`, без OpenRouter/доп. провайдеров. Рекомендация:
  стадия `idea` (JSON, без tools) и style-profile `preview` → flash; `script`
  (генерация/ревизия/repair), storyboard tool-поиск и assistant (tools у каждого
  вызова) → pro; пустой `LLM_CHEAP_MODEL` → всё на `LLM_MODEL`. Основание: flash не
  используется в tool-calling (поддержка функций не проверена). Фактическая модель
  пишется в события каждого вызова (`payload.model`/`model`) и в `ai_exchanges.model`;
  `jobs.model` — снимок основной модели на создании (immutable, не переписывается).
  Цены — env: `AI_INPUT/OUTPUT_PRICE_PER_1M_USD` (pro) и `AI_CHEAP_INPUT/OUTPUT_PRICE_PER_1M_USD`
  (flash); цена берётся по фактической модели; в VPS env — цена окна замера (base/peak),
  окно UTC фиксируется в `day34-report.md`; автоматический учёт peak/off-peak
  (peak 01:00–04:00 и 06:00–10:00 UTC пн–пт) в коде не вводится. Prometheus `MODELS`
  += `deepseek-v4-pro`, `deepseek-flash`.
- **Решение 4 — отказы, очередь, семафор.** `AI_QUEUE_WAIT_TIMEOUT_MS` (120 000):
  `queued`-job дольше порога → `failed` `AI_QUEUE_TIMEOUT` (новый аддитивный код,
  событие `ai.queue_timeout`, метрика `reels_ai_queue_timeouts_total`; `awaiting_*`
  не затрагиваются); `AI_CONCURRENCY` (2; 0 — выключено) — in-process семафор
  LLM-вызовов **в API** (assistant/style), ожидание ограничено дедлайном запроса
  (рекомендация: `ASSISTANT_TIMEOUT`/`AI_TIMEOUT` с `reason="ai_queue_busy"`).
  Worker-очередь — pg-boss (`WORKER_CONCURRENCY`, без изменений). `AI_PROVIDER_ERROR`/
  `AI_TIMEOUT`/`ASSISTANT_TIMEOUT`/`STORYBOARD_TIMEOUT` — существующая семантика и
  безопасные детали; конверт ошибки `{code, message, trace_id, details}` + `Retry-After`
  из `details.retry_after_sec` в `AllExceptionsFilter`; web `CODE_HINTS` +
  `ErrorNotice` (код/`trace_id`/время сброса).
- **Решение 5 — промпт.** Аудит/сокращение `prompt-composer` — новая версия промпта
  (`prompt_versions.version+1`), без изменения валидаторов/CTA-политики/design-code/
  схем; замер токенов до/после — в отчёте.
- **Env (имена; значения — VPS/CI):** `LLM_CHEAP_MODEL`, `AI_CHEAP_INPUT_PRICE_PER_1M_USD`,
  `AI_CHEAP_OUTPUT_PRICE_PER_1M_USD`, `AI_CACHE_ENABLED`, `AI_CACHE_TTL_SEC`,
  `AI_CACHE_MAX_ENTRIES`, `RATE_LIMIT_AI_PER_MIN`, `AI_CONCURRENCY`,
  `AI_QUEUE_WAIT_TIMEOUT_MS`; переиспользуются `LLM_*`, `AI_*`, `WORKER_*`,
  `ASSISTANT_*`, `STORYBOARD_*`. `.env.example` — только имена/комментарии; секреты —
  только VPS/CI; `.env` не читается/не печатается.
- **Границы/история.** S1–S3/S3.5-архитектура, контракты, коды/события, старые job
  не переписываются; новые коды/события/метки — аддитивны; мобильное приложение,
  рендер/Remotion/шаблоны/медиа/черновики/экспорт/preview и S3-мониторинг/observer
  не меняются (только переиспользуют метрики); Day 35 не входит.
