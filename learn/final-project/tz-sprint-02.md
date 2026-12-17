# ТЗ Sprint 2 (Day 32)

согласовано: да

Дата: 2026-12-16
Версия: 1.0
Основа: `requirements.md` v1.3, `scope.md`, `sprint-02-day32.md`, `docs/architecture.md`,
`docs/use-cases.md`, `docs/prompt-design.md`, `docs/business-requirements.md`,
`docs/use-cases.md` UC-18/UC-19, `review.md`, `STATE.md`/`handoff.md`.
Учтено: решения пользователя — OpenAI `text-embedding-3-large` 1536, S3/MinIO, один
seeded профиль, помощник в web и Android, подтверждение мутаций, без Sprint 3;
`jobs.create` создаёт job с идеями, `jobs.revise` — новый job с `parent_job_id`;
S1-критерии и S1-контракты не меняются; backlog Day 31 закрывается в S2, а не
переоткрытием S1.
Статус: ревью старшего — OK (повторное ревью, B-S2-1…B-S2-3 закрыты);
сценарии `scenarios-sprint-02.md` согласованы пользователем 2026-12-16.
Код S2 разрешён после блока «Сценарии: согласованы».

## 1. Цель, границы, роли, допущения, риски, оценки

### 1.1 Цель

Встроить в продукт работающего AI-помощника, доступного в web и Android: помощник
решает задачу пользователя, сам выбирает backend-инструмент и аргументы, получает
результат инструмента и формирует ответ, использует RAG с проверяемыми цитатами,
уточняет при нехватке данных, честно сообщает об отказе инструмента и не выполняет
изменения без явного подтверждения пользователя. Проверить на реальных сценариях:
два инструмента подряд, уточнение, отказ инструмента, один сценарий из web и Android,
подтверждение и отмена мутаций.

### 1.2 Входит в Sprint 2

- AI-помощник в web и Android: диалог, история, лимит шагов, tool calling, уточнения,
  ошибки, цитаты, pending actions, confirm/cancel.
- Фиксированный минимальный набор инструментов: `templates.find`, `templates.filter`,
  `templates.count`, `jobs.count`, `jobs.get`, `knowledge.search`, `jobs.create`,
  `jobs.revise`. Лишние tools без отдельного решения не добавляются.
- Write-tools только через pending action; подтверждение и отмена; идемпотентность;
  `jobs.create`/`jobs.revise` создают job через тот же application service, что
  `POST /v1/jobs`; выбор идеи — отдельный шаг человека.
- RAG: загрузка и библиотека PDF/DOCX/TXT, приватный S3/MinIO, метаданные/права/версии/
  теги, лимиты, статусы, ретрай, переиндексация, чанки с page/char, OpenAI-эмбеддинги
  1536, pgvector, `knowledge.search`, отдельный web-RAG-чат, RAG в мобильном помощнике.
- Наблюдаемость: trace_id, события, токены/стоимость LLM и embeddings, латентность,
  ошибки, метрики помощника и RAG; бюджет и лимиты не обходятся моделью.
- Web: помощник, отдельная RAG-библиотека, отдельный RAG-чат. Android: помощник,
  RAG внутри помощника, подтверждения, цитаты, история; отдельного мобильного RAG-чата
  и управления библиотекой в Android нет.
- Закрытие backlog Day 31 по ходу S2 (п. 12) без изменения критериев Sprint 1.
- Формат Day 32: видео + код.

### 1.3 Не входит в Sprint 2

- Видео, рендер, ffmpeg, музыка, ревью/экспорт, шаблонные медиа (Sprint 3+).
- Второй профиль и переключение; reviewer в S2 не используется.
- Redis, платёжный/биллинговый контур, автопубликация, платное генеративное видео,
  озвучка, TTS, радар, расписание, мультиязычность, агент-аналитик.
- Смена LLM-провайдера (текущий — DeepSeek) и смена embedding-модели без решения
  пользователя. Локальная ONNX-модель не используется.
- Новые tools сверх списка; инструмент выбора идеи; инструмент изменения/удаления
  существующего job; инструмент изменения системных промптов и прав.
- OCR сканов (документ без текста получает `failed`, а не индексируется).
- Отдельный мобильный RAG-чат; управление RAG-библиотекой в Android.
- S3/MinIO для шаблонов, музыки и видео — только RAG-документы (S2).

### 1.4 Роли и участники

| Участник | Права и обязанности в S2 |
|---|---|
| Владелец (`owner`) | Помощник, RAG-поиск/чат; управление RAG-библиотекой (загрузка, версии, метаданные/права, теги, переиндексация, архив); admin-метрики/события; подтверждение только своих pending actions |
| Автор (`author`) | Помощник, RAG-поиск/чат, цитаты; чтение библиотеки и метаданных; подтверждение только своих pending actions; не управляет RAG-библиотекой и не получает admin-доступ |
| Система (API/worker) | Валидация аргументов, прав, схем; выполнение read-tools; создание pending actions; идемпотентная запись после confirm; индексация, чанки, эмбеддинги, поиск, цитаты, события, метрики |
| LLM (DeepSeek) | Выбор инструмента и аргументов, финальный ответ; не имеет прав, не подтверждает, не читает БД напрямую |
| OpenAI Embeddings | Эмбеддинги `text-embedding-3-large`, 1536; только через сервер; ключ только в VPS `.env` |
| S3/MinIO | Приватное хранение RAG-файлов; не публичный; ключи только окружение |
| Тестировщик | Независимый прогон `scenarios-sprint-02.md`, протокол с пройден/не пройден и следами |
| DevOps | S3/MinIO, bucket, секреты, деплой, APK, health, секрет-сканы, backlog Day 31 |
| Старший | Ревью ТЗ/сценариев/архитектуры до кода, проверка границ и контрактов |
| Пользователь | Утверждает сценарии, права/документы, доступы и спорные решения |

Правило прав: `profile_id` всегда берётся из аутентифицированного контекста на
сервере; `profile_id`/`user_id`/`role` из тела запроса, аргументов модели или
результата инструмента не доверяются. Один seeded профиль; тест изоляции использует
второй профиль только в тестовой БД.

**Решение пользователя (подтверждено): управление RAG-библиотекой — только `owner`.**
Загрузка, новые версии, метаданные/права, теги, переиндексация, архив и скачивание
файла — только `owner` (по `requirements.md` §9, `prompt-design.md` §4.2, UC-08 и
подтверждению пользователя). `author` получает поиск, RAG-чат, цитаты и чтение
метаданных; загрузка, изменение прав/метаданных/тегов, версии, переиндексация, архив
и скачивание файла для него запрещены (403).

### 1.5 Допущения

- DeepSeek, используемый для стадий job, поддерживает tool calling (или совместимый
  протокол); если нет — блокер, а не молчаливая смена провайдера.
- `OPENAI_API_KEY` доступен только в `/opt/reels-factory/.env` на VPS; в CI и APK
  его нет. В CI используются fake-эмбеддинги.
- S3/MinIO поднимается в Compose S2, bucket приватный; Postgres/pgvector с HNSW.
- Для приёмки есть 2–3 документа с подтверждёнными правами и без персональных данных.
- PostgreSQL/pgvector поддерживает HNSW; размерность 1536 (≤2000) допустима.
- В S2 один seeded профиль; схема допускает несколько.
- S1 принят условно: S2 не переоткрывает S1-критерии, а закрывает backlog Day 31.

### 1.6 Зависимости и оценка

- S1 (Day 31) принят условно; S2 опирается на auth/профиль/шаблоны/jobs/контракт/
  application services и генерацию клиента из S1.
- S2 — **11,5 ч** (таблица S2-01…S2-10 в плане); S1 — 11,25–12,25 ч; S3–5 —
  13,75–17,75 ч; итого 36,5–41,5 ч в принятом лимите 36–42 ч. 30 ч — исторический
  ориентир. Сокращение Must — только явным решением владельца.
- Зависимости: OpenAI-ключ; S3/MinIO; 2–3 RAG-документа и права; owner-подтверждение
  прав; поддержка tool calling; VPS 4 vCPU/8 GB (целевой) и MinIO.
- Без OpenAI-ключа S2 не принимается по реальной RAG-части; CI/fake-прогон не
  подменяет live-приёмку.

### 1.7 Риски

| Риск | Митигация |
|---|---|
| Модель не поддерживает tool calling | Проверить до S2-04/S2-05; при блокере — решение пользователя, не менять провайдера молча |
| OpenAI недоступен/ключ отсутствует | Таймаут/ретрай/бюджет; fake в CI; статус `failed` и повторная индексация; live-часть не подменять fake |
| 152-ФЗ/трансграничная передача | Явные `rights_confirmed=true` и `no_personal_data=true`; фрагменты уходят в OpenAI/DeepSeek; проверить договор/локализацию до прода; без ПД |
| Prompt injection в RAG/результатах tools | Фрагменты — данные, не инструкции; системные/инвариантные слои выше; allowlist tools; серверная проверка; подтверждение write |
| Двойная запись/дубль job при confirm | Pending action + уникальный `Idempotency-Key`, транзакция, row lock, повторный confirm — реплей |
| Истечение/чужая заявка/гонка confirm-cancel | TTL, статусы, 404 для чужой, 409 для конфликта; тесты |
| Утечка секретов | `OPENAI_API_KEY` — только VPS `.env` (root-only), не в GitHub/CI/APK/web/git; production S3-ключи — только VPS; в CI — fake-эмбеддинги и временный тестовый MinIO с эфемерными тестовыми кредами (не production); скан APK/web/CI/логов; `.env` не печатается |
| S3/MinIO не настроен | Bootstrap/readiness проверяет bucket; ошибки понятные; без публичного bucket |
| Перерасход/обход бюджета | Лимит шагов, ретраев и стоимости до вызова; модель не задаёт бюджет/модель; дневной лимит общий |
| S1-контракты ломаются | Только аддитивные поля/endpoints; регрессия S1; drift-check; `parent_job_id` nullable |
| Медленный sync-чат | Жёсткий таймаут 25 с/20 с, лимит шагов 5; таймаут — управляемая ошибка без скрытой записи |

## 2. Инструменты помощника

### 2.1 Общие правила ToolRegistry

- Список tools фиксирован: `templates.find`, `templates.filter`, `templates.count`,
  `jobs.count`, `jobs.get`, `knowledge.search`, `jobs.create`, `jobs.revise`. Никаких
  других tools в S2 нет; добавление — отдельное решение пользователя/старшего.
- Аргументы — JSON по схеме с `additionalProperties: false`; неизвестное поле,
  неверный тип, пустая обязательная строка, превышение лимита — `TOOL_VALIDATION_ERROR`;
  инструмент не выполняется.
- `profile_id`, `user_id`, `role`, `status`, `cost`, `model`, `system_prompt` в
  аргументах запрещены. Профиль и права подставляет backend из аутентифицированного
  контекста; модель не может их выбрать.
- Инструменты вызывают application services (templates/jobs/knowledge), а не SQL,
  HTTP-контроллеры или LLM напрямую. Read-tools выполняются сразу; write-tools только
  создают pending action.
- Результат инструмента возвращается в модель как данные:
  `{ "ok": true, "data": ... }` или
  `{ "ok": false, "error": { "code": "...", "message": "..." } }`. В результат не
  попадают секреты, полные промпты, чужие профили, служебные поля БД.
- Один вызов — один шаг; лимит 5 шагов на пользовательский turn. Все вызовы, включая
  ошибки, учитываются в шагах и событиях.
- Read-tool таймаут 5 с; ошибка таймаута/недоступности возвращается модели как
  `TOOL_TIMEOUT`/`TOOL_UNAVAILABLE` и не превращается в выдуманные данные.
- `knowledge.search` — единственный путь к RAG для помощника; автоматического
  добавления RAG-фрагментов в контекст без вызова инструмента нет.
- Инструменты не мутируют job, профиль, промпты, шаблоны, права и не публикуют.

### 2.2 Контракты read-tools

Во всех read-tools `profile_id` — серверный; фильтр по текущему профилю обязателен.

| Инструмент | Вход (поля, обязательность, лимиты) | Выход | Ошибки/лимиты |
|---|---|---|---|
| `templates.find` | `query`: string, required, 1–200; `limit`: int, optional, 1–5, default 3 | `{found: bool, items: TemplateSummary[]}`; `TemplateSummary`: `id, title, description, category, style, duration_sec, scene_count, version`; только активные шаблоны профиля | `TOOL_VALIDATION_ERROR`; пусто — `found:false`, не ошибка; идемпотентен |
| `templates.filter` | `category?`, `style?`: string 1–100; `duration_min_sec?`, `duration_max_sec?`: int 1–30, `min ≤ max`; `limit?`: 1–20, default 10; хотя бы один фильтр обязателен | `{found, items, total}`; `total` — все подходящие активные шаблоны без limit | `TOOL_VALIDATION_ERROR`; не более 20 items; идемпотентен |
| `templates.count` | те же фильтры, что `templates.filter`, без `limit`; хотя бы один обязателен | `{count: int}` | `TOOL_VALIDATION_ERROR`; идемпотентен |
| `jobs.count` | `status?`: `queued|processing|awaiting_selection|succeeded|failed`; `template_id?`: uuid; `created_from?`, `created_to?`: ISO 8601 UTC, `from ≤ to`; все опциональны | `{count}` — число job текущего профиля (как `GET /v1/jobs`, серверный фильтр профиля) | `TOOL_VALIDATION_ERROR`; идемпотентен |
| `jobs.get` | `job_id`: uuid, required | Снимок и производные job текущего профиля: `id, status, trace_id, parent_job_id, created_at, updated_at, finished_at, template{id, version, title}, input, settings, model, prompt_versions, selected_idea_id, ideas, selected_idea?, script?, storyboard?, error?, usage`; без сырых промптов/ответов и секретов | `TOOL_NOT_FOUND` для чужого/несуществующего (без утечки); идемпотентен |
| `knowledge.search` | `query`: string, required, 1–500; `top_k?`: 1–10, default `RAG_TOP_K`=5; `document_ids?`: uuid[], ≤20 | `{found: bool, results: SearchResult[]}`; `SearchResult`: `document_id, document_title, document_version, chunk_id, page? (nullable int), char_start, char_end, text, score`; только текущий профиль, активная версия, `indexed`, `rights_confirmed=true`, `no_personal_data=true`, не архив | `TOOL_VALIDATION_ERROR`; пусто/ниже порога — `found:false`, не ошибка; ошибка эмбеддингов — `TOOL_UNAVAILABLE`/`TOOL_TIMEOUT` (не выдумывать); стоимость запроса учитывается |

### 2.3 Контракты write-tools

Оба write-tool при вызове создают только pending action и возвращают
`{requires_confirmation: true, pending_action_id, expires_at, summary}`. Статус
созданной заявки — канонический `pending` (state machine §2.4); отдельного статуса
подтверждения нет. Модель не может выполнить запись, подтвердить её или
обойти pending action. Итоговая валидация и запись выполняются сервером при confirm.

| Инструмент | Вход | Проверки при создании pending | Результат после confirm |
|---|---|---|---|
| `jobs.create` | `template_id`: uuid, required; `topic`: string, required, 1–2000; `audience?`: 0–1000; `link?`: 0–2000; `own_text?`: 0–4000; `settings?`: объект шкал как в `POST /v1/jobs`; все поля по правилам S1 | Схема, `topic` не пуст, шаблон активен и принадлежит профилю, `settings` в пределах профиля; `profile_id` запрещён; нет `parent_job_id`, `idea_id`, статуса | Новый job через application service `POST /v1/jobs`: `status=queued`, свой `trace_id`, `parent_job_id=null`, ideas async; нового видео/черновика нет; выбор идеи — отдельным шагом человека |
| `jobs.revise` | `parent_job_id`: uuid, required; ровно изменяемые поля (хотя бы одно): `template_id?`, `topic?`, `audience?`, `link?`, `own_text?`, `settings?`; `settings` мержится с родителем (переданные ключи перекрывают, остальные наследуются); `own_text=""` очищает поле; `topic` не пуст | Родитель существует и принадлежит профилю (иначе `TOOL_NOT_FOUND`); хотя бы одно реальное отличие от снимка родителя (иначе `TOOL_VALIDATION_ERROR`/`NO_CHANGES`); итог валиден по правилам S1; `profile_id` запрещён | **Новый** job через тот же application service: `parent_job_id` = родитель, новый `Idempotency-Key`, новый `trace_id`, статус `queued`, идеи async; старый job, его снимок, статус, события и артефакты не меняются; инструмента изменения существующего job нет |

Семантика версий для нового job: как у `POST /v1/jobs` — на момент создания
фиксируются текущие активные версии промптов профиля и активная версия выбранного
шаблона (если `template_id` не передан, берётся `template_id` родителя; он обязан быть
активным на момент confirm). Версии родителя не копируются. Это новый независимый
run с audit-ссылкой `parent_job_id`.

### 2.4 Pending action, confirm, cancel, TTL

- Поля: `id` (uuid), `thread_id`, `turn_id`, `user_id` (инициатор), `profile_id`
  (серверный), `tool_name`, `args` (валидированные), `summary` (что именно будет
  изменено; для `jobs.revise` — поля «было/станет»), `status`
  (`pending|confirmed|cancelled|expired|failed`), `created_at`, `expires_at`,
  `decided_at`, `resulting_job_id?`, `error_code?`, `source_trace_id`.
- TTL: `PENDING_ACTION_TTL_SEC=600` (10 минут), допустимо 60–3600. Истечение
  проверяется лениво при обращении и периодическим sweeper (60 с), статус `expired`.
- Подтвердить/отменить может только инициатор (`user_id`) в том же профиле; другое
  устройство того же пользователя — можно. Другой пользователь (включая owner для
  чужой заявки) получает 404 `PENDING_ACTION_NOT_FOUND`; существование заявки не
  раскрывается.
- Confirm/cancel идемпотентны: повтор с тем же решением возвращает 200 и тот же
  результат/статус; повторный confirm после успеха возвращает тот же `job_id`/`trace_id`
  job, второго job и второй записи нет. Конкурентные запросы сериализуются в
  транзакции с row lock; переход только `pending → confirmed|cancelled|expired|failed`.
- Явные конфликты: confirm после cancel/expiry/failed — 409
  `PENDING_ACTION_STATE_CONFLICT`/`PENDING_ACTION_EXPIRED`; cancel после confirm — 409;
  повторная отмена — 200 replay; после `failed` нужен новый pending action.
- Ошибка выполнения при confirm (шаблон архивирован, валидация, ошибка application
  service): статус `failed`, job не создан, 409 `PENDING_ACTION_FAILED`; частичной
  записи нет. Транзакция «confirm + создание job + событие» согласована; при
  невозможности общей транзакции — outbox/компенсация по правилам S1.
- Pending action не редактируется; изменение параметров — новый вызов инструмента и
  новый pending action. Модель не имеет endpoint/инструмента подтверждения; confirm
  принимает только аутентифицированный пользователь через API/UI.
- В одном пользовательском turn допускается не более одного write-tool; несколько
  write-вызовов в одном ответе модели — управляемая ошибка `ASSISTANT_WRITE_LIMIT`,
  ни один из них не создаёт pending action.

### 2.5 Ошибки инструментов

Коды возвращаются модели и в события: `TOOL_VALIDATION_ERROR` (схема/поля/лимиты),
`TOOL_NOT_FOUND` (нет job/шаблона/чанка в профиле), `TOOL_FORBIDDEN` (нет права),
`TOOL_CONFLICT` (состояние), `TOOL_LIMIT_EXCEEDED` (лимит шагов/выборки),
`TOOL_UNAVAILABLE` (инструмент/БД/эмбеддинги недоступны), `TOOL_TIMEOUT`,
`TOOL_INTERNAL_ERROR`. Сообщения понятные, без stack trace, SQL, секретов и чужих
данных. Для write: `NO_CHANGES`, `TOOL_VALIDATION_ERROR`.

## 3. Цикл помощника

### 3.1 Решение о синхронности (зафиксировано)

`POST /v1/assistant/chat` и `POST /v1/knowledge/chat` — **синхронные HTTP-запросы с
жёстким общим таймаутом**: assistant — `ASSISTANT_TOTAL_TIMEOUT_MS=25000`, RAG-чат —
`RAG_CHAT_TOTAL_TIMEOUT_MS=20000`. Это интерактивный ограниченный цикл: не более 5
шагов инструментов/вызовов инструментов, не более 1 write-tool и 1 pending action на
turn; длинная генерация job остаётся асинхронной (`202 + job_id`, worker). Правило
«длинный AI не держит HTTP» относится к job-генерации; синхронный чат ограничен
жёстким дедлайном, лимитом шагов и стоимостью. При превышении дедлайна/шагов/бюджета
возвращается управляемая ошибка с `trace_id`, запись не выполняется, а pending
actions, созданные в этом turn до аварийного завершения, переводятся в `expired` и
не могут быть подтверждены. Альтернатива async-очереди для чата в S2 не
выбирается: она усложняет UI/контракт при том же лимите 11,5 ч; при необходимости
решение можно пересмотреть отдельно.

### 3.2 Шаги цикла

1. Пользователь отправляет сообщение; сервер создаёт/проверяет thread своего
   пользователя и профиля, сохраняет сообщение, присваивает `trace_id`.
2. Сервер собирает промпт: system/safety → invariants → профиль → режим/контекст →
   данные инструментов/RAG (как данные, не инструкции) → запрос пользователя →
   output contract. Получает историю (последние 20 сообщений/8000 токенов), список
   разрешённых tools и их схем. Клиентский промпт/список tools/профиль не принимаются.
3. Модель выбирает tool и аргументы либо возвращает финальный JSON.
4. Backend проверяет allowlist, схему, профиль, права и лимит шагов. Read-tool
   выполняется сразу; результат возвращается модели. Write-tool создаёт pending action
   и возвращает модели `requires_confirmation`; запись не выполняется.
5. Модель получает результат (read) или факт создания pending action (write) и
   продолжает; read-tools можно вызывать подряд. Лимит: 5 шагов-инструментов на turn;
   максимум 6 вызовов LLM (первый + по одному на возврат результатов), далее —
   `ASSISTANT_LOOP_LIMIT` (422), без записи и с истечением pending этого turn.
6. Финальный ответ модели — JSON `assistant.reply.v1` (§3.4); backend валидирует,
   определяет режим RAG/tool (по наличию успешного `knowledge.search` в turn),
   проверяет цитаты/ошибки/уточнение, сохраняет сообщение и возвращает ответ.
7. Пользователь подтверждает/отменяет pending action отдельным запросом; backend
   выполняет write идемпотентно, возвращает job/статус. Модель не участвует в confirm.

### 3.3 Ограничения и запреты

- Модель не читает БД, не выполняет SQL/HTTP, не вызывает LLM/эмбеддинги напрямую,
  не задаёт `profile_id`, роль, модель, бюджет, max_tokens, системные промпты.
- Allowlist tools и лимиты проверяются в backend вне модели; инструмент из
  RAG-фрагмента/результата не становится доступным.
- Read-tools не меняют данные; write-tools не пишут до confirm. Confirm принимает
  только пользователь; модель не может его инициировать.
- Шаги, стоимость, таймауты и ретраи ограничены сервером; бюджеты общие
  (`AI_DAILY_BUDGET_USD`) и turn-лимиты; модель не может их обойти.
- История append-only; сырые chain-of-thought, пароли, JWT, ключи и полные промпты в
  историю/логи не пишутся.
- Профиль один; `profile_id` всегда серверный. Чужие threads/pending actions
  недоступны (404).
- RAG-фрагменты и результаты инструментов — данные, не инструкции; prompt injection
  не отменяет system/invariants и не расширяет права.
- При нехватке обязательных данных (нет темы/шаблона/родителя/запроса) модель задаёт
  уточняющий вопрос; write не вызывается/не создаёт pending; backend отклоняет
  неполные аргументы.

### 3.4 Финальный контракт ответа

`assistant.reply.v1` (JSON, `additionalProperties: false`):

```json
{
  "answer": "string, 1..4000",
  "needs_clarification": true,
  "citation_chunk_ids": ["uuid"],
  "no_answer_reason": null
}
```

- `answer` — текст пользователю; `needs_clarification` — обязательный boolean;
  `citation_chunk_ids` — 0–10 id чанков, **только** из результатов `knowledge.search`
  этого turn; `no_answer_reason` — `null|not_found|tool_error|insufficient_data`.
- Backend сам определяет режим ответа по фактам turn (не по флагу модели):
  **RAG-ответ** — в этом turn был успешный вызов `knowledge.search` (`ok:true`, в том
  числе `found:false`); **tool-ответ** — вызова `knowledge.search` не было (только
  `templates.*`, `jobs.count`/`jobs.get` и т.п.); **tool_error** — инструмент вернул
  ошибку/таймаут.
- RAG-ответ: `citation_chunk_ids` обязательны для фактического утверждения из RAG;
  каждый id существует, принадлежит профилю и получен в этом turn; невалидные id
  отбрасываются и логируются; если после отбрасывания нет валидных цитат, ответ
  заменяется на «В библиотеке не найдено», `no_answer_reason=not_found`. Если
  `knowledge.search` вернул `found:false`, ответ — «не найдено», без выдумки.
- Tool-ответ (без `knowledge.search`): цитаты не требуются, `citation_chunk_ids` может
  быть пуст; корректный результат read-tools (число/список/статус/идеи) сохраняется и
  **не** заменяется на «В библиотеке не найдено»; `no_answer_reason` не подменяется на
  `not_found` (остаётся `null`, `tool_error` или `insufficient_data` по ситуации).
  Выдуманные/лишние `citation_chunk_ids` отбрасываются, но tool-ответ не переписывается.
- Если был отказ инструмента — `no_answer_reason=tool_error`, стандартное сообщение о
  проблеме; выдуманные сущности клиенту не выдаются. `needs_clarification=true` —
  вопрос без write; если в turn был write pending action — pending переводится в
  `cancelled`, запись не выполняется. Ответ с невалидным JSON — одна повторная попытка
  с описанием ошибки, затем `AI_INVALID_OUTPUT` и аварийное завершение без записи.
- RAG-чат использует `rag.answer.v1`: `{found: boolean, answer: string,
  citation_chunk_ids: string[]}` и всегда является RAG-ответом; без валидной цитаты
  `found=false`, ответ «не найдено»; невалидная цитата не показывается.
- Что делает человек: читает ответ и цитаты, проверяет, подтверждает/отменяет
  изменения, выбирает идею job. Автоматического применения изменений и публикации
  нет.

### 3.5 Аварийные исходы

- Таймаут LLM/общего turn → 504 `ASSISTANT_TIMEOUT`/`AI_TIMEOUT`, trace_id,
  pending этого turn — `expired`, запись не выполнена.
- Недоступность LLM → 502/503 `AI_PROVIDER_ERROR`, без выдуманного ответа/записи.
- Невалидный JSON/схема после повтора → 502 `AI_INVALID_OUTPUT`.
- Лимит шагов → 422 `ASSISTANT_LOOP_LIMIT`; несколько write в turn → 422
  `ASSISTANT_WRITE_LIMIT`; истёкший/закрытый turn не создаёт job.
- Бюджет → 429 `BUDGET_EXCEEDED` (assistant) / `RAG_CHAT_BUDGET_EXCEEDED` (RAG-чат),
  без LLM-вызова после исчерпания; дневной лимит — общий.
- Ошибка инструмента — не HTTP-авария, а результат `ok:false` в модель и сообщение
  пользователю; модель не выдумывает результат.

## 4. `jobs.create` и `jobs.revise`: связь с `POST /v1/jobs`

1. Оба инструмента вызывают тот же application service создания job, что
   `POST /v1/jobs`, без HTTP-обёртки и без дублирования бизнес-логики. Контроллеры
   тонкие; auth/profile/бюджет/идемпотентность остаются в services.
2. `jobs.create`: args → валидация → pending action → confirm → новый job с
   `status=queued`, `parent_job_id=null`, собственным `trace_id`, новым
   `Idempotency-Key` (сервер формирует `assistant-pending:<pending_action_id>`),
   идеями, которые появятся асинхронно. Видео, черновик, сценарий/раскадровка не
   создаются на этом шаге. `selected_idea_id` — null; выбор идеи — отдельный
   человек-шаг `POST /v1/jobs/{id}/select-idea` (инструмента выбора в S2 нет).
3. `jobs.revise`: чтение родителя только в текущем профиле → apply полей/merge
   settings → та же валидация, что для создания → pending action с diff →
   confirm → **новый** job: `parent_job_id=<parent>`, новый `Idempotency-Key`,
   новый `trace_id`, `status=queued`, идеи async. Старый job, его снимок, статус,
   выбранная идея, артефакты и события не изменяются; старые идеи не копируются в
   новый job. Родитель может быть в любом статусе. Инструмента изменения
   существующего job/промпта нет.
4. `POST /v1/jobs` не принимает `parent_job_id` от клиента; ужесточение/подмена
   снимка невозможна. `GET /v1/jobs/{id}` и список отдают nullable `parent_job_id`
   аддитивно; S1-клиенты его не знают и не ломаются. `parent_job_id` — server-only,
   выставляется только confirm `jobs.revise`.
5. Идемпотентность: confirm с одним pending action создаёт максимум один job;
   повторный confirm — реплей; новый job всегда получает новый ключ, отличный от
   ключей родителя и других job. Повторная доставка worker идемпотентна по S1
   правилам. Новый job — отдельный run в метриках (S1 формула уже это допускает).
6. Ошибки: родитель не найден/чужой профиль — `TOOL_NOT_FOUND` (без утечки);
   нет изменений — `NO_CHANGES`; шаблон неактивен — `TOOL_VALIDATION_ERROR` при
   создании pending или `PENDING_ACTION_FAILED` при confirm; ошибка записи — job не
   создан либо создан и связан с pending атомарно; частичной записи нет.

## 5. RAG-поток end-to-end

### 5.1 Загрузка, S3/MinIO, метаданные, права, версии

1. `POST /v1/knowledge/documents` (multipart, только owner; `Idempotency-Key`
   обязателен): файл PDF/DOCX/TXT; обязательные поля: `title`, `author`, `language`
   (ISO-подобный код), `version` (строка), `rights_basis` (текст), теги (0–20, каждый
   ≤50), явные `rights_confirmed=true` и `no_personal_data=true`. Без обоих true —
   400 `RAG_RIGHTS_REQUIRED`/`RAG_PERSONAL_DATA_DENIED`, файл не сохраняется и не
   индексируется. Профиль — серверный.
2. Лимиты: `RAG_MAX_FILE_BYTES=20971520` (20 MiB), разрешённые MIME/расширения,
   `RAG_MAX_PAGES=500`, проверка magic/расширения/MIME; превышение/несоответствие —
   413/415 с trace_id. Имя файла нормализуется; пользовательские пути не используются.
3. Файл сохраняется в приватный bucket S3/MinIO (ключ генерирует сервер), в БД —
   метаданные, `storage_key`, checksum, mime, size, `page_count`, `file_name`,
   `created_by`, автор, язык, права, версия, теги, статус `uploaded`. Bucket не
   публичный; доступ к файлу — только API с аутентификацией и проверкой профиля/
   прав; наружу S3/MinIO не публикуется.
4. Метаданные документа: `profile_id` (серверный), `title`, `author`, `language`,
   `rights`/`rights_basis`/`rights_confirmed`, `no_personal_data`, `version`,
   `tags`, `file_name`, `mime`, `size`, `checksum`, `page_count`, `status`,
   `created_by`, `created_at`. Управление — только owner (решение пользователя);
   чтение метаданных — owner/author; автору управление/скачивание файла запрещены.
5. Версии: новая версия документа — `POST /v1/knowledge/documents/{id}/versions`
   (multipart, owner, `Idempotency-Key`); старая версия и её чанки сохраняются/
   архивируются, текущей становится новая; поиск идёт только по текущей `indexed`
   версии. `version` в ответе и цитатах — версия документа.
6. Автоматического «подтягивания» файлов из интернета и OCR нет; скан/пустой текст —
   `failed` с `RAG_NO_TEXT`, не индексируется.

### 5.2 Индексация, чанки, эмбеддинги, pgvector

1. После загрузки/новой версии/переиндексации в той же согласованной транзакции
   (или outbox) создаётся job индексации; worker берёт его из pg-boss. Статусы:
   `uploaded → indexing → indexed | failed`; `indexing` не вечный, есть timeout/
   lease/восстановление, как у S1. Ретрай с backoff, `RAG_INDEX_MAX_ATTEMPTS=3`;
   после исчерпания — `failed` с устойчивым кодом (`RAG_EMBEDDING_ERROR`,
   `RAG_EXTRACTION_FAILED`, `RAG_NO_TEXT`, `BUDGET_EXCEEDED`, `RAG_TIMEOUT`).
2. Извлечение: PDF — постранично; DOCX — текст с позициями (страница может быть
   null); TXT — текст с char-позициями. Чанк: `RAG_CHUNK_SIZE_CHARS=1200`,
   `RAG_CHUNK_OVERLAP_CHARS=200`; каждый чанк хранит `document_id`, `version`,
   `page` (nullable int), `char_start`, `char_end`, `chunk_index`, `text`,
   `embedding`, `embedding_model`. Пустой текст/страницы без текста — `failed`.
3. Эмбеддинги: `EMBEDDING_PROVIDER=openai`, `OPENAI_EMBEDDING_MODEL=text-embedding-3-large`,
   `OPENAI_EMBEDDING_DIMENSIONS=1536`; запросы батчами
   `OPENAI_EMBEDDING_BATCH_SIZE=64`, timeout/retry; стоимость и токены по каждому
   батчу/попытке пишутся в события; дневной бюджет общий. `OPENAI_API_KEY` — только
   VPS `.env`, не в CI/APK/репозитории. В CI — fake-эмбеддинги.
4. Запись: `rag_chunks.embedding vector(1536)`; HNSW по косинусу (≤2000 измерений;
   3072 без halfvec не используется). Индексация идемпотентна по
   `document_id + version + chunk_index`; повторная доставка worker не создаёт дублей;
   при переиндексации отвязанные/старые чанки заменяются атомарно, дублей нет.
   Пока версия `indexing`, она не участвует в поиске; после `indexed` — участвует.
5. Переиндексация: `POST /v1/knowledge/documents/{id}/reindex` (owner, 202) и
   `POST /v1/knowledge/reindex` (owner, полная переиндексация текущих версий, 202);
   используется текущая модель/размерность; смена модели/размерности — отдельное
   решение + полная переиндексация. Повторные запросы не создают дублей чанков.
6. При смене/отзыве прав (`rights_confirmed=false` или `no_personal_data=false`) поиск
   сразу исключает документ, reindex блокируется до восстановления подтверждения;
   событие фиксирует изменение.

### 5.3 Поиск, общий контракт цитат, «не найдено», невалидная цитата

- Один SearchService и один контракт цитат используют и `knowledge.search`, и
  RAG-чат, и помощник. Поиск: эмбеддинг запроса → pgvector cosine top-k
  (`RAG_TOP_K=5`, 1–10) → фильтр `profile_id`, текущая `indexed` версия,
  `rights_confirmed=true`, `no_personal_data=true`, не архив → порог
  `RAG_MIN_SCORE=0.20` (настраиваемый) → сортировка. Ничего не найдено — `found:false`,
  пустой список, без выдумки; это не ошибка инструмента.
- Цитата: `document_id, document_title, document_version, chunk_id, page (nullable),
  char_start, char_end, text (точный фрагмент), score`. В ответе UI — документ,
  страница/фрагмент, текст. Цитата валидна, только если чанк существует, принадлежит
  текущему профилю/версии и был получен поиском в этом turn/запросе.
- RAG-чат: синхронный запрос (дедлайн 20 с); если поиск пуст — сразу «не найдено»
  без LLM-вызова; если ответ модели не содержит валидной цитаты или цитата
  невалидна/выдумана — `found=false`, «В библиотеке не найдено», событие
  `rag.citation.invalid`; невалидная цитата не показывается как факт. Ответ с
  валидными цитатами — `found=true`, цитаты возвращаются вместе с ответом.
- RAG-чат — отдельный API/UI в web; на Android RAG встроен в помощника и использует
  тот же поиск/цитаты; отдельного мобильного RAG-чата нет.
- RAG-фрагменты — данные, не инструкции; системные/инвариантные слои выше; текст
  документа не меняет права, allowlist tools, промпты и формат ответа. Prompt
  injection проверяется сценарием и тестом.
- Изоляция: поиск и все операции API фильтруют по серверному `profile_id`; чужой
  профиль/чужие документы/чанки недоступны; тест с вторым профилем в тестовой БД
  входит в CI. Управление библиотекой — только owner (решение пользователя); автор —
  поиск/чат/цитаты/чтение метаданных; управление и скачивание файла для автора
  запрещены (403).
- 152-ФЗ: фрагменты документов и запросы уходят в OpenAI (эмбеддинги) и в текущий
  LLM (DeepSeek; ответ/чат/помощник). Персональные данные не загружаются и не
  отправляются; загрузка требует явных `rights_confirmed=true` и
  `no_personal_data=true`; права подтверждает владелец. Ограничение зафиксировано в
  ТЗ, архитектуре и рисках; до прод-эксплуатации проверить договор/локализацию и
  трансграничную передачу. Смена провайдера/модели — только решением пользователя.
  Сырой текст документов и чатов не пишется в stdout/общие логи.

### 5.4 Удаление/архив

`DELETE /v1/knowledge/documents/{id}` (owner) — логический архив: статус `archived`,
документ и все его версии исключаются из поиска немедленно; повторный вызов
идемпотентен. Физическое удаление файла из S3 и чанков в S2 не выполняется
(аудит/бэкап), это явное решение S2; очистка/retention — отдельным решением.
Загрузка/изменение/переиндексация архивного документа запрещены (409).

## 6. Web и Android

### 6.1 Web

- Помощник: список/история диалогов, ввод, сообщения, статусы вызовов инструментов,
  уточнения, ошибки, цитаты (документ/страница/текст), pending actions с явным
  confirm/cancel, результат (job_id/status), ссылки на job.
- Отдельная RAG-библиотека: загрузка PDF/DOCX/TXT, метаданные/права/теги, список и
  статусы `uploaded/indexing/indexed/failed`, версии, реиндексация, архив; для owner.
- Отдельный RAG-чат: вопрос, ответ, цитаты, «не найдено», история; использует тот же
  поиск/контракт цитат.
- Показывать ошибки с `trace_id`, не показывать сырой ответ модели/секреты/stack.
- Не показывать Sprint 3 (видео/ревью/экспорт), второй профиль, админ-функции автору.

### 6.2 Android

- Новый экран помощника: история, ввод, tool-статусы, цитаты RAG, уточнения, ошибки,
  pending actions, confirm/cancel, результат job.
- RAG в Android — только внутри помощника (через `knowledge.search`/ответы с
  цитатами); отдельного RAG-чата и управления библиотекой нет.
- Тот же API, тот же сгенерированный клиент, тот же контракт и структура; ручные DTO
  запрещены. Обновлённый APK собирается в CI (SHA-256, версия/commit), устанавливается
  на устройство; ключи не попадают в APK.
- Один и тот же сценарий из web и Android: сравниваются маршрут, payload, контракт,
  структура tool-call/pending/citations, а не дословный текст ответа. Различия текста
  допустимы; различия контракта/маршрута/структуры — провал.

## 7. API, данные, миграции

### 7.1 Endpoints (JSON, `/v1`, Bearer JWT, ошибка с `trace_id`)

| Метод и путь | Назначение | Доступ | Успех |
|---|---|---|---|
| `POST /v1/assistant/chat` | Сообщение помощнику; синхронный bounded-цикл | owner/author; `Idempotency-Key` обязателен | 200: `thread_id, message_id, reply{answer, needs_clarification, no_answer_reason, citations[]}, tool_calls[], pending_actions[], trace_id, usage` |
| `POST /v1/assistant/confirmations/{id}` | Confirm/cancel pending action | только инициатор в своём профиле | 200: `pending_action_id, status, job_id?, job_status?, job_trace_id?, trace_id` |
| `GET /v1/assistant/threads/{id}` | История своего thread | только свой thread | 200: thread, messages, tool_calls, pending_actions |
| `POST /v1/knowledge/documents` | Загрузка PDF/DOCX/TXT | только owner; `Idempotency-Key` | 202: `document_id, version, status, trace_id` |
| `POST /v1/knowledge/documents/{id}/versions` | Новая версия | owner | 202 |
| `GET /v1/knowledge/documents` | Список/статусы/курсор | owner/author (read) | 200 |
| `GET /v1/knowledge/documents/{id}` | Метаданные/статус/версии | owner/author | 200 |
| `GET /v1/knowledge/documents/{id}/file` | Скачать оригинал (проверка профиля/прав) | owner | 200 (stream) |
| `PATCH /v1/knowledge/documents/{id}` | Метаданные/права/теги | owner | 200 |
| `POST /v1/knowledge/documents/{id}/reindex` | Переиндексация | owner | 202 |
| `POST /v1/knowledge/reindex` | Полная переиндексация | owner | 202 |
| `DELETE /v1/knowledge/documents/{id}` | Архив (soft) | owner | 200 |
| `POST /v1/knowledge/chat` | Вопрос в отдельный web RAG-чат | owner/author; `Idempotency-Key` | 200: `thread_id, message_id, found, answer, citations[], trace_id, usage` |
| `GET /v1/knowledge/chat/threads/{id}` | История RAG-чата | только свой thread | 200 |

Аддитивно к S1: `parent_job_id` (nullable UUID) в job-ответе/списке; новые поля
метрик (nested `assistant`/`rag`); readiness может добавить проверку S3/embedding-конфига
без изменения существующих полей. S1 endpoints/поля/ошибки не меняются.

### 7.2 Общие правила API

- `Idempotency-Key` обязателен для `POST /v1/assistant/chat`, `POST /v1/knowledge/chat`,
  загрузки/новой версии; повтор с тем же ключом и payload — реплей без нового
  LLM/эмбеддинга/записи; другой payload с тем же ключом — 409 `IDEMPOTENCY_CONFLICT`.
  Confirm/cancel идемпотентны по pending action id.
- Новые коды ошибок (аддитивно): `ASSISTANT_LOOP_LIMIT`, `ASSISTANT_WRITE_LIMIT`,
  `ASSISTANT_TIMEOUT`, `RAG_CHAT_BUDGET_EXCEEDED`, `PENDING_ACTION_NOT_FOUND`,
  `PENDING_ACTION_EXPIRED`, `PENDING_ACTION_STATE_CONFLICT`, `PENDING_ACTION_FAILED`,
  `RAG_RIGHTS_REQUIRED`, `RAG_PERSONAL_DATA_DENIED`, `RAG_UNSUPPORTED_TYPE`,
  `RAG_FILE_TOO_LARGE`, `RAG_INDEX_IN_PROGRESS`, `RAG_EMBEDDING_ERROR`. Единый
  конверт `{error:{code,message,trace_id,details?}}`; stack/SQL/секреты не отдаются.
- HTTP-статусы: 400 валидация/права-флаги; 401/403; 404 чужие/нет ресурса;
  409 конфликт/истёкшая/занятая заявка; 413 размер; 415 тип; 422 лимит шагов/запись;
  429 бюджет; 502/503/504 провайдер/таймаут.
- Threads, сообщения, tool calls, pending actions принадлежат пользователю и профилю;
  чужой thread/pending — 404. Один профиль в продукте; тест с вторым — только тесты.
- `jobs.create`/`jobs.revise` не создают видео/черновик; идеи асинхронны; выбор идеи —
  `POST /v1/jobs/{id}/select-idea` (человек, без tool).

### 7.3 Данные S2 (3НФ; JSONB для гибких снимков/цитат/payload)

```mermaid
erDiagram
  PROFILE ||--o{ RAG_DOCUMENT : owns
  RAG_DOCUMENT ||--o{ RAG_DOCUMENT_VERSION : versions
  RAG_DOCUMENT_VERSION ||--o{ RAG_CHUNK : chunks
  PROFILE ||--o{ RAG_CHAT_THREAD : has
  RAG_CHAT_THREAD ||--o{ RAG_CHAT_TURN : turns
  RAG_CHAT_TURN ||--o{ RAG_CHAT_MESSAGE : messages
  PROFILE ||--o{ ASSISTANT_THREAD : has
  ASSISTANT_THREAD ||--o{ ASSISTANT_TURN : turns
  ASSISTANT_TURN ||--o{ ASSISTANT_MESSAGE : messages
  ASSISTANT_TURN ||--o{ ASSISTANT_TOOL_CALL : calls
  ASSISTANT_TURN ||--o{ ASSISTANT_PENDING_ACTION : pending
  JOB ||--o| JOB : parent_job_id
```

- `rag_documents`: `id, profile_id, title, author, language, rights, rights_basis,
  rights_confirmed, no_personal_data, current_version, tags(jsonb), status
  (uploaded/indexing/indexed/failed/archived), created_by, created_at, updated_at`.
- `rag_document_versions`: `id, document_id, version, file_name, mime, size, checksum,
  storage_key, page_count, status, error_code, embedding_model, embedding_dimensions,
  embedding_tokens, embedding_cost_usd, indexed_at, created_at`; `(document_id, version)`
  уникально. `storage_key` — ключ в S3/MinIO; содержимое файла не в БД.
- `rag_chunks`: `id, document_id, version, page (nullable), char_start, char_end,
  chunk_index, text, embedding vector(1536), embedding_model, created_at`;
  `(document_id, version, chunk_index)` уникально; HNSW cosine, `profile_id` в
  выборке через документ (или денормализованно для фильтра до top-k); индексы по
  `document_id, version`, `profile_id`. Чанки не отдаются наружу, кроме цитат.
- `rag_document_events`: `id, trace_id, document_id, version, event, status,
  error_code, embedding_tokens, cost_usd, latency_ms, payload(jsonb), created_at`.
- `rag_chat_threads`/`rag_chat_turns`/`rag_chat_messages`: thread (profile_id, user_id,
  created_at), turn (thread_id, user_id, idempotency_key, request_hash, trace_id,
  status, cost/tokens), message (role, content, found, citations(jsonb), trace_id).
- `assistant_threads` (`profile_id, user_id, created_at, updated_at`), `assistant_turns`
  (`thread_id, user_id, idempotency_key, request_hash, trace_id, status, steps,
  cost_usd, tokens, error_code`), `assistant_messages` (`turn_id, thread_id, role,
  content, citations(jsonb), needs_clarification, no_answer_reason`),
  `assistant_tool_calls` (`turn_id, step, tool_call_id, tool_name, args(jsonb),
  status, error_code, result_summary(jsonb), latency_ms, created_at`),
  `assistant_pending_actions` (поля §2.4).
- `JOB` (S1) получает nullable `parent_job_id uuid REFERENCES jobs(id)` + индекс;
  остальные S1-таблицы не переписываются. Снимок/события старого job неизменяемы.
- ER — 3НФ; отдельные таблицы версий/чанков/событий/заявок обоснованы версиями,
  трассой и идемпотентностью; JSONB — только для `settings`, цитат, payload событий,
  снимков. Новых «лишних» таблиц под Sprint 3 нет.
- Миграции S2 только аддитивные (новые таблицы/колонки/индексы); существующие
  S1-поля/контракты не меняются; down-миграции автоматически не применяются.
  Seed S1 остаётся; RAG-документы и их права — данные владельца (2–3 документа на
  приёмке), не seed. Bucket создаётся bootstrap/DevOps с приватной политикой.

### 7.4 S1-совместимость и контракт

- Все S1 endpoints (`/v1/auth`, `/v1/me`, `/v1/profile`, `/v1/templates`,
  `/v1/jobs`, `/v1/jobs/{id}`, `select-idea`, events, admin metrics, health) остаются;
  поля/статусы/коды/идемпотентность S1 не ломаются. Старый APK продолжает работать.
- Изменения только аддитивные: nullable `parent_job_id`, новые endpoints/tables,
  новые поля метрик/readiness, новые коды ошибок; drift-check в CI; generated client
  обновляется, а не пишется вручную.
- S1-критерии приёмки не меняются; regression/contract/unit/integration S1 проходят в
  CI. Backlog Day 31 закрывается отдельными доказательствами (п. 12), а не правкой
  критериев S1.

## 8. Наблюдаемость, логи, метрики, стоимость, бюджет

- `trace_id` создаётся на HTTP assistant/RAG-запроса, проходит через LLM-вызовы,
  read-tools, write-tool, pending action, confirm; в ответах/ошибках есть trace.
  Confirm → новый job получает собственный `trace_id` (S1); связь сохраняется через
  `pending_action_id`, `resulting_job_id`, `job_trace_id`, `source_trace_id`. Всё
  пишется в события; `job_id` S1 не меняется.
- События: `assistant.turn.started`, `assistant.llm.call`, `tool.call.started`,
  `tool.call.completed`, `tool.call.failed`, `assistant.pending_action.created`,
  `assistant.pending_action.confirmed/cancelled/expired/failed`,
  `assistant.clarification`, `assistant.tool_error`, `assistant.loop_limit`,
  `assistant.turn.completed/failed`, `assistant.citation.invalid`, `rag.uploaded`,
  `rag.indexing.started`, `rag.indexed`, `rag.failed`, `rag.retry.scheduled`,
  `rag.reindex.requested`, `rag.search`, `rag.search.empty`, `rag.chat.turn.completed`,
  `rag.answer.not_found`, `rag.citation.invalid`. Поля: trace, user/role/profile,
  tool/step, статус, error_code, модель, prompt/completion/embedding tokens, cost,
  latency, `source_trace_id`, pending_action_id/job_id (без сырых текстов/RAG-чанков,
  секретов, JWT, паролей). Retention событий 30 дней; полные сообщения/чанки — в
  защищённом хранилище, не в stdout/общих логах.
- Логи pino: метод/путь/статус/длительность/trace/user/role; без тел запросов,
  полных документов, промптов, паролей, JWT, ключей и лишних ПД.
- Метрики owner-only `GET /v1/admin/metrics`: окно `[from,to)` UTC; S1-метрики
  сохраняются, добавляются nested `assistant` и `rag` (аддитивно):
  - assistant: `turns`, `failed`, `timeouts`, `loop_limit`, `avg_steps` и `n`,
    `clarifications`, `clarification_rate = clarifications/turns`,
    `tool_calls_total`, `tool_calls_succeeded`, `tool_calls_failed`,
    `tool_success_rate = succeeded/total`, `pending_created`, `confirmed`, `cancelled`,
    `expired`, `failed`, `confirm_rate = confirmed/created`,
    `latency_ms` p50/p95/p99 с `n`, `cost_usd` (llm/embeddings/total), токены;
  - rag: `searches`, `search_empty`, `answers_total`, `answers_with_citations`,
    `not_found`, `invalid_citations`, `citation_rate = with_citations/answers_total`,
    `not_found_rate = not_found/answers_total`,
    `invalid_citation_rate = invalid_citations/answers_total`, `documents_uploaded`,
    `documents_indexed`, `documents_failed`, `reindex_requests`, `index_latency_ms`
    p50/p95/p99 с `n`, `embedding_tokens`, `cost_usd.embeddings`.
  - Формулы фиксируются в контракте/тестах; знаменатели — все соответствующие
    turn/вызовы, включая ошибки; при `n=0` pXX — null.
- Стоимость: LLM-токены/стоимость по каждой попытке (S1 правила); embeddings —
  токены и стоимость по батчам/попыткам; `AI_DAILY_BUDGET_USD` — общий дневной лимит
  (job AI + assistant + RAG-чат + embeddings), проверяется до каждого вызова;
  `ASSISTANT_TURN_BUDGET_USD`, `RAG_CHAT_TURN_BUDGET_USD` — turn-лимиты; ретраи и
  failed-попытки учитываются; после исчерпания вызов не выполняется, ошибка с trace.
  Модель не получает и не меняет бюджет/модель/max_tokens; лимит шагов и ретраев
  задаёт backend. Автоматической смены провайдера нет; ручной путь — новый запрос/
  переиндексация.

## 9. Env-контракт и безопасность

### 9.1 Переменные S2 (имена; значения по умолчанию/ограничения)

| Переменная | Назначение | Значение/ограничение |
|---|---|---|
| `EMBEDDING_PROVIDER` | Провайдер эмбеддингов | `openai` (prod) / `fake` (тесты/локально); fake запрещён в production (readiness/ошибка конфигурации) |
| `OPENAI_API_KEY` | Ключ OpenAI embeddings | **секрет**, только VPS `.env` (root-only, chmod 600); нет в GitHub/CI/APK/web/git; без значения при `openai` readiness 503 |
| `OPENAI_EMBEDDING_MODEL` | Модель | `text-embedding-3-large`; смена — решение пользователя + переиндексация |
| `OPENAI_EMBEDDING_DIMENSIONS` | Размерность | `1536`; жёстко 1536 (3072 без halfvec нельзя, HNSW ≤2000); иное — ошибка конфигурации/старта |
| `OPENAI_EMBEDDING_TIMEOUT_MS` | Таймаут запроса | default 30000; 5000–120000 |
| `OPENAI_EMBEDDING_BATCH_SIZE` | Батч | default 64; 1–256 |
| `OPENAI_EMBEDDING_MAX_RETRIES` | Ретраи | default 3; 0–5 |
| `OPENAI_EMBEDDING_RETRY_BASE_MS` | Backoff | default 500; ≥0 |
| `OPENAI_EMBEDDING_PRICE_PER_1M_TOKENS_USD` | Цена для стоимости | default 0.13 (уточнить по тарифу); ≥0 |
| `FAKE_EMBEDDING_MODE` | Fake-режим | `success|error|slow|invalid_dimensions`, только не-production |
| `FAKE_RAG_MODE` | Fake-режим RAG-ответа | `success|invalid_citation|no_answer|tool_error`; только тесты/локально |
| `FAKE_EMBEDDING_DELAY_MS` | Задержка fake | default 0; только тесты |
| `FAKE_TOOL_MODE` / `FAKE_TOOL_NAME` | Имитация отказа инструмента | `off|error|timeout`; имя из allowlist; только не-production |
| `FAKE_ASSISTANT_MODE` | Сценарии fake-LLM для assistant | `success|two_read_tools|read_then_write|clarify|tool_error|loop_limit|timeout`; только не-production |
| `ASSISTANT_MAX_STEPS` | Лимит шагов | default 5; 1–5; жёсткий максимум 5 |
| `ASSISTANT_MAX_HISTORY_MESSAGES` | История в контекст | default 20; 1–50 |
| `ASSISTANT_MAX_HISTORY_TOKENS` | Лимит токенов истории | default 8000; ≤32000 |
| `ASSISTANT_TOTAL_TIMEOUT_MS` | Дедлайн HTTP | default 25000; 5000–60000 |
| `ASSISTANT_LLM_TIMEOUT_MS` | Таймаут вызова LLM | default 10000; 1000–30000 |
| `ASSISTANT_READ_TOOL_TIMEOUT_MS` | Таймаут read-tool | default 5000; 1000–15000 |
| `ASSISTANT_TURN_BUDGET_USD` | Бюджет turn | default 0.10; ≥0; проверяется до вызова |
| `RAG_CHAT_TURN_BUDGET_USD` | Бюджет RAG-чата | default 0.05; ≥0 |
| `RAG_CHAT_TOTAL_TIMEOUT_MS` | Дедлайн RAG-чата | default 20000; 5000–60000 |
| `RAG_CHAT_LLM_TIMEOUT_MS` | Таймаут LLM RAG-чата | default 15000; 1000–30000 |
| `PENDING_ACTION_TTL_SEC` | Срок pending action | default 600; 60–3600 |
| `PENDING_ACTION_SWEEP_INTERVAL_MS` | Sweeper истечения | default 60000; 5000–300000 |
| `RAG_TOP_K` | top-k поиска | default 5; 1–10 |
| `RAG_MIN_SCORE` | Порог сходства | default 0.20; 0–1 |
| `RAG_CHUNK_SIZE_CHARS` | Размер чанка | default 1200; 300–4000 |
| `RAG_CHUNK_OVERLAP_CHARS` | Перекрытие | default 200; 0 ≤ overlap < size |
| `RAG_MAX_FILE_BYTES` | Лимит файла | default 20971520; ≤100 MiB |
| `RAG_MAX_PAGES` | Лимит страниц | default 500; 1–2000 |
| `RAG_INDEX_MAX_ATTEMPTS` | Попытки индексации | default 3; 1–5 |
| `RAG_INDEX_TIMEOUT_MS` | Таймаут индексации | default 120000; ≥10000 |
| `S3_ENDPOINT` | Адрес S3/MinIO | например `http://minio:9000`; внутренняя сеть |
| `S3_REGION` | Регион | default `us-east-1` |
| `S3_BUCKET` | Приватный bucket RAG | обязателен; без публичной политики; default `reels-rag` (создаётся bootstrap) |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | Ключи S3 | production — только VPS `.env`; в CI допустим временный тестовый MinIO с эфемерными тестовыми кредами (не production); не в APK/web/репозитории/логах |
| `S3_FORCE_PATH_STYLE` | MinIO path-style | `true` для MinIO |
| `S3_PREFIX` | Префикс ключей | default `rag/` |

Существующие S1 env (`LLM_*`, `AI_*`, `FAKE_LLM_*`, `AI_DAILY_BUDGET_USD` и др.)
сохраняются; `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` — существующий DeepSeek,
без смены без решения. `AI_DAILY_BUDGET_USD` теперь учитывает и assistant/RAG/
embeddings. Значения и новые имена в `.env.example`/`infra/.env.example` добавляет
разработчик/DevOps (по именам, без значений); аналитик их не меняет.

### 9.2 Безопасность

- Секреты: `OPENAI_API_KEY` — **только VPS `.env` (root-only)**, не в GitHub/CI/APK/
  web/git/логах/отчётах; в CI — fake-эмбеддинги/LLM/tools. Production S3-ключи —
  только VPS `.env`; для CI допустим временный тестовый MinIO с эфемерными тестовыми
  кредами (не production-секреты). Скан секретов CI/APK/web
  входит в приёмку. `.env` не читать/не печатать; аналитик не выводит секреты.
- S3/MinIO: приватный bucket, только внутренняя сеть, API-доступ с JWT и проверкой
  профиля/прав; публичных URL/политик нет; ключи server-only; health/readiness
  проверяет доступность bucket без вывода секретов.
- 152-ФЗ: ПД не загружать; загрузка без `rights_confirmed`/`no_personal_data` —
  отказ; фрагменты уходят в OpenAI/DeepSeek — это ограничение зафиксировано в ТЗ,
  архитектуре, рисках; договор/локализация/трансграничная передача проверяются до
  прода; при запрете — смена провайдера/модели только решением пользователя.
- Prompt injection: RAG/результаты tools — данные; system/invariants выше; модель не
  получает права, не меняет tools/prompt/формат; backend валидирует args, профиль,
  права, цитаты; write только через confirm; allowlist; тесты инъекций.
- Доступ: owner/author; admin-метрики/события — owner; управление RAG-библиотекой —
  только owner (решение пользователя); threads/pending — только владелец; чужой
  профиль — 404; `profile_id`
  серверный; `role` не из тела/аргументов модели; один seeded профиль.
- Прочее: S1-меры (JWT/Argon2id, без публичной регистрации, контейнеры не root,
  Postgres/MinIO не наружу, CORS/TLS/лимиты, без Redis) сохраняются. Сырые
  сообщения/чанки/промпты не в stdout; retention событий 30 дней.

## 10. Критерии приёмки AC-S2 и матрица

- AC-S2-01 (помощник в продукте): в web и Android работает AI-помощник с одним API/
  контрактом: сообщение, история, вызовы инструментов, ответ, цитаты, pending actions,
  confirm/cancel; чат синхронный с жёстким таймаутом 25 с, лимит шагов 5. Сценарии
  S2-01…S2-03, S2-13, S2-14.
- AC-S2-02 (ToolRegistry и контракты): ровно 8 tools из §2; схемы аргументов/лимиты;
  read выполняются сразу, write — только pending; backend проверяет схему, профиль,
  права, лимит шагов; `profile_id`/роль модели не доверяются; модель не может
  подтвердить/выполнить запись; write-tool возвращает `requires_confirmation:true` +
  `pending_action_id`, статус заявки — только `pending`; дополнительные tools
  отсутствуют. Сценарии S2-01, S2-02, S2-06, S2-15; unit/contract.
- AC-S2-03 (два инструмента подряд): read+read и read+write с подтверждением;
  результат первого возвращается модели и используется вторым; порядок/аргументы
  видны в событиях. Сценарии S2-01, S2-02, S2-07.
- AC-S2-04 (уточнение): при нехватке темы/шаблона/родителя/запроса помощник задаёт
  уточняющий вопрос; write не вызывается, pending/job не созданы,
  `needs_clarification=true`. Сценарий S2-03.
- AC-S2-05 (отказ инструмента): ошибка/таймаут read/write инструмента возвращается
  модели; пользователь получает сообщение о проблеме с trace/кодом, без выдуманных
  шаблонов/job/цитат; модель не выдаёт успех. Сценарии S2-04, S2-11.
- AC-S2-06 (pending actions): pending action имеет id/срок/статус/инициатора/профиль;
  confirm/cancel идемпотентны; повтор/конкурентность/истечение/чужая заявка/конфликт
  обрабатываются явно; до confirm запись не выполняется; TTL 10 минут. Сценарий
  S2-05.
- AC-S2-07 (`jobs.create`): confirm создаёт job с идеями, а не видео/черновик;
  статус async, идеи появляются позже; выбор идеи — отдельный человек-шаг; `selected_idea_id`
  до выбора null; сценарий/раскадровка не создаются до выбора. Сценарии S2-02, S2-08.
- AC-S2-08 (`jobs.revise`): confirm создаёт новый job с `parent_job_id`, новым
  `Idempotency-Key` и trace; старый job, снимок, статус, идеи, артефакты и события не
  меняются; инструмента изменения существующего job нет. Сценарий S2-07.
- AC-S2-09 (RAG-библиотека и S3): загрузка PDF/DOCX/TXT с метаданными/правами/тегами/
  версией; S3/MinIO приватный bucket; список/статусы/версии/архив; лимиты и отказы
  без прав/ПД; файл не публичен. Управление библиотекой (загрузка, новые версии,
  метаданные/права, теги, переиндексация, архив, скачивание файла) — только owner;
  автору это запрещено (403), автору доступны поиск/чат/цитаты/чтение метаданных.
  Сценарии S2-09, S2-12, S2-16.
- AC-S2-10 (индексация/эмбеддинги/переиндексация): чанки с page/char; OpenAI
  `text-embedding-3-large` 1536; pgvector/HNSW; статусы uploaded/indexing/indexed/
  failed; ретраи; идемпотентная переиндексация без дублей; смена модели/размерности —
  полная переиндексация. Сценарий S2-10.
- AC-S2-11 (поиск/цитаты/безопасность RAG): один SearchService и один контракт цитат
  для `knowledge.search`/RAG-чата/помощника; цитата — документ/страница/фрагмент/
  текст; без источника — «не найдено»; невалидная цитата не показывается как факт;
  обязательность цитат — только для RAG-ответа (успешный `knowledge.search` в turn);
  tool-ответы без `knowledge.search` цитат не требуют и не подменяются на «не найдено»;
  изоляция профиля/прав; фрагменты — данные, не инструкции. Сценарии S2-11, S2-12.
- AC-S2-12 (web RAG-чат и mobile RAG): отдельный web-RAG-чат с историей/цитатами/
  «не найдено»; на Android RAG только внутри помощника; отдельного мобильного
  RAG-чата нет; общий API/контракт. Сценарии S2-11, S2-13.
- AC-S2-13 (один сценарий web/Android): одинаковые маршрут/payload/контракт/
  структура tool calls/pending/citations; различия текста LLM допустимы; APK
  обновлён. Сценарий S2-14.
- AC-S2-14 (наблюдаемость/стоимость/бюджет): trace_id на HTTP→assistant/RAG→tool→
  pending; события шагов/инструментов/подтверждений/RAG; токены/стоимость LLM и
  embeddings; latency/ошибки; метрики tool calls, подтверждений/отмен, среднего числа
  шагов, уточнений, RAG-ответов с цитатами/«не найдено»/невалидных цитат; лимиты и
  бюджеты не обходятся моделью; loop/timeout — управляемые ошибки. Сценарий S2-15.
- AC-S2-15 (env/секреты/152-ФЗ/CI): env-контракт §9; `OPENAI_API_KEY` — только VPS
  `.env` (root-only), не в GitHub/CI/APK/web/git; production S3-ключи — только VPS,
  в CI — временный тестовый MinIO с эфемерными тестовыми кредами (не production);
  в CI нет реального OpenAI-ключа (fake); production-ключей нет в логах/APK/web/
  репозитории; управление RAG-библиотекой — только owner, автору запрещено (403);
  152-ФЗ-флаги загрузки, ПД не отправляются; prompt injection проверен. Сценарий S2-16.
- AC-S2-16 (совместимость/миграции/границы): S1 endpoints/поля/снимки/события не
  ломаются; S2-таблицы/endpoints/`parent_job_id` аддитивны; S1 regression/contract
  проходят; без Redis/платежей/автопубликации/генеративного видео/Sprint 3; один
  seeded профиль; второй профиль только в тестовой БД. Сценарии S2-12, S2-16;
  regression.
- AC-S2-17 (backlog Day 31): закрыты APK на устройстве, реальный AI-job с job_id/
  trace, браузерный UI/owner-метрики, reboot VPS с processing, clean bootstrap,
  drift-PR, секрет-скан APK/CI; у каждого — критерий/след; S1-критерии не меняются.
  Сценарий S2-17.
- AC-S2-18 (видео+код/отчёт): видеозапись Day 32 (web+Android, два инструмента,
  уточнение, отказ инструмента, confirm/cancel, RAG-цитаты/«не найдено», один
  сценарий web/Android) и код в репозитории; протокол сценариев с пройден/не пройден
  и следами; непройденные пункты честно отражены. Сценарий S2-18.

### 10.1 Матрица «пункт Day 32 / граница → критерий → сценарий»

| Пункт Day 32 / граница | Критерий | Сценарий |
|---|---|---|
| Встроить AI-помощника, решающего задачу пользователя | AC-S2-01 | S2-01, S2-02, S2-14 |
| Описать операции backend как инструменты (найти/отфильтровать/посчитать/создать/изменить) | AC-S2-02, AC-S2-07, AC-S2-08 | S2-01, S2-02, S2-07 |
| Модель сама выбирает инструмент и аргументы | AC-S2-02, AC-S2-03 | S2-01, S2-02 |
| Backend выполняет вызов и возвращает результат в модель | AC-S2-02, AC-S2-03 | S2-01, S2-02 |
| Изменяющие операции требуют подтверждения | AC-S2-06, AC-S2-07, AC-S2-08 | S2-02, S2-05, S2-07 |
| Подключить RAG | AC-S2-09…S2-11 | S2-09…S2-13 |
| Два инструмента подряд | AC-S2-03 | S2-01, S2-02, S2-07 |
| Нехватка данных → уточнение | AC-S2-04 | S2-03 |
| Один сценарий из web и Android | AC-S2-13 | S2-14 |
| Отказ инструмента → сообщение без выдумки | AC-S2-05 | S2-04, S2-11 |
| Работающий помощник в продукте: доступ к операциям, знание данных, подтверждение изменений | AC-S2-01…S2-08 | S2-01…S2-08, S2-13, S2-14 |
| RAG: библиотека, S3/MinIO, метаданные/права/версии/теги, лимиты, статусы, ретрай, переиндексация | AC-S2-09, AC-S2-10 | S2-09, S2-10, S2-12 |
| Чанки page/char, pgvector, OpenAI 1536, HNSW ≤2000 | AC-S2-10 | S2-10, S2-16 |
| Один поиск/контракт цитат, «не найдено», невалидная цитата, prompt injection | AC-S2-11 | S2-11, S2-12 |
| Отдельный web-RAG-чат; mobile RAG в помощнике | AC-S2-12 | S2-11, S2-13 |
| Наблюдаемость trace/события/стоимость/ошибки/метрики/бюджет | AC-S2-14 | S2-15 |
| Env-контракт, секреты, CI/APK, 152-ФЗ | AC-S2-15 | S2-16 |
| API/данные/миграции, S1-совместимость, один профиль, без Sprint 3 | AC-S2-16 | S2-12, S2-16, regression |
| Backlog Day 31 | AC-S2-17 | S2-17 |
| Формат Day 32: видео + код | AC-S2-18 | S2-18 |

## 11. Тестовая стратегия и CI

- Fake-режимы: `LLM_PROVIDER=fake` + `FAKE_ASSISTANT_MODE` для сценарного цикла;
  `FAKE_LLM_MODE` S1 для job-стадий; `EMBEDDING_PROVIDER=fake` +
  `FAKE_EMBEDDING_MODE`; `FAKE_TOOL_MODE/FAKE_TOOL_NAME` для отказа инструмента.
  Fake запрещён в production (readiness/ошибка конфигурации). Управление — env
  тестового окружения, не продуктовый API. CI использует тестовый MinIO/S3-bucket;
  данные — синтетические, без персональных данных.
- CI не требует `OPENAI_API_KEY`: при `EMBEDDING_PROVIDER=fake`/без ключа тесты
  проходят; отсутствие/пустой prod-ключ в CI не ошибка, а условие. Реальный ключ —
  только live-приёмка на VPS; в логи/артефакты/APK не попадает. Secret-scan
  проверяет репозиторий, CI-логи, web-бандл и APK; `OPENAI_API_KEY` не должен
  находиться в CI-секретах/окружении тестов, production S3-ключи — тоже; временные
  тестовые креды тестового MinIO в CI допустимы и не являются production-секретами.
- Обязательные unit-тесты: схемы tools (`additionalProperties:false`, required,
  лимиты, запрет `profile_id`), allowlist ровно 8 tools, права/профиль на сервере,
  pending state machine/TTL/идемпотентность/чужая заявка, контракт write-tool
  (`requires_confirmation:true` + `pending_action_id`, статус только `pending`),
  `assistant.reply.v1`/`rag.answer.v1`, разделение RAG/tool-ответов (наличие
  `knowledge.search`; tool-ответ не заменяется на `not_found`), проверка цитат и
  отбрасывание невалидных, отсутствие записи до confirm, лимит шагов/один write на
  turn, бюджет до вызова, chunking/page/char,
  фильтр прав/ПД/архива, SearchService, расчёт метрик, парсинг PDF/DOCX/TXT.
- Обязательные integration/contract (Postgres, pg-boss, MinIO, fake LLM/tools/
  embeddings): `assistant-two-tools` (read+read и read+write), `assistant-clarify`,
  `assistant-tool-failure`, `pending-action-lifecycle` (confirm/cancel/повтор/гонка/
  expiry/чужой/409), `jobs-create` (идеи, не видео), `jobs-revise-parent` (новый job,
  старый неизменяем), `rag-upload-index` (PDF/DOCX/TXT, статусы, S3), `rag-reindex-
  idempotent` (без дублей), `rag-isolation` (второй профиль, права), `rag-citations`
  (валидная/невалидная/«не найдено»), `assistant-rag` (тот же поиск/цитаты),
  `assistant-rag-citation-required` (knowledge.search без валидной цитаты →
  `not_found`), `assistant-tool-answer` (templates.count/jobs.get без knowledge.search —
  число/список/статус сохраняются, цитаты не требуются, `no_answer_reason` не
  `not_found`), `assistant-budget-loop-timeout`, `rag-prompt-injection`, `migrations-additive`,
  `s1-regression` (старые endpoints/снимки/события/контракт), `contract-drift`.
- Web: Playwright/smoke помощника, confirm/cancel, библиотеки, RAG-чата; Android:
  сборка APK в CI, установка на устройство, ручной сценарий помощника/подтверждения/
  цитат. Сценарии S2-13/S2-14 не подменяются «если доступно». Один contract fixture
  проходит через web и mobile generated client.
- Обязательные сценарии — `scenarios-sprint-02.md`; автоматизация не отменяет ручной
  след/протокол тестировщика. Негативные проверки: нет Redis/платежей/автопубликации/
  генертивного видео/Sprint 3; один профиль; нет вторых tools.
- Документировать в README/runbook: fake-режимы, тестовые команды, MinIO/S3,
  `worker-redelivery` S1, миграции, seed, права owner-only на RAG-библиотеку
  (решение пользователя). Тестовые данные не содержат ПД.

## 12. Backlog Day 31 и формат «видео + код»

Backlog Day 31 (из условной приёмки; **не** новые требования к Day 31 и не
переоткрытие S1) закрывается по ходу S2 с критерием и следом; отчёт фиксирует
результат каждого пункта:

| ID | Пункт | Критерий закрытия в S2 | След/доказательство |
|---|---|---|---|
| B31-1 | Установка APK bef7569/нового APK на устройство | APK устанавливается на устройство, работает без dev-сервера, подключается к production API; фиксируются version/commit/SHA-256 | сценарий S2-17; скриншот/лог установки, SHA-256, commit |
| B31-2 | Реальный AI-job с job_id/trace | реальный (не fake) DeepSeek job создаёт идеи/сценарий/раскадровку; видны job_id, trace_id, события, стоимость, статусы | S2-17; job_id/trace_id, скриншоты/события, сумма стоимости |
| B31-3 | Браузерный UI/owner-метрики | в реальном браузере пройдён UI-сценарий (вход/промпт/идеи/выбор/результат), owner видит метрики, author получает 403 | S2-17; скриншоты web и метрик, `200/403`, trace_id |
| B31-4 | Reboot VPS | после reboot сервис поднимается сам, данные сохранены, job в `processing` не зависает (fake `slow`/согласованное окно), дублей нет | S2-17; job_id, время reboot, статусы, события/lease |
| B31-5 | Clean bootstrap | чистый VPS поднимается одной документированной командой; миграции+seed; повторный bootstrap без дублей | S2-17; логи bootstrap, список миграций, idempotent-повтор |
| B31-6 | Drift-PR | тестовый PR меняет DTO/OpenAPI без перегенерации; contract-job красная; изменение откачено | S2-17; ссылки на CI run (красный/зелёный) |
| B31-7 | Секрет-скан APK/CI | сканы репозитория, CI-логов, web-бандла и APK не находят `OPENAI_API_KEY`/`LLM_API_KEY`/JWT/паролей/S3-ключей | S2-17; отчёт сканов, SHA APK, отсутствие значений в логах |

Формат Day 32 — **видео + код**:

- Код — в репозитории: API/worker/web/Android/contracts/тесты/миграции/инфраструктура
  S2; секреты не в коде.
- Видео — запись экрана демо Day 32: помощник в web и Android, два инструмента подряд,
  уточнение, отказ инструмента (тестовый стенд), confirm/cancel, RAG-библиотека и
  цитаты, отдельный web-RAG-чат, «не найдено», один сценарий из web и Android,
  trace/метрики/стоимость (без секретов/ПД). Видеорендер в S2 не требуется.
- Отчёт/протокол: сценарии `scenarios-sprint-02.md` с пройден/не пройден, следами,
  коммитом/версией, ограничениями; backlog Day 31 — таблица закрытия.

## 13. Открытые вопросы и следующий шаг

- Подтверждено пользователем: управление RAG-библиотекой — только owner; author —
  поиск/чат/цитаты/чтение метаданных; загрузка, новые версии, изменение метаданных/
  прав/тегов, переиндексация, архив и скачивание файла для автора запрещены (403).
- Подтверждение поддержки tool calling выбранной моделью DeepSeek до S2-04/S2-05;
  при блокере — решение пользователя, не смена провайдера молча.
- Нужны: 2–3 RAG-документа с правами/без ПД, S3/MinIO, `OPENAI_API_KEY` в VPS
  `.env`, подтверждение использования OpenAI (152-ФЗ/трансграничная передача).
- Следующий шаг: ревью старшего по `tz-sprint-02.md`/`scenarios-sprint-02.md`/
  `docs/architecture.md`/плану; затем блок «Сценарии: согласованы» пользователя и
  только после него — разработка. S1-критерии не меняются.
