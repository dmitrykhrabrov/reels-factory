# ТЗ Sprint 3 (Day 33): медиа-контур и мониторинг с агентом-наблюдателем

согласовано: да

Дата: 2026-12-18
Версия: 1.1 (2026-12-18: read-only preview draft-версии до approve; ревью preview — OK,
сценарии согласованы)
Основа: `requirements.md` (S3-дополнение), `scope.md`, `sprint-03-day33.md`,
`docs/architecture.md` (S3-раздел), `docs/business-requirements.md`, `docs/use-cases.md`,
`docs/user-stories.md`, `docs/week7-logs-metrics-analysis.md`, `docs/template-design.md`,
`docs/prompt-design.md`, `STATE.md`/`handoff.md`, `tz-sprint-02.md`,
`scenarios-sprint-02.md`.
Учтено: решения пользователя 2026-12-18: S3 = оба контура (медиа и Day 33); S4/S5 не
начинать; мобильный approve не входит; S1/S2-критерии, контракты, миграции, TZ и
сценарии не переоткрываются; S2-контур сохраняется; миграции S3 только аддитивные;
формат Day 33 — видео + код. Q-S3-1 = A (отдельный сервис observer + owner-only
read-only `/v1/monitoring/ask`; S2-помощник и 8 tools не меняются); Q-S3-2 =
Telegram-бот владельца только для исходящих отчётов/алертов, вопросы — через web/API;
Q-S3-3 = принят новый лимит до 49 ч, S4/S5 не трогать, Must не сокращать.
Статус: ревью preview — OK (2026-12-18; read-only preview draft-версии до approve;
скачивание/экспорт — после approve); сценарии согласованы, блок «Сценарии: согласованы»
получен; preview-реализация разрешена. Прежние ревью/блок — история; решения Q-S3
закрыты (см. §1.9); `scenarios-sprint-03.md` — `согласовано: да`.

## 1. Цель, границы, роли, допущения, риски, оценки

### 1.1 Цель

Довести продукт до работающего медиа-контура: по подтверждённой раскадровке собирать
черновой вертикальный ролик 9:16, 1080×1920, 30 fps, до 30 секунд через локальный
ffmpeg в worker, с библиотекой 10–20 шаблонов и 10–20 пользовательских треков, с
неизменяемыми версиями черновика, ревью и экспортом. Одновременно закрыть Day 33:
развернуть на том же VPS автоматически поднимаемый мониторинг (Prometheus + Grafana),
собрать метрики по каждому запросу к модели, дать агенту-наблюдателю read-only доступ
к API мониторинга, настроить отчёт по расписанию и немедленные алерты по ошибкам и
бюджету, проверить намеренной поломкой, что агент находит проблему по метрикам, а не
гадает. Результат Day 33 — видео + код.

### 1.2 Два контура S3

| Контур | Что входит | Чего не делает |
|---|---|---|
| A. Медиа | подтверждённая раскадровка → RenderManifest → worker ffmpeg; 9:16 1080×1920 30 fps ≤30 с; версии с музыкой/без; S3/MinIO; ffprobe; шаблоны 10–20; музыка 10–20; ревью/экспорт; immutable draft-версии; web/Android parity в пределах S3 | не публикует видео; не делает TTS/озвучку, генеративное видео, замену лица; не меняет S1/S2-контракты; не делает мобильный approve (S4) |
| B. Мониторинг | Prometheus + Grafana на том же VPS; авто-подъём; `/metrics` API/worker/observer; per-request метрики; read-only monitoring API; отдельный сервис observer; отчёт по расписанию; алерты; проверка намеренной поломкой | не является агентом-аналитиком промптов; не меняет промпты/настройки/tools/бюджет; не пишет в бизнес-данные; не даёт доступа к текстам документов/ПД/секретам; не публикует Prometheus/Grafana |

Границы Day 33 monitoring (обязательно): доступ к метрикам **только на чтение** и
**только в рамках прав/профиля**; агент-наблюдатель — не агент-аналитик промптов и не
автоприменение изменений промптов; никаких предложений и применений правок промптов,
настроек, шаблонов и tools в S3. UC-16 и FR-39/US-48 (агент-аналитик) остаются вне
S3/MVP.

### 1.3 Входит в Sprint 3

- Медиа-контур: рендер, шаблоны, музыка, ревью/экспорт, read-only preview draft-версии
  до approve, неизменяемые версии, совместимость шаблона с раскадровкой, приватный
  S3/MinIO, локальный ffmpeg/ffprobe.
- Мониторинг: Prometheus + Grafana, конфиги/dashboard как код, Compose/bootstrap/deploy/
  healthchecks/volumes/retention, приватный доступ, без ручных настроек и без Redis.
- Метрики по каждому запросу: стоимость и токены (LLM + embeddings), latency, tools и
  число вызовов, ошибки, retry/повторы; per-request детали и агрегаты.
- Read-only monitoring API: период/фильтры/агрегаты/top-N/доля ошибок/расход; owner и
  отдельный read-only agent token; лимиты; без утечек.
- Агент-наблюдатель: сам забирает метрики за период через API; отвечает на вопросы о
  состоянии сервиса по данным; отчёт по расписанию (расход, самые дорогие и медленные
  запросы, доля ошибок); немедленные алерты при всплеске ошибок/превышении бюджета;
  проверка намеренной поломкой.
- Web/Android parity в пределах S3: S1/S2-экраны/контракты сохраняются; Android —
  выбор шаблона S3 и статус/результат job/черновика; мобильный approve — S4.
- Формат Day 33: видео + код, протокол сценариев и отчёт.

### 1.4 Не входит в Sprint 3

- Мобильный approve/reject, мобильная review-очередь, мобильное управление библиотеками
  — Sprint 4/позже. Отдельный endpoint/download-draft и скачивание draft-версии до
  approve не входят; preview — только read-only inline.
- Метрики success/acceptance/rework, стабилизация — Sprint 4; финальная приёмка, демо,
  видео, сдача — Sprint 5.
- Агент-аналитик промптов, предложения/автоприменение изменений промптов, настроек,
  шаблонов, tools; изменение бюджета моделью.
- Автопубликация, TTS/озвучка, платное генеративное видео, замена лица, Redis, платежи,
  billing, второй профиль, радар, расписание выпусков, мультиязычность.
- Внешние SaaS (Langfuse Cloud, Sentry Cloud), Alertmanager, ClickHouse, OTel, Kafka,
  Kubernetes, отдельная vector DB, новый storage-сервис.
- Смена LLM-провайдера (DeepSeek) без решения пользователя. Embedding-модель
  `intfloat/multilingual-e5-base` 768 (локальная ONNX) — по S2-amendment 2026-12-18,
  это разрешённое исключение; OpenAI embeddings (`text-embedding-3-large` 1536) больше
  не используются.
- Переписывание S1/S2-критериев, контрактов, сценариев, миграций — кроме явного
  S2-amendment по embedding-провайдеру/размерности (S2-история не переписывается).

### 1.5 Сверка с S1/S2: что уже есть, что расширяется, что добавляется

| Область | Уже есть в S1/S2 | S3: есть / расширяется / добавляется | Не дублировать |
|---|---|---|---|
| `trace_id` | S1 jobs/events; S2 assistant/RAG; ошибки с trace | расширяется: render/draft/review/export/preview/observer/report/alert получают свой trace и связь с job/trace | не вводить второй идентификатор вместо trace; не менять S1/S2-семантику |
| События | `job_events` (job и assistant, `job_id` nullable), `assistant_*`, `rag_document_events`; стоимость/токены/latency/attempt/error_code | расширяется аддитивно: render/review/export/preview/observer события; существующие таблицы — без переписывания | не заводить второй журнал тех же событий; payload без секретов/ПД/текстов |
| Admin metrics | `GET /v1/admin/metrics` owner-only, формулы S1/S2 | сохраняется; добавляется отдельный `/v1/monitoring/*` read-only API и Prometheus-агрегаты | не менять формулы/поля S1/S2; не подменять admin metrics |
| Стоимость/токены | job/event/assistant/rag поля и события; `AI_INPUT/OUTPUT_PRICE` | расширяется: Prometheus-счётчики cost/tokens, per-request выборка, отчёт по расходу | не пересчитывать стоимость заново другим способом; единый источник — события/поля S1/S2 |
| Latency | `latency_ms`, `queue_wait_ms`, p50/p95/p99 в admin metrics | расширяется: histogram `reels_ai_request_duration_seconds`, отчёт «самые медленные запросы» | не путать latency запроса и ожидание очереди; фиксировать окно/N |
| Tools | S2 `assistant_tool_calls` (имя, статус, latency, ошибка), 8 tools | расширяется: агрегаты по tool (успех/ошибка/число), per-request список tools; новые tools не добавляются | S2-набор 8 tools не менять; не показывать аргументы/результаты с пользовательским текстом |
| Ошибки/retry | `error_code`, `attempt`, retry/backoff, `failed`/`processing` в S1/S2 | расширяется: `retry_count`, error rate, повторы/идемпотентные replay-счётчики, алерты; рендер — своя retry-политика | не менять S1/S2-семантику попыток; не скрывать failed/отмены |
| Бюджет | `AI_DAILY_BUDGET_USD`, turn-лимиты, `BudgetService`, `BUDGET_EXCEEDED` | расширяется: метрика использования/лимита, алерт при превышении/приближении, отчёт по расходу | правило бюджета и проверка до вызова не меняются; модель не обходит |
| health/ready | `/health/live`, `/health/ready`, worker heartbeat | сохраняется; добавляются `/metrics` API/worker (внутренние) и healthchecks Prometheus/Grafana; готовность приложения не зависит от мониторинга | не включать Prometheus/Grafana в `/health/ready` API; `metrics` не через Caddy |
| JSON-логи | pino, без секретов/ПД/тел запросов | сохраняется; observer/report логируют только метрики/ids/коды, без текстов | не дублировать в логи полные промпты/документы |
| S3/MinIO | S2 приватный bucket для RAG, minio-init | расширяется: приватные префиксы для шаблонных медиа, музыки, черновиков/рендеров; тот же bucket/сервис | не делать публичный bucket; не хранить бинарники в БД; не добавлять новый storage-сервис |
| pg-boss | S1 очередь job, S2 RAG-очередь | расширяется: очередь рендера (`reels-render`), observer-очередь/расписание (`reels-observer`) | без Redis; один рендер одновременно; не блокировать AI-очередь |
| Идемпотентность | `Idempotency-Key`, pending actions, job-снимки | расширяется: render/export/observer-отчёты/алерты идемпотентны; draft-версии неизменяемы | не менять S1/S2 idempotency-контракты |
| Стек мониторинга | нет (ADR-009: JSON logs + admin metrics) | добавляется: Prometheus + Grafana, provisioning как код | не добавлять Langfuse/Sentry/Alertmanager/ClickHouse/Redis |
| Per-request экспорт | события/таблицы S1/S2 | добавляется: `/metrics` + instrumented counters/histograms; per-request read model | не хранить high-cardinality labels (trace/job/user) в Prometheus |
| Read-only monitoring API | нет (только admin metrics) | добавляется: `/v1/monitoring/*` | не давать write-доступ агенту; не отдавать сырые тексты/секреты |
| Агент-наблюдатель | S2 assistant с 8 tools (не наблюдатель) | добавляется: отдельный сервис observer + read API; S2 assistant и 8 tools не меняются (Q-S3-1=A) | не смешивать с агентом-аналитиком промптов; 8 tools не менять |
| Алерты/доставка | нет | добавляется: правила error spike/budget, dedup/cooldown, Telegram-бот владельца только для исходящих (Q-S3-2) | не дублировать алерты Grafana и observer; один путь уведомлений; Q&A не через бота |
| Намеренная поломка | не было | добавляется: управляемая проверка на VPS/тестовом стенде | без постоянных изменений production; без потери данных |

### 1.6 Роли и доступ

| Роль | Доступ S3 |
|---|---|
| Владелец (owner) | шаблоны (создание/версии/статусы/архив), музыка (загрузка/метаданные/права/архив), мониторинг/dashboard, read API, ручной запуск отчёта, ревью черновиков (approve/reject выполняет owner), настройки мониторинга через env/провайдера |
| Автор (author) | генерация, подтверждение раскадровки и запрос рендера, просмотр своих черновиков/версий; выбор трека из активной библиотеки; не управляет шаблонами/музыкой; не одобряет/не отклоняет свой черновик; мониторинг — только если owner |
| Observer (отдельный сервис) | отдельный процесс/сервис Compose (тот же worker-образ, свой запуск/расписание/правила/доставка); читает метрики только через monitoring API; audit пишет только через внутренний endpoint; без бизнес-данных, пользовательских JWT, полных промптов/ПД/секретов (кроме своих сервисных токенов) |
| Prometheus/Grafana | внутренняя сеть; Grafana — только owner через TLS и отдельную аутентификацию; Prometheus не публичен |

`reviewer` не активируется в S3: `USER_ROLES`/OpenAPI/generated client/seed не
расширяются; ревью черновиков выполняет `owner`; автор не одобряет свой черновик;
`reviewer` остаётся вне активных ролей S3. S1/S2-контракты не переписываются.
Агент-наблюдатель = отдельный сервис `observer` (не пользователь и не owner-JWT).
Один seeded профиль; второй профиль — только в тестовой БД. Права проверяются на
сервере; `profile_id` из запроса модели/агента не доверяется. Agent token привязан к
профилю и только к чтению мониторинга; отдельный сервисный токен observer — только на
внутренний audit-endpoint.

### 1.7 Допущения и зависимости

- S1/S2 приняты условно; production на S2-контуре; S3 не ломает S1/S2.
- VPS — целевой 4 vCPU / 8 GB; Prometheus + Grafana + observer добавляют 3 сервиса и volumes;
  без Redis и внешних SaaS. При нехватке RAM — замер и явное решение, не скрытое
  отключение мониторинга.
- В образе worker есть `ffmpeg`/`ffprobe`; платное генеративное видео не используется.
- 10–20 шаблонов (исходники с правами) и 10–20 треков — данные владельца; до приёмки
  загружены. Без них приёмка блокируется, а не подменяется меньшим числом.
- Приватный bucket S3/MinIO из S2; S3 использует его же с новыми приватными префиксами.
- `LLM_API_KEY` (DeepSeek), S3-ключи — только VPS `.env` (root-only); в CI — fake;
  ключи не в GitHub/CI/APK/web/репозитории/логах. `.env` не читается и не печатается.
  `OPENAI_API_KEY` для эмбеддингов больше не требуется (S2-amendment: локальная
  e5-base/768); старый OpenAI-ключ не используется, его отзыв — отдельно пользователем.
  Локальная ONNX-модель e5-base поставляется в образе/детерминированном кэше с checksum,
  без скачивания с Hugging Face в рантайме.
- Форма агента и канал доставки зафиксированы решениями пользователя (§1.9): отдельный
  сервис observer (S2-помощник и 8 tools не меняются) и Telegram-бот владельца только
  для исходящих отчётов/алертов; вопросы — через web/API (`POST /v1/monitoring/ask`),
  не через бота.
- Для намеренной поломки нужно согласованное окно и обратимые действия; секреты не
  подменяются и не печатаются.

### 1.8 Оценка

| Часть | Оценка |
|---|---|
| Медиа-контур (видео/рендер, шаблоны, музыка, ревью/экспорт) | 8,5–10,5 ч |
| Мониторинг и агент-наблюдатель (стек, per-request метрики, read API, observer, доставка, проверка; observer детерминирован, без LLM) | 4,5–6,0 ч |
| S2-amendment: локальные embeddings e5-base 768 (провайдер/модель в образе, миграция 1536→768, переиндексация, тесты) | 1,0–1,5 ч |
| **S3 итого** | **14–18 ч** |
| S1 + S2 | 22,75–23,75 ч |
| S3 + S4 + S5 | 19,25–25,25 ч |
| **Неделя S1–S5** | **42–49 ч**; лимит до 49 ч принят решением пользователя 2026-12-18 (был 36–42 ч) |

S4/S5 (3,5–4,5 и 1,75–2,75) не меняются и не начинаются. Прежняя оценка S3 8,5–10,5 ч
относилась только к медиа-контуру; добавление Day 33 monitoring и e5-base amendment
даёт рост, но S3 остаётся 14–18 ч за счёт детерминированного observer без LLM
(мониторинг снижен до 4,5–6,0 ч) и распределения 1,0–1,5 ч на embedding-amendment.
Must не сокращается; лимит до 49 ч принят явно (Q-S3-3); итог 42–49 ч укладывается в
49 ч. S3-критерии не ослабляются. Read-only preview draft-версии до approve (решение
2026-12-18, §1.11) входит в существующую подзадачу ревью/экспорта S3P-04 (1,5–2 ч) и не
увеличивает S3/итог; отдельного рендера/БД/миграции/экспорта не добавляет. При
фактическом выходе за диапазон — явный вопрос пользователю, не скрытое сокращение Must.

### 1.9 Решения пользователя по S3 (2026-12-18)

Открытых продуктовых вопросов по S3 нет; решения зафиксированы и обязательны для
реализации/приёмки.

- **Q-S3-1 = A. Форма агента-наблюдателя:** отдельный сервис observer
  (pg-boss-расписание и алерты) + owner-only read-only `POST /v1/monitoring/ask`;
  S2-помощник и его 8 tools не меняются. Варианты B (monitoring-tools в S2-помощнике)
  и C (оба) отклонены.
- **Q-S3-2 = Telegram-бот владельца:** только исходящие отчёты по расписанию и
  алерты; вопросы агенту — через web/API (`POST /v1/monitoring/ask`), не через бота.
  Секреты `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` — только VPS; входящий
  webhook/polling/whitelist чата не нужны. Webhook/email/owner-уведомления не
  выбираются.
- **Q-S3-3 = новый лимит до 49 ч:** S3 14–18 ч (медиа 8,5–10,5 + мониторинг/агент
  5,5–7,5; после S2-amendment это медиа 8,5–10,5 + мониторинг 4,5–6,0 + e5-base/768
  1,0–1,5 — те же 14–18 ч), неделя 42–49 ч; S4/S5 не трогать, Must не сокращать.
  Прежний лимит 36–42 ч заменён явным решением; скрытое сокращение Must остаётся
  запрещённым.
- **Preview draft-версии до approve (2026-12-18):** read-only preview файла
  draft-версии для owner-ревьюера до approve; скачивание/экспорт — только после
  approve; отдельного download-draft нет; ревью — человек (owner), агент-наблюдатель к
  ревью не относится. Детали — §1.11 и `amendments/2026-12-18-draft-preview.md`.
- **Стек:** Prometheus + Grafana (self-hosted) выбран аналитиком в рамках делегированного
  пользователем выбора и обоснован в §2.1; решение сохраняется.

### 1.10 S2-amendment (2026-12-18): embeddings e5-base/768

Датированное дополнение к S2: `learn/final-project/amendments/2026-12-18-rag-e5-base.md`.
Оно не переписывает `tz-sprint-02.md`/`scenarios-sprint-02.md`/S1/S2-критерии, а
применяется к активным S3-документам. Действующее решение:

- Production embeddings — локальная ONNX `intfloat/multilingual-e5-base`, 768 измерений;
  OpenAI embeddings (`text-embedding-3-large`, 1536) больше не используются.
- Не меняются: S2-помощник, 8 tools, pending/confirm, RAG-контракты чата/поиска/citations
  (кроме провайдера/размерности), DeepSeek как LLM; S1/S2-история не переписывается.
- Причина: с VPS `api.openai.com` → 403 `unsupported_country_region_territory`; VPN на
  ПК не решает серверный вызов; прежняя readiness `embeddings=ok` проверяла только
  конфигурацию, а не загрузку/размерность модели. Старый OpenAI-ключ не используется;
  отзыв — отдельно пользователем; секреты не печатаются.
- E5-специфика: префиксы `query:` (запрос) и `passage:` (документ/чанк); mean pooling +
  L2-нормализация; лимит 512 токенов (включая префикс); token-aware chunking для новых
  чанков, для существующих — сохранение `chunk_id`/текста/страниц/позиций, вход
  усекается только для эмбеддинга с фиксацией признака; версия/revision модели, путь и
  SHA-256 закрепляются; модель доступна без скачивания с Hugging Face в рантайме (образ/
  детерминированный кэш); оценка ресурсов/латентности — в amendment и §2.3/плане.
- Readiness проверяет готовность локальной модели (загрузка, 768, revision/checksum), а
  не ключ; production не требует `OPENAI_API_KEY` и не вызывает OpenAI; DeepSeek
  `LLM_API_KEY` сохраняется.
- Миграция: новая forward-миграция `vector(1536)` → `vector(768)` и HNSW 768; применённые
  миграции не редактируются; безопасный путь — промежуточная nullable-колонка/индекс,
  переиндексация, переключение чтения, удаление старой колонки отдельной миграцией;
  тексты/страницы/цитаты/`chunk_id` не ломаются; существующие RAG-документы
  переиндексируются; если документов нет — проверка количества и фиксация в протоколе.
- Стоимость: внешняя стоимость embeddings = 0; локальные токены/вызовы/latency/ошибки
  учитываются; общий `AI_DAILY_BUDGET_USD` для LLM не ломается.
- CI/тесты: без реального OpenAI-ключа и без сетевых вызовов HF в рантайме; e5-base/768
  проверяется локальным артефактом/кэшем образа; проверка ingestion → search → citations
  и отсутствия вызовов OpenAI; `EMBEDDING_PROVIDER=local` или `fake` — где допустимо.
- Env: `EMBEDDING_PROVIDER` — local (не openai; ONNX — реализация провайдера),
  `EMBEDDING_MODEL`,
  `EMBEDDING_MODEL_REVISION`, `EMBEDDING_MODEL_PATH`, `EMBEDDING_MODEL_SHA256`,
  `EMBEDDING_DIMENSIONS=768`, `EMBEDDING_MAX_TOKENS=512`, `EMBEDDING_QUERY_PREFIX`,
  `EMBEDDING_PASSAGE_PREFIX`, `EMBEDDING_BATCH_SIZE`, `EMBEDDING_TIMEOUT_MS`,
  `EMBEDDING_MAX_RETRIES`, `EMBEDDING_RETRY_BASE_MS`, `EMBEDDING_ONNX_THREADS`;
  `OPENAI_EMBEDDING_*`/обязательный `OPENAI_API_KEY` не действуют.
- Оценка: 1,0–1,5 ч в S3 (§1.8); S3 остаётся 14–18 ч, итог 42–49 ч (≤49).

### 1.11 Решение 2026-12-18: read-only preview draft-версии до approve

Датированное дополнение к S3: `learn/final-project/amendments/2026-12-18-draft-preview.md`.
Пользователь 2026-12-18: owner-ревьюер должен видеть видео draft-версии до approve;
скачивание — только после approve.

- Preview — только чтение: `GET /v1/drafts/{id}/versions/{version}/preview`; файл
  draft-версии отдаётся inline из приватного S3/MinIO через API, без
  `Content-Disposition: attachment`, без записи экспорта и без разрешения скачивания;
  отдельного download-draft не добавляется. Скачивание/экспорт — только после approve.
- Доступ: owner (ревью) и author своего черновика; чужие/недоступные — 401/403/404;
  author не одобряет свой черновик; ревью выполняет человек (owner), роль `reviewer`
  не активируется; агент-наблюдатель к ревью/preview не относится.
- Preview не меняет статус версии, job-снимок и ревью, не создаёт `exports`, не эмитит
  `export.generated/downloaded`; trace/аудит — событие `draft.version.previewed`.
- Оценка: preview входит в существующую подзадачу ревью/экспорта (S3P-04, 1,5–2 ч);
  S3 остаётся 14–18 ч, итог 42–49 ч в пределах лимита до 49 ч, S4/S5 не тронуты,
  Must не сокращён. При фактическом выходе за диапазон — вопрос пользователю, а не
  скрытое сокращение Must.

## 2. Day 33: мониторинг и агент-наблюдатель

### 2.1 Выбор минимального стека и обоснование

Требования: один VPS; Docker Compose; без Redis; автоматический подъём вместе с
сервисом; без ручных настроек; приватность; стоимость; совместимость с текущим
API/worker; read-only доступ агента; минимум сервисов.

| Критерий | Prometheus + Grafana (выбрано) | Langfuse | Sentry |
|---|---|---|---|
| Состав | 2 контейнера стека (TSDB + UI) + отдельный observer; без своей БД/Redis/ClickHouse | self-hosted требует БД/ClickHouse/Redis/S3 (тяжело); cloud — внешний SaaS | self-hosted — много контейнеров, Redis/ClickHouse; cloud — внешний SaaS/ключ |
| Per-request стоимость/токены/latency/tools/ошибки | Счётчики/histogram + существующие события S1/S2 | LLM-трассы/промпты; дублирует события S1/S2 | Ошибки/трейсы; нет стоимости/токенов/tools как основного |
| Приватность | Всё на VPS; наружу ничего | Cloud — данные уходят; self-hosted тяжело | Cloud — данные уходят; self-hosted тяжело |
| Стоимость | $0 лицензий; 2 контейнера стека + observer | лицензия/ресурсы/облако | лицензия/ресурсы/облако |
| Без Redis/лишних сервисов | да | обычно нет | self-hosted нет |
| Доступ агента | Prometheus HTTP API + read-only API приложения | SDK/API, но лишний контур | API, но лишний контур |

Решение: **Prometheus + Grafana, self-hosted, на том же VPS**. Prometheus — scrape
`/metrics` API и worker, хранение агрегатов/временных рядов, правило алертов/запросы;
Grafana — provisioned datasource/dashboard как код. Alertmanager не добавляется:
доставку алертов делает observer (отдельный сервис; один путь уведомлений, без дублей с Grafana).
Langfuse и Sentry не выбираются: дублируют существующие события, требуют лишних
сервисов/Redis или внешнего SaaS, нарушают приватность/минимализм. OTel/ClickHouse/
Kafka/Kubernetes не добавляются. Плата только за VPS; RAM/диск — в рамках целевого VPS.

### 2.2 Состав и автоматический подъём

- Compose добавляет 3 сервиса: `prometheus`, `grafana` и `observer`; API/worker/Postgres/
  MinIO/Caddy сохраняются. `observer` — отдельный процесс/сервис (тот же worker-образ,
  свой entrypoint, запуск, расписание/очередь, правила, доставка; не модуль внутри
  worker). Redis отсутствует. Конфиги Prometheus и provisioning Grafana лежат в
  репозитории и монтируются read-only; образы закреплены по версии (имена image-переменных
  в §7). Ручная настройка не требуется: datasource, dashboard, scrape-цели, retention —
  из файлов репозитория.
- Автоподъём: `docker compose up -d`/bootstrap/deploy поднимает мониторинг вместе с
  сервисом; systemd-юниты/`restart: unless-stopped`; deploy тянет закреплённые образы;
  bootstrap создаёт volumes. Отдельных ручных шагов входа/настройки нет; проверка —
  `GET /-/healthy` Prometheus, `/api/health` Grafana и healthcheck/ heartbeat `observer`.
- Сеть и доступ: Prometheus — только внутренняя сеть, порт не публикуется. Grafana —
  внутренний порт, наружу только через Caddy по TLS на `https://<DOMAIN>/monitoring/`
  с отдельной аутентификацией owner (не анонимно, регистрация выключена). Prometheus API
  не публикуется. API/worker/observer `/metrics` — только внутренняя сеть, Caddy их не
  проксирует; Prometheus scrape-цены включают API, worker и observer. `observer` не
  публикует портов; наружу только исходящие запросы в monitoring API, внутренний
  audit-endpoint и Telegram Bot API.
- Готовность приложения не зависит от Prometheus/Grafana/observer: `/health/ready` API
  проверяет свои зависимости (БД/очередь/миграции/S3/конфиг), а не мониторинг. Падение
  мониторинга не должно ронять API/worker; observer при этом сообщает о деградации
  мониторинга (§2.5). Health Prometheus/Grafana/observer **не является гейтом деплоя
  API**: deploy проверяет `/health/ready` API; здоровье мониторинга — отдельный
  диагностический сигнал/отчёт, а не условие выпуска API.
- Volumes: `prometheus_data`, `grafana_data`; у `observer` отдельного volume нет (audit —
  в своих таблицах, доставка — Telegram). Существующие volumes не меняются. Resources:
  закреплённые образы, mem_limit для Prometheus/Grafana/observer, retention; диск — в
  рамках 120–160 GB NVMe.
- Retention: Prometheus 30 дней (`PROMETHEUS_RETENTION`), Grafana — хранение настроек;
  события S1/S2 — 30 дней; audit отчётов/алертов/доставок/запусков observer — 90 дней
  (`MONITORING_AUDIT_RETENTION_DAYS`).
- Внешний uptime-монитор остаётся вне S3: observer на том же VPS не сообщит, что лёг
  сам VPS; это ограничение фиксируется, а не скрывается.
- CI: проверка конфигов Prometheus (promtool check config/rules) и provisioning Grafana,
  Compose-config (включая `observer`), наличие `/metrics`, отсутствие секретов/публичных
  портов; реальные ключи в CI не нужны. Deploy проверяет `/health/ready` API; health
  Prometheus/Grafana/observer и дашборд-провижининг фиксируются отдельно, не блокируют
  API-деплой.

### 2.3 Метрики по каждому запросу к модели

Два уровня, чтобы не путать вызов модели и пользовательский запрос:

- **model_call** — один вызов LLM или эмбеддингов: provider, model, stage/kind, тип
  (prompt/completion/embedding), токены, стоимость, latency, статус, error_code, попытка
  (attempt), retry.
- **request** — пользовательский запрос (job, assistant-turn, RAG-chat-turn): суммарные
  стоимость/токены/latency, инструменты (имя, число вызовов, успех/ошибка), ошибки,
  retry/повторы, attempts, `trace_id`, `job_id`/`turn_id`, статус, время.
  `request` не подменяет `model_call`: top-N дорогих/медленных считается по request, а
  детализация стоимости — по model_call.

Состав обязательных метрик:

- стоимость и количество токенов: LLM prompt/completion и embeddings; за запрос, за
  период, по kind/stage/model/статусу; total cost. Embeddings — локальная e5-base/768
  (S2-amendment): внешняя стоимость 0, но локальные токены/вызовы/latency/ошибки
  учитываются; общий `AI_DAILY_BUDGET_USD` для LLM не меняется;
- время ответа: latency запроса и вызова, queue wait отдельно; p50/p95/p99 с `n`;
- инструменты: какие инструменты вызывались, сколько раз, успех/ошибка, по запросу и за
  период; без аргументов/результатов с пользовательским текстом;
- ошибки: error_code, доля ошибок (включая таймауты, лимиты, бюджет, отмены);
- повторные запросы: retry/attempts, повторные попытки модели/инструмента, идемпотентные
  replay (повтор с тем же ключом) — отдельными счётчиками; знаменатель — все запуски.

Источники (не дублировать): существующие события/таблицы S1/S2 (`job_events`,
`assistant_turns`, `assistant_tool_calls`, `rag_document_events`, `rag_chat_turns`,
`ai_exchanges` не отдаётся наружу) — источник per-request деталей и top-N; Prometheus —
источник агрегатов/временных рядов для dashboard/алертов. Instrumentation добавляется в
точки уже существующих вызовов; если какого-то поля/счётчика не хватает — аддитивное
событие/поле, без изменения семантики S1/S2.

Prometheus-метрики (имена фиксируются; менять — через ревью контракта):

| Метрика | Тип | Смысл |
|---|---|---|
| `reels_ai_requests_total{kind,stage,provider,model,status}` | counter | число вызовов модели (ok/error) |
| `reels_ai_tokens_total{kind,stage,provider,model,type}` | counter | prompt/completion/embedding токены |
| `reels_ai_cost_usd_total{kind,stage,provider,model}` | counter | стоимость вызовов |
| `reels_ai_request_duration_seconds{kind,stage,provider,model}` | histogram | latency вызова |
| `reels_ai_retries_total{kind,stage,reason}` | counter | повторы/retry |
| `reels_tool_calls_total{tool,status}` | counter | вызовы инструментов |
| `reels_ai_errors_total{kind,stage,error_code}` | counter | ошибки по кодам |
| `reels_ai_requests_replayed_total{kind}` | counter | идемпотентные повторы запросов |
| `reels_budget_used_usd{scope}` | gauge | израсходовано за период бюджета |
| `reels_budget_limit_usd{scope}` | gauge | лимит бюджета |
| `reels_budget_exceeded_total{scope}` | counter | отказы по бюджету |
| `reels_queue_depth{queue}` | gauge | глубина очереди |
| `reels_queue_oldest_age_seconds{queue}` | gauge | возраст старейшей задачи |
| `reels_render_jobs_total{status}` | counter | рендеры (ok/error) |
| `reels_render_duration_seconds` | histogram | длительность рендера |
| `reels_worker_heartbeat_age_seconds` | gauge | возраст heartbeat worker (экспортирует API по `worker_heartbeats`, поэтому виден и при остановленном worker) |
| `reels_worker_up` | gauge | worker online по heartbeat (экспортирует API; 0 при остановленном worker) |
| `reels_observer_runs_total{status}` | counter | запуски observer |
| `reels_observer_deliveries_total{channel,status}` | counter | доставка отчётов/алертов |
| `reels_observer_alerts_fired_total{rule}` | counter | срабатывания алертов |

Правила: никаких high-cardinality labels (trace_id, job_id, user_id, document_id,
имя файла, текст, error_message, аргументы tool) в Prometheus; error_code — из
ограниченного allowlist; метки — только из перечисленных; единицы измерения и окна
фиксируются; `n` показывать; p99 на малой выборке не использовать для решений.
Секреты, ПД, тексты документов, полные промпты и ответы в метрики/логи/отчёты не
попадают. Метрики с профилем не смешиваются; в MVP один профиль, фильтр профиля —
серверный в read API (для будущих профилей — без изменения формата).

### 2.4 Read-only monitoring API

Назначение: агент (и owner) сами забирают метрики за период и отвечают на вопросы о
состоянии сервиса. Публичный `/v1/monitoring/*` только читает; не меняет бизнес-данные,
промпты, настройки, tools, бюджет и конфигурацию. Служебная запись observer в его
audit-таблицы выполняется отдельным внутренним endpoint (`/v1/internal/monitoring/
observer/*`, service token, private-сеть; не входит в публичный read API; agent token
туда не проходит). Все ответы — с `trace_id`/окном; ошибки — конверт
`{error:{code,message,trace_id}}`.

| Метод и путь | Назначение | Доступ | Успех (поля, без текстов/секретов) |
|---|---|---|---|
| `GET /v1/monitoring/summary` | Сводка за `[from,to)`: расход, токены, запросы, latency p50/p95/p99 с n, error_rate, retry_rate, tools, бюджет | owner JWT или agent token (read-only) | period, requests_total, cost_usd{llm,embeddings,total}, tokens{prompt,completion,embedding}, latency_ms{p50,p95,p99,n}, error_rate, retry_rate, tools[], budget{limit,used,ratio}, sources{postgres,prometheus,degraded} |
| `GET /v1/monitoring/top` | Top-N самых дорогих/медленных запросов за период (`metric=cost|latency`, `kind`, `limit`) | owner/agent | items[{rank, request_id, trace_id, kind, job_id|turn_id, cost_usd, tokens, latency_ms, tools_count, attempts, status, error_code, created_at}] |
| `GET /v1/monitoring/requests` | Список запросов с фильтрами `kind,status,error_code,from,to`, сортировкой, limit/cursor | owner/agent | items (как в top), cursor, limit |
| `GET /v1/monitoring/requests/{id}` | Детали одного request: per-call стоимость/токены/latency/retry и tools; без промптов/текстов | owner/agent | request, calls[], tools[], errors[], retries |
| `GET /v1/monitoring/tool-calls` | Агрегаты по инструментам за период (имя, число, успех/ошибка, latency) | owner/agent | items[{tool,total,succeeded,failed,latency_ms p50/p95/p99,n}] |
| `GET /v1/monitoring/timeseries` | Временной ряд для dashboard/отчёта (metric, from, to, step) | owner/agent | points[{ts,value}], degraded |
| `GET /v1/monitoring/budget` | Использование дневного/задачного бюджета и остаток | owner/agent | scope, limit_usd, used_usd, remaining_usd, ratio, exceeded |
| `GET /v1/monitoring/alerts` | История/статус алертов (open/resolved) | owner | alerts[] |
| `GET /v1/monitoring/reports` | История отчётов observer (status/delivery) | owner | reports[] |
| `POST /v1/monitoring/ask` | Вопрос о состоянии сервиса: `{question, from?, to?}`; ответ строится только по метрикам | owner (web/API; не через Telegram-бота) | answer, data{...}, period, trace_id, sources/degraded |
| `POST /v1/monitoring/reports` | Ручной запуск отчёта за период (owner) | owner | report_id, status, trace_id |

Правила: период `[from,to)` UTC; по умолчанию последние 24 ч; окно ограничено
(например, ≤90 дней) и валидируется; from < to; лимиты: top/requests `limit` 1–100
(по умолчанию 10), rate limit на agent token (например, 60 запросов/мин), защита от
перебора; `profile_id` — серверный из аутентификации/токена, не из query/agent.
Ошибки: 400 (окно/фильтр), 401/403 (токен/роль), 404 (чужой request), 429 (лимит),
503/degraded (Prometheus/Postgres недоступен) — с явным `degraded`, а не нулями.
Доступ агента: отдельный `MONITORING_AGENT_TOKEN` (bearer, secret, только VPS),
scope `monitoring:read`, один профиль, только перечисленные GET; не owner JWT, не JWT
пользователя, не доступ к БД; **не даёт доступа к внутреннему audit-endpoint и не
позволяет писать**. Owner-доступ — JWT owner из S1/S2. Отдельный
`OBSERVER_SERVICE_TOKEN` (secret, только VPS) — только для внутреннего audit-endpoint
observer и только на запись собственных audit-таблиц; не пользовательский JWT, не
доступ к бизнес-таблицам/промптам/документам. Все запросы
аудируются (trace, actor, окно, фильтры) без секретов. Через API не отдаются: тексты
документов/промптов/ответов, аргументы/результаты tools, ПД, JWT, ключи, `ai_exchanges`,
полные payload событий. Границы: read-only, без записи/мутаций; API не является
интерфейсом управления промптами/настройками/бюджетом.

### 2.5 Агент-наблюдатель

Форма — Q-S3-1 = A (решение пользователя): **отдельный сервис `observer`** (тот же
worker-образ, свой процесс/entrypoint/расписание/правила/доставка; pg-boss-очередь
`reels-observer`), плюс owner-only read-only `POST /v1/monitoring/ask`; S2-помощник и его
8 tools не меняются. Варианты B/C отклонены; monitoring-tools в S2-помощник не
добавляются. `observer` — не модуль внутри worker: остановка worker не останавливает
наблюдателя.

Разведение чтения и записи (B-S3-3): observer читает метрики **только** через monitoring
API (read-only agent token) и не имеет доступа к бизнес-таблицам/пользовательским JWT/
полным промптам/ПД/секретам. Служебную запись observer (audit: `monitoring_reports`,
`monitoring_alerts`, `monitoring_deliveries`, `monitoring_observer_runs`) он выполняет
**только через внутренний audit-endpoint** API (`/v1/internal/monitoring/observer/*`,
service token, только private-сеть, Caddy не проксирует); прямого доступа к бизнес-БД у
него нет. Для pg-boss-расписания observer использует отдельную БД-роль/соединение
`OBSERVER_DATABASE_URL` только на собственную очередь `reels-observer`, без доступа к
бизнес-таблицам и audit-таблицам. Внутренний endpoint принимает только агрегаты/ids/
коды, не принимает тексты/промпты/ПД/секреты.

Поведение (отдельный сервис `observer`; S2-помощник не задействован):

1. Агент сам ходит в API мониторинга (read-only, за период) и получает агрегаты,
   top-N, tools, ошибки, бюджет. Никаких прямых запросов к бизнес-БД/секретов; только
   monitoring API; запись — только через внутренний audit-endpoint. Недоступность
   API/Prometheus/Postgres — явная деградация, а не «всё хорошо» и не выдуманные числа.
2. Отчёт по расписанию: период — предыдущие 24 ч UTC (настраиваемо), запуск в заданное
   время (`OBSERVER_SCHEDULE_CRON`), содержимое: расход (total/LLM/embeddings), токены,
   число запросов, самые дорогие top-N, самые медленные top-N, доля ошибок и топ
   error_code, retry/повторы, инструменты и число вызовов, использование бюджета,
   при необходимости — изменение к прошлому периоду. Числа — из API; ссылки на
   метрики/окно; без секретов/ПД/текстов. Отчёт идемпотентен по периоду
   (уникальный ключ), повторный запуск не дублирует доставку.
3. Ответы на вопросы: вопрос owner (`что происходит`, `расход за период`, `самые
   дорогие/медленные`, `доля ошибок`, `какие инструменты`) → агент забирает метрики за
   период → отвечает по данным с числами, окном и оговоркой про источник/деградацию.
   Нет данных — прямо говорит «нет данных/период пуст/мониторинг недоступен», не
   угадывает. Формулировка детерминированная (шаблоны по метрикам/ids); LLM в S3
   observer не используется, ключи LLM observer не нужны; промпт-инъекция в метриках/
   логах не меняет правил и не даёт прав.
4. Алерты: observer периодически (например, 1 раз в минуту) оценивает правила по
   API/метрикам: (а) всплеск ошибок — error rate > порога в окне при достаточном n
   (например, >5% за 5 минут при n≥20; настраиваемо), таймауты/лимиты/бюджет отдельно;
   (б) превышение/приближение к бюджету — доля использования `AI_DAILY_BUDGET_USD` или
   `BUDGET_EXCEEDED`; пороги по умолчанию и env. При срабатывании — немедленное
   сообщение в Telegram-бот владельца (не ждать расписания), с окном, значением, порогом, метрикой и
   trace/ссылкой. Дедупликация по rule+окно, cooldown, повтор без спама; resolved —
   отдельное сообщение; сбой доставки — retry/backoff, запись `failed`, видимый статус,
   не тихая потеря. Ложных алертов на здоровом сервисе быть не должно (n/окно/порог).
5. Границы: агент только читает метрики; не меняет промпты, настройки, шаблоны, tools,
   бюджет и бизнес-данные; не предлагает/не применяет изменения промптов (это не
   агент-аналитик); не публикует и не скачивает документы; не имеет доступа к
   `OPENAI_API_KEY`/`LLM_API_KEY`/S3-ключам/паролям/JWT; не печатает секреты/ПД/тексты.
   Наблюдатель — не пользователь: его отчёт не считается решением человека и не
   запускает бизнес-write-операции; единственная запись — собственный audit через
   внутренний endpoint (monitoring_*), без бизнес-данных.
6. LLM в S3 observer **не используется**: отчёт/ответы/алерты детерминированы из чисел
   и шаблонов; LLM-ключи/порт observer не нужны, расход observer не входит в
   `AI_DAILY_BUDGET_USD` (только инфраструктура/БД). Если позже понадобится LLM-
   формулировка — отдельное решение с описанием порта/ключа на VPS и учёта стоимости.
7. Наблюдаемость: `observer.run.started/completed/failed`, `observer.metrics.fetched`,
   `observer.report.generated/delivered`, `observer.alert.triggered/resolved`,
   `observer.delivery.failed` — в audit-таблицах observer/логах (не в `job_events` и не
   в бизнес-таблицах); trace_id, период, статус, длительность, Telegram-доставка; без
   секретов/ПД/текстов.

### 2.6 Доставка сводки и алертов

Канал — Q-S3-2 = Telegram-бот владельца (решение пользователя): только исходящие отчёты
по расписанию и алерты. Вопросы агенту — через web/API (`POST /v1/monitoring/ask`), не
через бота. Входящий webhook/polling/whitelist чата не нужны; бот не принимает
команды/сообщения и не является интерфейсом Q&A. Адаптер доставки один — Telegram
Bot API; webhook/email/внутрипродуктовые уведомления и второй канал не добавляются.

- Секреты: `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` — только VPS `.env` (root-only); не в
  GitHub/CI/APK/web/репозитории/логах. В CI — заглушка/тестовый приёмник без
  prod-секретов.
- Содержимое: только агрегаты/ids/коды/окно/порог/стоимость; без промптов, текстов
  документов, ПД, JWT, ключей, аргументов tools. Формат — компактный текст с явным
  периодом и источниками; деградация — явной строкой.
- Проверка: тестовое сообщение владельцу; доставка отчёта и алерта; повтор при сбое;
  идемпотентность по периоду/деду; cooldown; отсутствие секретов в логах/отчётах.
- Q&A в боте отсутствует: вопросы owner — через `POST /v1/monitoring/ask`/web; бот не
  отвечает на входящие и не хранит историю чата.

### 2.7 Намеренная поломка: способы и метрический след

Проверка выполняется в согласованном окне; предпочтительно тестовый стенд/этап с
fake-режимами, на production — только обратимые действия с одобрения владельца и
восстановлением. Агент должен назвать проблему по метрикам (числа, окно, метрика), а не
общими словами; здоровое состояние — без ложных алертов.

| # | Как сломать (конкретно) | Что ждёт агент/метрики | Что считается провалом |
|---|---|---|---|
| 1 | Остановить worker на 2–5 минут (`docker compose stop worker`) в согласованном окне; затем вернуть | `up{job="worker"}=0`/отсутствие scrape, `reels_worker_heartbeat_age_seconds` растёт, `reels_queue_depth`/`reels_queue_oldest_age_seconds` растут, `GET /health/ready` отдаёт 200, поле `worker.online=false` (heartbeat устарел; это не 503), новые job не обрабатываются; **observer (отдельный сервис) остаётся жив и присылает алерт/отчёт с числами метрик**; агент называет worker/очередь, а не «ошибки AI» | агент говорит «всё хорошо» или угадывает причину без метрик; алерт не пришёл/пришёл ложно; observer остановился вместе с worker |
| 2 | На тестовом стенде/этапе спровоцировать ошибки AI: `FAKE_LLM_MODE=error` (или `FAKE_TOOL_MODE=error` для tool) на ограниченное время; в production fake запрещён, ключи не менять | рост `reels_ai_errors_total`/`reels_ai_requests_total{status="error"}`, error rate выше порога, `reels_ai_retries_total`, error_code в top; агент называет AI-провайдера/ошибку и окно; немедленный алерт | агент обвиняет другой компонент/выдумывает; алерт не пришёл; секреты/промпты попали в сообщение |
| 3 | На тестовом стенде/этапе снизить `AI_DAILY_BUDGET_USD` (или иным законным способом довести до лимита) на ограниченное время | `reels_budget_used_usd`/`reels_budget_limit_usd`/`reels_budget_exceeded_total`, `BUDGET_EXCEEDED`, рост доли ошибок при исчерпании; немедленный алерт по бюджету; агент называет бюджет/лимит | агент не замечает лимит; бюджет обходится; алерт не пришёл; лимит меняется моделью/агентом |
| 4 | Остановить Prometheus или закрыть его внутренний доступ на 1–2 минуты (обратимо) | `up{job="prometheus"}=0`/нет данных; monitoring API отвечает `degraded`; observer сообщает «мониторинг недоступен/данные неполные», не «всё хорошо»; алерт/запись о деградации | агент выдаёт нули/«всё хорошо» как факт; молчаливый пропуск; потеря статуса |

После каждой поломки — восстановление, проверка `/health/ready`, метрик и отсутствия
дублей; след в протоколе: время, действие, метрики до/во время/после, ответ агента,
сработавший алерт, Telegram-сообщение (без секретов).

### 2.8 Хранение, retention, идемпотентность, env, порты, volumes, health, deploy, CI

- Retention: Prometheus 30 дней; события S1/S2 30 дней; audit отчётов/алертов/доставок/
  запусков observer 90 дней; Grafana — настройки/дашборды; очистка — по расписанию
  retention (задача очистки/настройка Prometheus TSDB), без ручных действий. Проверка
  фактической очистки — на тестовом стенде/по расписанию; если окно не воспроизводится —
  явная проверка конфигурации/расписания (S3-10/13/14).
- Идемпотентность: отчёт — уникальный ключ (тип+период), алерт — dedup key
  (rule+окно+порог), доставка — повтор без дублей; observer-запуск по расписанию не
  создаёт второй отчёт при рестарте; ручной запуск — отдельный idempotency key.
- Env — только имена, без значений: §7. Порты: API 3000 (существующий), worker
  metrics 9464 (внутренний), Prometheus 9090 (внутренний), Grafana 3000 (внутренний,
  наружу через Caddy `/monitoring/`), observer health — внутренний (без публикации);
  80/443 — Caddy. Prometheus и observer не публикуются.
- Volumes: `prometheus_data`, `grafana_data`; у observer отдельного volume нет;
  существующие `postgres_data`, `minio_data`, `caddy_data`, `caddy_config` не меняются.
- Healthchecks: Prometheus `/-/healthy`, Grafana `/api/health`; API/worker — существующие;
  observer — собственный healthcheck/heartbeat (внутренний, без публичного порта).
  Падение мониторинга не меняет `/health/ready` API; health мониторинга не является
  гейтом деплоя API.
- Bootstrap/deploy: Compose включает сервисы (в т.ч. `observer`); bootstrap создаёт
  volumes; deploy поднимает их вместе с сервисом; deploy проверяет `/health/ready` API;
  health Prometheus/Grafana/observer и dashboard-провижининг фиксируются отдельно и не
  блокируют выпуск API; откат — предыдущий тег образов. Ручная настройка не требуется.
- CI: promtool check config/rules, provisioning Grafana, compose-config (включая
  `observer`), тест `/metrics`, secret-scan; prod-ключи не используются (fake). Реальный
  `LLM_API_KEY` (DeepSeek) — только VPS; `OPENAI_API_KEY` для эмбеддингов не требуется
  (S2-amendment: локальная e5-base/768); observer LLM-ключи не нужны. `observer` не имеет доступа
  к бизнес-таблицам; pg-boss-роль — только на собственную очередь; audit — через
  внутренний endpoint.

### 2.9 Влияние на архитектуру (ADR-009)

ADR-009 (JSON logs + admin metrics без Prometheus/Grafana) обновляется: JSON-логи,
события и admin metrics остаются; S3 добавляет self-hosted Prometheus + Grafana и
отдельный сервис observer, read-only monitoring API и внутренний audit-endpoint.
Последствия: +3 контейнера (prometheus, grafana, observer) и volumes Prometheus/Grafana,
+instrumentation API/worker/observer, +RAM/диск, +provisioning/CI; S1/S2-контракты не
ломаются; внешние SaaS/Redis/ClickHouse не добавляются; приватность и стоимость — в
рамках VPS. Подробно — `docs/architecture.md` §15 (ADR-009, ADR-016…ADR-021) и §21.

## 3. Медиа-контур

### 3.1 Поток рендера

1. Job S1 получил идеи; человек выбрал идею; worker получил сценарий и раскадровку;
   job-снимок и артефакты неизменяемы.
2. Человек подтверждает раскадровку и выбирает шаблон/трек (если применимо) — явный
   шаг, а не автоматический рендер. Подтверждение создаёт draft (S3) и запрос рендера
   с `Idempotency-Key`.
3. Backend проверяет совместимость шаблона со сценарием/раскадровкой (слоты, лимиты
   текста, число сцен, длительность, обязательные слоты, права) и собирает
   **RenderManifest** (неизменяемый снимок).
4. RenderManifest ставится в очередь `reels-render` (pg-boss). Worker берёт одну задачу
   одновременно, выполняет локальный ffmpeg по allowlist-операциям, затем ffprobe.
5. Результат: `without_music` (video-only) создаётся всегда; `with_music` (видео +
   аудио выбранного трека) — только если трек выбран; если трек не выбран — только
   `without_music`, `with_music` отсутствует (не пустой файл). Файлы — в приватный
   S3/MinIO; метаданные/checksum/ffprobe — в БД; draft-версия становится `ready` или
   `failed` с причиной. Временные файлы удаляются.
6. Draft-версия неизменяема; ревью — по ней; rework/изменение — новая версия; старые
   версии не перезаписываются.

### 3.2 RenderManifest и надёжность

- Manifest фиксирует: `draft_version_id`, `job_id`, версию шаблона/TemplateSpec,
  сцены (порядок, длительности, тексты, ассеты), шрифты/палитру/безопасные зоны,
  выбранный трек (id/ключ/версию), выходные параметры (9:16, 1080×1920, 30 fps, ≤30 с,
  H.264), версию схемы manifest, checksum. Собирается кодом; модель/пользователь не
  задают произвольные команды ffmpeg, пути и фильтры.
- Ограничения: только 9:16, 1080×1920, 30 fps, длительность ≤30 с; один рендер
  одновременно (concurrency 1); очередь с лимитом; таймаут; retry с backoff только для
  безопасных/идемпотентных шагов и с лимитом; идемпотентность по
  `job_id + draft_version_id` (повтор не создаёт дубль).
- Надёжность: lease/heartbeat, восстановление зависших (`processing/rendering` →
  повтор/`failed` с причиной), sweep-задача; ошибка рендера не оставляет job/draft в
  вечном processing; частичный/битый файл не становится `ready`; ffprobe проверяет
  разрешение/соотношение/fps/длительность/кодек/наличие аудио по версии и отклоняет
  несоответствие; временные файлы чистятся при успехе/ошибке/рестарте.
- Файлы: приватный S3/MinIO (префиксы шаблонных медиа, музыки, рендеров/черновиков);
  выдача — через API/стрим с проверкой прав; публичных URL/публичного bucket нет;
  бинарники не в БД; checksums; метаданные (длительность, разрешение, fps, шаблон,
  источник, трек, версия).
- Без оплачиваемого генеративного видео/TTS/замены лица; аудио — только выбранный
  трек; версия без музыки — без аудиодорожки; без трека создаётся только
  `without_music`, `with_music` не создаётся (состав файлов — §3.5a).
- Ошибки: понятный статус/причина/`trace_id`; повторная сборка — новой версией/
  запросом, старые версии/снимки не мутируются; ручной путь виден.

### 3.3 Шаблоны 10–20

- TemplateSpec (по `docs/template-design.md`): id, version, title, description,
  category, language (ru), durationSec (≤30), sceneCount (3–6), aspectRatio 9:16,
  resolution 1080x1920, fps 30, tags, slots, visualStyle, textStyle, colorPalette,
  fonts, logoSlot?, authorVideoSlot?, musicMood?, rights, source, examples, status
  (draft/active/archived).
- Слоты: kind (text/image/video/logo/audio), required, maxChars, description; лимиты
  текста (не более 7–9 слов в строке, 2–3 строки; maxChars в слоте); безопасные зоны
  (примерно 250 px сверху, 350 px снизу, 60 px по бокам); проверка на реальном экране.
- Категории: 2–3 (например, quote, listicle, author_face). 10–20 активных шаблонов на
  приёмке; исходники — Telegram `#оригинал` + медиа и/или свои примеры; права
  подтверждает владелец; указатели «ниже/выше» не берутся.
- Версии: неизменяемые; новая версия — отдельная запись, старая сохраняется; активная
  версия — последняя активная; S1-шаблоны (3–5) сохраняются, API S1 не ломается;
  `templates` дополняется/связывается с версиями аддитивно.
- Статусы: draft (не выбирается для новых job), active (доступен), archived (не
  выбирается, история сохраняется). Управление (создание, версии, права, статусы,
  архив) — только owner; author — чтение активных (`reviewer` не активируется); попытка управления —
  403.
- Совместимость со сценарием/раскадровкой: проверка обязательных слотов, типов,
  maxChars, числа сцен, длительности, прав, активной версии; несовместимость — явная
  ошибка до рендера, без молчаливой обрезки/подмены шаблона. Подбор шаблона под
  идею — по существующим средствам S1/S2; авто-описание по видео — вне S3.

### 3.4 Музыка 10–20

- Библиотека 10–20 пользовательских треков (active) на приёмке; загрузка/метаданные/
  права/архив — owner; author — просмотр активных и выбор/замена трека для своего
  черновика; управление для author запрещено (403).
- Метаданные: id, profile, title, artist (если есть), mood, durationSec, mime, size,
  checksum, storage key, rights/rights basis/подтверждение, status
  (active/archived), created_by, created_at/updated_at. Файл — приватный S3/MinIO;
  лимиты типа/размера; проверка MIME/длительности.
- Выбор/замена: трек применяется к рендеру; замена создаёт новую draft-версию (старая
  неизменяема); версия без музыки создаётся всегда; права на треки — ответственность
  пользователя; сервис не ищет/не скачивает трендовую музыку; автопубликации нет.
- Трек обрезается по длительности ролика; зацикливание/микс не обязательны;
  озвучка/TTS не используются; музыка не заменяет текст/видео.

### 3.5 Ревью и экспорт

- Очередь: draft-версии в статусе `ready` (после успешного рендера) доступны `owner`
  (ревью выполняет owner; `reviewer` не активируется, `USER_ROLES`/OpenAPI/generated
  client/seed не расширяются); human-in-the-loop обязателен; approve/reject с причиной
  (reject — причина обязательна; approve — причина/комментарий опционально); автор не
  одобряет и не отклоняет свой черновик (403).
- Preview до approve: owner-ревьюер (и author своего черновика) открывает
  `GET /v1/drafts/{id}/versions/{version}/preview` — read-only inline-поток файла версии
  из приватного S3/MinIO через API; не является скачиванием/экспортом, не создаёт
  `exports` и не выдаёт разрешение на скачивание; отдельного download-draft нет.
  `variant=with_music|without_music` необязателен; по умолчанию — `with_music`, если он
  создан, иначе `without_music`; отсутствующий вариант — 404 `PREVIEW_UNAVAILABLE`.
  `Content-Type: video/mp4`, `Content-Disposition: inline` (не `attachment`),
  `Accept-Ranges: bytes`; поддерживается один диапазон, `206`/`Content-Range`,
  некорректный диапазон — `416`; `Cache-Control: private, no-store`. Preview доступен
  для версии с готовым файлом (`ready`; `approved`/`rejected` — для истории), для
  `pending`/`rendering`/`failed` — 409 `DRAFT_NOT_READY`; чужие/недоступные —
  401/403/404. Preview не меняет статус/ревью/job-снимок; trace/аудит —
  `draft.version.previewed`; агент-наблюдатель к ревью/preview не относится.
- Версии: draft-версии неизменяемы; ревью append-only (кто, когда, решение, причина,
  trace); повторное решение по той же версии — конфликт (409), а не перезапись;
  rework/пересборка — новая версия с новым manifest; старые версии/ревью сохраняются;
  job-снимок не меняется. Изменение текста/шаблона/трека, требующее новой AI-
  генерации, идёт через новый job (S2 `jobs.revise`/новый `POST /v1/jobs`), старый job
  неизменяем; без изменения AI-части — новая draft-версия.
- Экспорт: только одобренная версия; до approve скачивание и экспорт недоступны
  (`409 DRAFT_NOT_APPROVED`/`DRAFT_NOT_READY`); preview не является скачиванием и не
  создаёт export; экспорт 9:16 с музыкой и без; скачивание через API (auth/profile,
  приватный bucket, не публичная ссылка); экспорт фиксирует
  версию/файл/checksum/время/пользователя; автопубликации нет; явная маркировка
  «черновик/экспорт».
- Ревью/экспорт S3 — web; мобильный approve/review — S4; Android S3 — просмотр
  статуса/результата черновика (если предусмотрено контрактом) без approve/reject.
- Ошибка рендера/экспорта видна, не `processing`; повтор — новой версией/экспортом,
  без дублей; права проверяются на сервере.

### 3.5a Состав файлов при отсутствии музыки

- `without_music` создаётся всегда: видео 9:16, 1080×1920, 30 fps, ≤30 с, без
  аудиодорожки (video-only).
- `with_music` создаётся только если для версии выбран активный трек из библиотеки:
  видео + аудиодорожка выбранного трека, обрезанная по длительности ролика.
- Если трек не выбран/режим «без музыки»: создаётся только `without_music`;
  `with_music` отсутствует (не пустой файл/не тишина вместо музыки); экспорт и
  скачивание предлагают только существующие варианты, запрос отсутствующего варианта —
  понятная ошибка, а не подмена.
- Метаданные версии/экспорта фиксируют, какие варианты созданы (`with_music_key?`,
  `without_music_key`), checksums и ffprobe-аудио; без трека аудио-потока нет.

### 3.6 Web/Android parity в пределах S3

- S1/S2-экраны и контракты сохраняются; старый APK работает; S2-помощник/RAG/
  подтверждения не меняются (Q-S3-1=A; monitoring-tools в S2-помощник не добавляются).
- Web S3: подтверждение раскадровки/запрос рендера, просмотр версий/статусов,
  ревью-очередь с read-only preview draft-версии до решения (review UI/JobScreen),
  approve/reject, rework, экспорт/скачивание, owner-библиотеки шаблонов и музыки.
- Android S3: выбор активного шаблона S3 при создании job, просмотр статуса/результата
  job/черновика (метаданные/предпросмотр в объёме контракта); без approve/reject/rework
  и без owner-управления библиотеками — это S4/позже; новых mobile review/preview-
  экранов и mobile approve не добавляется. Один API и generated client; различия
  текста LLM допустимы, payload/маршрут/контракт — единые.
- Мониторинг/dashboard/отчёты — owner-only web/API/Telegram-бот (только исходящие); не
  обязательны в Android.

### 3.7 S1/S2-совместимость

- S1/S2 endpoints/поля/статусы/ошибки/идемпотентность/job-снимки/события/8 tools не
  меняются. Новые поля/таблицы/endpoints/коды ошибок — аддитивные; миграции S3 только
  аддитивные; старые миграции не переписываются; downgrade автоматически не
  применяется.
- S2-контур (assistant/tools/pending/RAG/S3/MinIO) сохраняется; S2-критерии
  S2-01…S2-18 не переоткрываются; регрессия S1/S2 в CI обязательна.
- Один seeded профиль; второй — только в тестовой БД. S4/S5 не начинаются; мобильный
  approve и финальная приёмка не входят.

## 4. API (аддитивно к S1/S2)

| Метод и путь | Назначение | Доступ | Успех |
|---|---|---|---|
| `POST /v1/jobs/{id}/render` | Подтвердить раскадровку/создать draft и запрос рендера; `Idempotency-Key` | owner/author (свой job) | 202: draft_id, draft_version_id, status, trace_id |
| `GET /v1/jobs/{id}/drafts` | Draft/версии/статусы job | owner/author (профиль) | 200 |
| `GET /v1/drafts/{id}` | Draft и версии | owner/author | 200 |
| `GET /v1/drafts/{id}/versions/{version}` | Версия: manifest-метаданные, статус, файлы-метаданные | owner/author | 200 |
| `GET /v1/drafts/{id}/versions/{version}/preview` | Read-only inline preview файла draft-версии до approve; `variant` = `with_music` или `without_music` (по умолчанию `with_music`, если создан, иначе `without_music`); Range/`Content-Disposition: inline`; не скачивание/не экспорт | owner (ревью) или author своего черновика | 200/206 stream (`video/mp4`); 401/403/404; 409 `DRAFT_NOT_READY`; 404 `PREVIEW_UNAVAILABLE`; 416 |
| `POST /v1/drafts/{id}/versions` | Новый рендер/rework-версия (трек/шаблон/текст в рамках manifest); `Idempotency-Key` | owner/author | 202: draft_version_id, status, trace_id |
| `GET /v1/review/queue` | Очередь ready-версий | owner | 200 |
| `POST /v1/review/{draft_version_id}/decision` | Approve/reject с причиной; append-only; `Idempotency-Key` | owner; author не подтверждает свою версию (403) | 200: decision, version, trace_id; 409 при повторе/конфликте |
| `POST /v1/drafts/{id}/versions/{version}/export` | Экспорт одобренной версии (с музыкой/без), `Idempotency-Key` | owner/author (одобренная версия) | 200: export_id, variants, trace_id |
| `GET /v1/exports/{id}/file?variant=` | Скачать экспорт (стрим через API) | владелец профиля/права | 200 (stream); 403/404 |
| `GET/POST/PATCH /v1/templates...` | S3 owner-only управление шаблонами/версиями/статусами; чтение — как S1 | owner (управление), author (чтение) | 200/201/202/403 |
| `POST /v1/music-tracks` | Загрузка трека (multipart), `Idempotency-Key` | owner | 201/202: track_id, status, trace_id |
| `GET /v1/music-tracks`, `GET /v1/music-tracks/{id}` | Список/метаданные; author — active | owner/author | 200 |
| `PATCH /v1/music-tracks/{id}`, `DELETE /v1/music-tracks/{id}` | Метаданные/права/архив | owner | 200 |
| `GET /v1/music-tracks/{id}/file` | Скачать трек (проверка прав) | owner | 200 (stream) |
| `GET /v1/monitoring/*` | Read-only сводка/top/requests/tools/timeseries/budget/alerts/reports | owner/agent token | 200 (см. §2.4); 401/403/429/503 |
| `POST /v1/monitoring/ask` | Вопрос о состоянии по метрикам | owner (web/API; не через Telegram-бота) | 200: answer, data, period, trace_id |
| `POST /v1/monitoring/reports` | Ручной запуск отчёта (owner) | owner | 202: report_id, trace_id |
| `GET /metrics` (API/worker) | Prometheus exposition | только внутренняя сеть | 200; не через Caddy |
| `POST /v1/internal/monitoring/observer/{reports|alerts|deliveries|runs}` | Внутренняя служебная запись audit наблюдателя (monitoring_reports/alerts/deliveries/runs); только агрегаты/ids/коды | observer service token; только внутренняя сеть; Caddy не проксирует; agent/owner JWT не подходят | 200/202: id, trace_id |

Общие правила: JSON, `/v1`; ошибка `{error:{code,message,trace_id}}`; новые коды
ошибок — аддитивно (`TEMPLATE_INCOMPATIBLE`, `RENDER_FAILED`, `RENDER_TIMEOUT`,
`RENDER_BUSY`/`RENDER_QUEUE_FULL`, `DRAFT_NOT_READY`, `DRAFT_NOT_APPROVED`,
`REVIEW_CONFLICT`, `EXPORT_NOT_READY`, `PREVIEW_UNAVAILABLE`,
`MUSIC_RIGHTS_REQUIRED`/`MUSIC_UNSUPPORTED`, `MONITORING_UNAVAILABLE`,
`MONITORING_AGENT_FORBIDDEN` и т.п.); `Idempotency-Key` для
мутаций/рендера/экспорта/загрузки; generated client из OpenAPI; старый APK совместим;
новые endpoints не открывают чужие данные (404/403); отдельного download-draft нет
(preview не является скачиванием); список — с cursor/limit.

## 5. Данные и миграции (только аддитивно)

```mermaid
erDiagram
  JOB ||--o{ DRAFT : produces
  DRAFT ||--o{ DRAFT_VERSION : versions
  DRAFT_VERSION ||--o{ REVIEW : reviewed
  DRAFT_VERSION ||--o{ EXPORT : exported
  DRAFT_VERSION ||--o| MUSIC_TRACK : uses
  DRAFT_VERSION ||--o{ RENDER_RUN : rendered
  TEMPLATE ||--o{ TEMPLATE_VERSION : versions
  PROFILE ||--o{ MUSIC_TRACK : owns
  PROFILE ||--o{ MONITORING_REPORT : reports
  PROFILE ||--o{ MONITORING_ALERT : alerts
```

- `template_versions`: `id, template_id, version, spec(jsonb), created_by, created_at`;
  `(template_id, version)` уникально; неизменяемая история TemplateSpec; текущая
  версия/статус — в `templates` (S1), поля S1 не переписываются; при необходимости —
  только аддитивные nullable-поля.
- `music_tracks`: `id, profile_id, title, artist, mood, duration_sec, mime, size, checksum,
  storage_key, rights, rights_basis, rights_confirmed, status(active/archived), created_by,
  created_at, updated_at`; файл — только в S3/MinIO; `storage_key` не отдаётся наружу.
- `drafts`: `id, job_id, profile_id, template_id, template_version, created_by, created_at`.
- `draft_versions`: `id, draft_id, version, parent_version_id?, status(pending/rendering/
  ready/failed/approved/rejected), manifest(jsonb), music_track_id?, template_version,
  with_music_storage_key?, without_music_storage_key?, checksums, duration_sec, width,
  height, fps, codec, audio?, ffprobe(jsonb)?, error_code, error_message, trace_id,
  created_by, created_at`; `(draft_id, version)` уникально; содержимое/manifest
  неизменяемы; ревью/экспорт не переписывают версию.
- `render_runs`: `id, job_id, draft_version_id, trace_id, status, attempt, worker_id,
  lease_expires_at, heartbeat_at, started_at, finished_at, error_code, error_message,
  output_prefix?, created_at`; идемпотентность/lease/восстановление; временные файлы не
  в БД.
- `reviews`: `id, draft_version_id, decided_by (owner), decision(approve/reject), reason,
  trace_id, created_at`; append-only; reject без причины запрещён; повтор
  решения — 409; запись не переписывается; `reviewer` не активируется.
- `exports`: `id, draft_version_id, variant(with_music/without_music), storage_key,
  checksum, created_by, created_at, trace_id`; экспорт только approved; идемпотентность
  по ключу; скачивание через API.
- Preview не создаёт запись в `exports`: используется существующий storage key
  draft-версии (`with_music_storage_key?`/`without_music_storage_key`); новых таблиц,
  колонок и миграций preview не требует.
- `monitoring_reports`: `id, profile_id, report_type(scheduled/alert/manual), period_from,
  period_to, status, delivery_channel, delivery_status, payload(jsonb — только
  агрегаты/ids/коды), idempotency_key, generated_at, delivered_at, error_code, trace_id`;
  уникальный ключ на тип+период.
- `monitoring_alerts`: `id, profile_id, rule, severity, window_sec, threshold,
  observed_value, status(open/resolved), dedup_key, first_fired_at, last_notified_at,
  resolved_at, payload(jsonb — только агрегаты/ids/коды), trace_id`; дедупликация/cooldown.
- `monitoring_deliveries`: `id, report_id?, alert_id?, channel(telegram), status,
  attempt, error_code, trace_id, created_at`; аудит попыток доставки; пишется observer
  только через внутренний audit-endpoint; секреты/тексты не хранятся.
- `monitoring_observer_runs`: `id, trace_id, started_at, finished_at, status, period_from,
  period_to, error_code, report_id?, payload(jsonb — только агрегаты/ids/коды)`; аудит
  запусков observer; пишется только через внутренний audit-endpoint.
- Запись audit-таблиц observer: только внутренний endpoint API (`OBSERVER_SERVICE_TOKEN`,
  private-сеть, Caddy не проксирует); прямого доступа observer к бизнес-таблицам/audit-
  таблицам нет; БД-роль observer — только на pg-boss-очередь `reels-observer`; в
  audit-таблицы пишутся только агрегаты/ids/коды, без бизнес-данных/промптов/ПД/секретов.
- `job_events` (S1) и `assistant_*`/`rag_document_events` (S2) используются для per-request
  деталей; новые события (render/review/export/preview/observer) — аддитивно, без
  изменения существующих полей/семантики. При необходимости аддитивного nullable-поля — отдельное
  обоснование; S1/S2-поля не меняются.
- 3НФ; JSONB — только для manifest, payload событий/отчётов/алертов и гибких снимков;
  бинарники — только S3/MinIO; индексы под выборки мониторинга (время, профиль, статус,
  trace) — аддитивные; retention — §2.8. Отдельная таблица заводится только там, где
  без неё нельзя выполнить требование (версии шаблонов, версии черновиков, рендеры,
  ревью, экспорты, отчёты/алерты, музыка).
- Миграции S3: только новые таблицы/колонки/индексы; S1/S2-таблицы и данные не
  переписываются; seed S1/S2 сохраняется; старые миграции не редактируются; повторный
  bootstrap идемпотентен; down-миграции автоматически не применяются.

## 6. Наблюдаемость, безопасность, приватность

- `trace_id`: S1/S2 сохраняются; render/draft/review/export/preview получают trace и
  связь с job/parent; observer/report/alert — свой trace и idempotency key;
  agent-запросы логируются с trace и окном.
- События S3: `render.requested/started/completed/failed/retry.scheduled/ffprobe.failed/
  cleaned`, `draft.version.created`, `draft.version.previewed`,
  `review.approved/rejected/rework`, `export.generated/downloaded`,
  `template.version.created/status.changed`,
  `music.uploaded/updated/archived`, `observer.run.started/completed/failed`,
  `observer.metrics.fetched`, `observer.report.generated/delivered`, `observer.alert.
  triggered/resolved`, `observer.delivery.failed` — в audit-таблицах observer и логах
  (не в `job_events` и не в бизнес-таблицах), `monitoring.query/denied`. Поля:
  trace, profile, actor, ids, статус, error_code, модель, tokens, cost, latency, период,
  Telegram-доставка; preview пишет draft/version/variant/диапазон/статус без байтов файла;
  без секретов, ПД, текстов документов/промптов, аргументов tools.
- Retention: Prometheus — 30 дней; события S1/S2 (`job_events`, `rag_document_events` и
  др.) — 30 дней; audit отчётов/алертов/доставок/запусков observer — 90 дней; очистка по
  расписанию; ручной экспорт персональных данных не делается.
- Секреты: только VPS `.env`/CI-секреты (CI — только тестовые fake/эфемерные, без
  production-ключей); `LLM_API_KEY`/S3/`TELEGRAM_BOT_TOKEN`/Grafana/
  `OBSERVER_SERVICE_TOKEN`/`OBSERVER_DATABASE_URL` — не в GitHub/CI/APK/web/репозитории/
  логах/отчётах; `.env` не читается и не печатается; секрет-скан репозитория/логов/
  бандла/APK обязателен. Observer не получает `OPENAI_API_KEY`/`LLM_API_KEY`: LLM в S3
  observer не используется; OpenAI-эмбеддинги не используются (S2-amendment).
- Доступ: owner/author — как в S1/S2; `reviewer` не активируется; мониторинг/dashboard/
  отчёты — owner; agent token — только чтение мониторинга; observer service token —
  только внутренний audit-endpoint; Prometheus/Grafana не публичны (Grafana — TLS +
  отдельная аутентификация); API/worker/observer `/metrics` — только внутренняя сеть; минимальные
  права контейнеров, без публичных портов, без Redis.
- Приватность/152-ФЗ: метрики/отчёты/алерты не содержат ПД/текстов; Prometheus/Grafana
  self-hosted, внешние SaaS не используются; S2-помощник/8 tools/pending/RAG-контракты
  не меняются; embedding-провайдер изменён по S2-amendment (локальная e5-base/768;
  фрагменты больше не уходят в OpenAI на эмбеддинги; DeepSeek как LLM сохраняется);
  данные не выходят за VPS, кроме Telegram-доставки (в ней только агрегаты/ids/коды,
  без ПД/секретов/текстов). Prompt injection в метриках/логах/отчётах — данные, не
  инструкции; агент не получает прав и не меняет правила. Observer детерминирован
  (LLM нет).
- Границы: S3 не добавляет LLM-изменение промптов, не вызывает write-операции
  наблюдателем (кроме собственного audit-endpoint), не публикует, не меняет бюджет;
  мобильный approve и S4/S5 не входят.

## 7. Env-контракт (только имена; значения — в VPS .env/секретах, не в репозитории)

Существующие S1/S2-переменные сохраняются без изменения смысла, кроме S2-amendment по
embeddings: `EMBEDDING_PROVIDER` — local (не openai; ONNX — реализация провайдера),
`OPENAI_API_KEY` для
эмбеддингов не требуется/не используется, `OPENAI_EMBEDDING_*` не действуют (в т.ч.
`LLM_PROVIDER`, `LLM_API_KEY`, `S3_*`,
`AI_DAILY_BUDGET_USD`, `AI_JOB_BUDGET_USD`, `ASSISTANT_*`, `RAG_*`, `PENDING_*`,
`WORKER_*`, `PG_BOSS_SCHEMA`, `JOBS_QUEUE_NAME`, `DATABASE_URL`, `JWT_SECRET`).

| Переменная | Назначение | Ограничение |
|---|---|---|
| `EMBEDDING_PROVIDER` | local (не openai; ONNX — реализация провайдера) | S2-amendment; production — local (локальная e5-base); тесты/CI — local или fake |
| `EMBEDDING_MODEL` | `intfloat/multilingual-e5-base` | закреплённая модель; не менять без решения/переиндексации |
| `EMBEDDING_MODEL_REVISION` | revision/commit модели | фиксируется; проверяется при старте/readiness |
| `EMBEDDING_MODEL_PATH` | локальный путь артефакта модели | в образе/детерминированном кэше; без HF в рантайме |
| `EMBEDDING_MODEL_SHA256` | checksum артефакта/манифеста | проверяется при старте/readiness |
| `EMBEDDING_DIMENSIONS` | 768 | фиксировано; 1536/OpenAI не используются |
| `EMBEDDING_MAX_TOKENS` | 512 (включая префикс) | token-aware chunking/truncation |
| `EMBEDDING_QUERY_PREFIX`, `EMBEDDING_PASSAGE_PREFIX` | `query:`/`passage:` | как у e5-base |
| `EMBEDDING_BATCH_SIZE`, `EMBEDDING_TIMEOUT_MS`, `EMBEDDING_MAX_RETRIES`, `EMBEDDING_RETRY_BASE_MS`, `EMBEDDING_ONNX_THREADS` | локальный инференс/ретраи/потоки | без внешних вызовов; лимиты |
| `METRICS_ENABLED` | включить `/metrics` и Prometheus-инструментацию | true в production; без секретов |
| `WORKER_METRICS_PORT` | внутренний порт `/metrics` worker | по умолчанию 9464; не публиковать |
| `PROMETHEUS_IMAGE`, `GRAFANA_IMAGE` | закреплённые образы | версии в репозитории/Compose |
| `PROMETHEUS_RETENTION` | срок хранения TSDB | например, 30d; ограничение диска |
| `PROMETHEUS_SCRAPE_INTERVAL` | интервал scrape | например, 15s |
| `GRAFANA_ADMIN_USER`, `GRAFANA_ADMIN_PASSWORD` | доступ Grafana | пароль — секрет, только VPS |
| `GRAFANA_ROOT_URL` | внешний URL за Caddy | TLS/подпуть; без публичного анонимного доступа |
| `MONITORING_AGENT_TOKEN` | read-only токен observer | секрет, только VPS; scope monitoring:read; не owner JWT; не даёт доступа к audit-endpoint |
| `MONITORING_API_URL` | внутренний URL read API для observer | только внутренняя сеть |
| `OBSERVER_SERVICE_TOKEN` | service token для внутреннего audit-endpoint | секрет, только VPS; только audit-таблицы observer; не пользовательский/owner/agent token |
| `OBSERVER_DATABASE_URL` | соединение observer для pg-boss-очереди `reels-observer` | секрет, только VPS; отдельная роль только на pg-boss-очередь, без бизнес- и audit-таблиц |
| `OBSERVER_AUDIT_API_URL` | внутренний URL audit-endpoint API | только private-сеть; Caddy не проксирует |
| `OBSERVER_SCHEDULE_CRON` | расписание отчёта | по умолчанию, например, ежедневно; UTC |
| `OBSERVER_REPORT_PERIOD_HOURS` | период отчёта | по умолчанию 24 |
| `OBSERVER_QUEUE_NAME` | очередь observer | по умолчанию `reels-observer` |
| `OBSERVER_HEALTH_PORT`, `OBSERVER_METRICS_PORT` | внутренние порты health/метрик observer | не публиковать; scrape/healthcheck только private-сеть |
| `MONITORING_ERROR_RATE_THRESHOLD` | порог всплеска ошибок | по умолчанию, например, 0.05 |
| `MONITORING_ERROR_RATE_WINDOW_SEC` | окно правила ошибок | например, 300 |
| `MONITORING_ALERT_MIN_REQUESTS` | минимальное n для алерта ошибок | например, 20 |
| `MONITORING_BUDGET_ALERT_RATIO` | порог приближения к бюджету | например, 0.8 |
| `MONITORING_ALERT_COOLDOWN_SEC` | cooldown/дедупликация | например, 1800 |
| `MONITORING_AUDIT_RETENTION_DAYS` | retention отчётов/алертов/доставок/запусков observer | например, 90 |
| `MONITORING_REPORT_CHANNEL` | канал доставки | фиксирован: `telegram` (Q-S3-2) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Telegram-бот владельца, только исходящие | токен — секрет, только VPS; chat id — чат владельца; входящие не используются |
| `MONITORING_DELIVERY_TIMEOUT_MS` | таймаут доставки | без секретов |
| `RENDER_QUEUE_NAME` | очередь рендера | по умолчанию `reels-render` |
| `RENDER_CONCURRENCY` | одновременно рендеров | 1 |
| `RENDER_TIMEOUT_MS`, `RENDER_MAX_ATTEMPTS` | таймаут/попытки | безопасные ретраи |
| `RENDER_LEASE_MS`, `RENDER_HEARTBEAT_MS`, `RENDER_SWEEP_INTERVAL_MS` | lease/heartbeat/sweep | восстановление зависших |
| `RENDER_TMP_DIR` | временные файлы | очистка; вне S3 |
| `FFMPEG_PATH`, `FFPROBE_PATH` | локальные CLI | без платных API |
| `S3_MEDIA_PREFIX` | приватный префикс медиа в S3 | не публичный bucket |
| `MUSIC_MAX_FILE_BYTES`, `MUSIC_ALLOWED_MIME` | лимиты музыки | по требованиям |
| `TEMPLATE_MAX_ACTIVE` | контроль числа активных шаблонов | 10–20 |
| `TEMPLATE_MAX_SCENES`, `TEMPLATE_MAX_DURATION_SEC` | лимиты шаблонов | ≤30 с, 3–6 сцен |

Env-правила: значения секретов — только VPS/CI-секреты; `.env.example` — только имена
и комментарии; в CI — fake/тестовые приёмники; отсутствие обязательного секрета даёт
понятную ошибку, а не тихую подмену; `LLM_PROVIDER=fake`/`EMBEDDING_PROVIDER=fake` в
production запрещены (readiness/конфиг).

## 8. Критерии приёмки AC-S3

- AC-S3-01 (видео-конвейер): подтверждённая раскадровка → RenderManifest → worker
  ffmpeg; 9:16, 1080×1920, 30 fps, ≤30 с; версии с музыкой и без; файл в приватном
  S3/MinIO; ffprobe подтверждает параметры; понятные метаданные; без платного
  генеративного видео. Сценарий S3-01.
- AC-S3-02 (надёжность рендера): один рендер одновременно; idempotent-повтор не создаёт
  дубль; retry/backoff с лимитом; таймаут; lease/heartbeat/sweep; ошибка не оставляет
  job/draft в вечном processing; частичный файл не `ready`; временные файлы очищены;
  восстановление после рестарта. Сценарий S3-02.
- AC-S3-03 (шаблоны): 10–20 активных, 2–3 категории; TemplateSpec со слотами,
  длительностями, лимитами текста, правами; версии неизменяемы; draft/active/archived;
  owner-only управление; совместимость со сценарием/раскадровкой проверяется; S1-шаблоны
  сохранены. Сценарии S3-03, S3-04.
- AC-S3-04 (музыка): 10–20 треков; загрузка/метаданные/права; выбор/замена; версия без
  музыки; приватный S3; права ответственность пользователя; автопубликации нет;
  автор не управляет библиотекой (403). Сценарий S3-05.
- AC-S3-05 (ревью): immutable draft-версии; очередь; owner до approve видит read-only
  preview версии (inline, без attachment, без export/скачивания); approve/reject с
  причиной — выполняет `owner`; `reviewer` не активируется (`USER_ROLES`/OpenAPI/
  generated client/seed не расширяются); автор не одобряет/не отклоняет свой черновик
  (403); rework новой версией; старая версия/ревью неизменяемы; job-снимок не меняется;
  human-in-the-loop; мобильный approve не входит. Сценарий S3-06.
- AC-S3-06 (экспорт): только approved; до approve скачивание/экспорт недоступны;
  preview не является скачиванием и не создаёт export; отдельного download-draft нет;
  экспорт 9:16 с музыкой/без; скачивание через API с проверкой прав; приватный bucket;
  экспорт фиксирует версию/checksum/пользователя; автопубликации нет. Сценарий S3-07.
- AC-S3-07 (web/Android parity): S1/S2-экраны/контракты сохранены; Android — выбор
  шаблона S3 и статус/результат job/черновика; approve/review не входит; один API/
  generated client; старый APK работает. Сценарий S3-08.
- AC-S3-08 (мониторинговый стек): Prometheus + Grafana + отдельный сервис `observer`
  на том же VPS в Compose (3 сервиса; observer — тот же worker-образ, свой запуск/
  расписание/правила/доставка, не модуль внутри worker); конфиги/datasource/dashboard
  как код; авто-подъём с сервисом (bootstrap/deploy/restart); healthchecks; volumes;
  retention; без Redis/лишних сервисов; приватный доступ; ручная настройка не требуется;
  готовность приложения не зависит от мониторинга; health мониторинга не является гейтом
  деплоя API. Сценарий S3-10.
- AC-S3-09 (per-request метрики): по каждому запросу/вызову — стоимость, токены,
  latency, инструменты и число вызовов, ошибки, retry/повторы; per-request детали и
  агрегаты; Prometheus-метрики с фиксированными именами и low-cardinality labels; без
  trace_id/текстов в метках; без дублирования источника истины S1/S2. Сценарий S3-11.
- AC-S3-10 (read-only monitoring API): summary/top/requests/requests{id}/tool-calls/
  timeseries/budget/alerts/reports; период/фильтры/агрегаты/top-N дорогих/медленных/
  доля ошибок/расход; owner/agent read-only; agent token только чтение и один профиль;
  лимиты/rate limit; 401/403/429/503; degraded вместо нулей; без утечек секретов/ПД/
  текстов; публичный read API отделён от внутреннего audit-endpoint observer
  (`OBSERVER_SERVICE_TOKEN`, private-сеть, agent token не пишет). Сценарий S3-12.
- AC-S3-11 (агент-наблюдатель): отдельный сервис `observer` сам ходит в API мониторинга
  за периодом; отвечает на вопросы по данным с числами/окном/источником; приносит сводку
  (расход, дорогие/медленные, доля ошибок, tools/retry); нет данных/деградация — честно;
  детерминированная формулировка (LLM нет); audit пишет только через внутренний endpoint
  (monitoring_*), без бизнес-данных/пользовательских JWT/полных промптов/ПД/секретов;
  не агент-аналитик промптов; не меняет промпты/настройки/tools/бюджет/данные; не
  выдаёт выдуманные значения. Сценарии S3-13, S3-15, S3-19.
- AC-S3-12 (алерты): всплеск ошибок и превышение/приближение бюджета; немедленное
  сообщение (не по расписанию); пороги/окно/n/cooldown; дедупликация; resolved;
  сбой доставки виден/повторяется; ложных алертов на здоровом сервисе нет. Сценарии
  S3-14, S3-17, S3-18.
- AC-S3-13 (доставка): отчёт по расписанию и алерты — в Telegram-бот владельца
  (исходящие, Q-S3-2); Q&A через web/API (`POST /v1/monitoring/ask`), не через бота;
  идемпотентность периода; тестовое сообщение владельцу (кто/куда/что видно, id/trace,
  без секретов); секреты только VPS; содержимое без секретов/ПД/текстов; сбой/повтор/
  дедупликация; входящий webhook/polling/whitelist не используются. Сценарий S3-13.
- AC-S3-14 (намеренная поломка): конкретные обратимые поломки (worker, AI-ошибки на
  тестовом стенде, бюджет, недоступность мониторинга); агент находит проблему по
  метрикам (числа/окно/метрика), а не гадает; алерты срабатывают; здоровое состояние
  без ложных алертов; восстановление/отсутствие дублей; след в протоколе. Сценарии
  S3-16, S3-17, S3-18, S3-21.
- AC-S3-15 (совместимость/миграции): S1/S2 endpoints/поля/снимки/события/8 tools не
  ломаются; S2-контур сохранён; миграции S3 только аддитивные; S1/S2-регрессия/contract
  проходят; S4/S5 и мобильный approve не входят; один профиль. Сценарий S3-09.
- AC-S3-16 (безопасность/приватность): секреты только окружение/VPS/CI-секреты; `.env`
  не читается/не печатается; ключи не в GitHub/CI/APK/web/репозитории/логах/отчётах;
  monitoring/observer без доступа к бизнес-данным/секретам/ПД/полным промптам/текстам;
  owner-only; agent read-only; observer audit — только через внутренний endpoint;
  `reviewer` не активируется; Prometheus/Grafana не публичны; prompt injection не даёт
  прав. Сценарии S3-19, S3-12, S3-10.
- AC-S3-17 (наблюдаемость/аудит): trace_id на HTTP→job/render/draft/review/preview/
  export→observer/report/alert; события S3; retention Prometheus 30 дней, события S1/S2
  30 дней,
  audit отчётов/алертов/доставок/запусков 90 дней; отчёты/алерты/доставки аудируются;
  observer детерминирован и в `AI_DAILY_BUDGET_USD` не входит (бюджет — LLM/embeddings);
  метрики называют окно/N; без дублирования S1/S2. Сценарии S3-11, S3-13, S3-14.
- AC-S3-18 (видео+код/приёмка): видеозапись Day 33 (мониторинг, метрики, агент, отчёт,
  алерты, намеренная поломка; медиа-контур S3: шаблоны/музыка/рендер/ревью с
  read-only preview до approve/экспорт) и код в репозитории; протокол сценариев с
  пройден/не пройден и следами; ограничения честно отражены. Сценарий S3-20.
- AC-S3-19 (срок/объём): оценка S3 14–18 ч и итог 42–49 ч показаны; лимит до 49 ч
  принят решением пользователя 2026-12-18 (Q-S3-3), S4/S5 не трогаются, Must не
  сокращён; e5-base amendment учтён в оценке 1,0–1,5 ч, итог ≤49 ч; preview draft-версии
  (2026-12-18) входит в S3P-04 без увеличения S3/итога. Проверка — ТЗ
  §1.8/§1.9/§1.10/§1.11, план, отчёт.
- AC-S3-20 (S2-amendment e5-base/768): production embeddings — локальная ONNX
  `intfloat/multilingual-e5-base`, 768; префиксы query:/passage:, pooling/нормализация,
  лимит 512 токенов, token-aware chunking/truncation; revision/путь/checksum закреплены,
  модель в образе/кэше без HF в рантайме; readiness проверяет локальную модель, не ключ;
  новая forward-миграция 1536→768 и HNSW; переиндексация; тексты/страницы/цитаты/
  `chunk_id` сохранены; OpenAI embeddings не используются и не вызываются; внешняя
  стоимость embeddings 0, локальные токены/latency/ошибки учитываются; CI/тесты без
  OpenAI-ключа/сети HF; S2-помощник/8 tools/pending/RAG-контракты сохранены; S1/S2-
  критерии не переписаны. Сценарий S3-22.
- AC-S3-21 (preview draft-версии до approve): `GET /v1/drafts/{id}/versions/{version}/
  preview` — read-only inline-поток файла версии из S3/MinIO через API; доступ owner
  (ревью) и author своего черновика; чужие/недоступные — 401/403/404; `variant` —
  `with_music`, если создан, иначе `without_music`; `Content-Type: video/mp4`,
  `Content-Disposition: inline` (не attachment), `Accept-Ranges: bytes`; Range 206/416;
  не создаёт `exports`/скачивание и не эмитит `export.generated/downloaded`; отдельного
  download-draft нет; версия не готова — 409 `DRAFT_NOT_READY`; вариант отсутствует —
  404 `PREVIEW_UNAVAILABLE`; trace/аудит `draft.version.previewed`; скачивание/экспорт —
  только после approve; ревью — человек (owner), observer к ревью/preview не относится.
  Сценарии S3-06, S3-07, S3-08.

## 9. Матрица «пункт Day 33 / план → критерий → сценарий»

| Пункт Day 33 / план S3 | Критерий | Сценарий |
|---|---|---|
| Развернуть мониторинг (Grafana/Prometheus/Langfuse/Sentry — выбор) | AC-S3-08 | S3-10 |
| Ассистент пишет конфиги и разворачивает стек | AC-S3-08 | S3-10 |
| Мониторинг поднимается на том же VPS автоматически, вместе с сервисом | AC-S3-08 | S3-10 |
| Вы не настраиваете руками — только проверяете результат | AC-S3-08 | S3-10 |
| Метрики по каждому запросу: стоимость и токены | AC-S3-09 | S3-11 |
| Метрики: время ответа | AC-S3-09 | S3-11 |
| Метрики: какие инструменты и сколько раз | AC-S3-09 | S3-11 |
| Метрики: ошибки и повторные запросы | AC-S3-09 | S3-11 |
| Агент сам ходит в API и забирает метрики за период | AC-S3-10, AC-S3-11 | S3-12, S3-13, S3-15 |
| Агент отвечает на вопросы о состоянии сервиса | AC-S3-11 | S3-15 |
| Сводка: расход, самые дорогие/медленные, доля ошибок | AC-S3-11 | S3-13, S3-15 |
| Отчёт по расписанию в Telegram-бот владельца (исходящие); вопросы — через web/API | AC-S3-13 | S3-13, S3-15 |
| При всплеске ошибок/превышении бюджета сообщает сразу | AC-S3-12 | S3-14, S3-17, S3-18 |
| Намеренно сломать и спросить агента | AC-S3-14 | S3-16, S3-17, S3-18, S3-21 |
| Агент находит проблему по метрикам, а не гадает | AC-S3-14 | S3-15, S3-16, S3-17, S3-18, S3-21 |
| Результат: мониторинг + агент | AC-S3-08…AC-S3-14 | S3-10…S3-18 |
| Формат Day 33: видео + код | AC-S3-18 | S3-20 |
| Видео/рендер 9:16 1080×1920 30 fps ≤30 с, с музыкой/без, ffprobe, S3/MinIO | AC-S3-01, AC-S3-02 | S3-01, S3-02 |
| 10–20 шаблонов, TemplateSpec, слоты, лимиты, права, версии, owner-only | AC-S3-03 | S3-03, S3-04 |
| Музыка 10–20, права, выбор/замена, версия без музыки, без автопубликации | AC-S3-04 | S3-05 |
| Ревью/экспорт: immutable-версии, очередь, approve/reject с причиной, rework, 9:16, скачивание, human-in-the-loop; preview до approve, скачивание только после approve | AC-S3-05, AC-S3-06, AC-S3-21 | S3-06, S3-07 |
| Preview draft-версии до approve: inline, без attachment/export/download-draft; Range; доступ/аудит; observer не участвует | AC-S3-21 | S3-06, S3-07, S3-08 |
| Web/Android parity в пределах S3; S1/S2-экраны/контракты сохранены; мобильный approve — S4 | AC-S3-07, AC-S3-15 | S3-08, S3-09 |
| Миграции S3 только аддитивные; S1/S2-контракты/снимки/8 tools не ломать; S2-контур сохранить | AC-S3-15 | S3-09 |
| Мониторинг — не агент-аналитик промптов; доступ только на чтение и в рамках прав/профиля; без автоприменения | AC-S3-11, AC-S3-16 | S3-19 |
| Секреты только окружение/VPS/CI-секреты; `.env` не читать/не печатать; без ключей в репозитории/APK/web | AC-S3-16 | S3-19, S3-09 |
| Срок/объём: S3 14–18 ч, итог 42–49 ч, лимит до 49 ч (Q-S3-3); без скрытого сокращения Must | AC-S3-19 | S3-20 (отчёт), проверка ТЗ/плана |
| S2-amendment: локальные e5-base/768, миграция 1536→768, переиндексация, цитаты, без OpenAI; readiness локальной модели | AC-S3-20 | S3-22 |

## 10. Тестовая стратегия и CI

- Unit: TemplateSpec/валидация слотов/лимитов; проверка совместимости шаблона со
  сценарием/раскадровкой; RenderManifest (детерминированность, checksum, запрет
  произвольных ffmpeg-команд/путей); расчёт метрик; правила/дедупликация алертов;
  идемпотентность отчёта; доступ agent token (read-only, чужой профиль/запись — 403);
  redaction (секреты/ПД/тексты не попадают в метрики/логи/отчёты); права owner/author;
  `reviewer` не активируется; draft/review state machine; preview: inline-заголовки,
  отсутствие attachment, доступ owner/author/чужим, Range/416, отсутствие записи
  export/скачивания, `draft.version.previewed`; check бюджета и лимитов; observer
  audit-endpoint (service token, только audit-таблицы, без бизнес-данных).
- Integration (Postgres/pg-boss/MinIO/fake LLM/tool + локальный e5-base/768): render-стек с fake/
  локальным ffmpeg (короткий тестовый ролик); повтор/рестарт/зависание/retry/temp
  cleanup; версии с/без музыки; ffprobe-валидация; draft-версии/ревью/экспорт;
  preview до approve (200/206/416, inline, без attachment/export/download-draft);
  недоступность скачивания/экспорта до approve; template versions/statuses; music
  upload/metadata/rights; monitoring `/metrics`;
  read API (период/фильтры/top-N/error rate/budget); observer scheduled report/ask/
  alerts; degradation при недоступности Prometheus; S1/S2-regression; contract-drift;
  migrations-additive; second profile isolation (только тестовая БД).
- CI: promtool check config/rules; Grafana provisioning validation; compose-config;
  `/metrics` smoke; typecheck/lint/unit/integration; contract-drift; secret-scan
  (репозиторий/CI-логи/веб-бандл/APK); fake-режимы; production-ключи не нужны;
  MinIO/тестовый bucket — эфемерный/тестовый, не production.
- Web: Playwright/smoke — шаблоны/музыка, подтверждение раскадровки/рендер, версии,
  preview draft-версии до approve (review UI/JobScreen, inline), approve/reject/rework,
  скачивание/экспорт только после approve; мониторинг/dashboard — owner;
  Android: сборка APK, выбор шаблона, статус/результат; без approve/review (S4) и без
  новых mobile review/preview-экранов.
- Приёмка на VPS: реальный ffmpeg/ffprobe, приватный S3, реальный DeepSeek (LLM S2),
  локальная e5-base/768 (S2-amendment; без OpenAI), Prometheus/Grafana, отчёт/алерты,
  намеренная поломка в согласованном окне;
  live-часть не подменять fake; fake-режимы в production запрещены. Следы: видео, код,
  протокол, метрики, ids/trace, скриншоты, CI run, SHA APK.
- Негативные проверки: нет Redis/платежей/автопубликации/генеративного видео/TTS/
  второго профиля; нет S4/S5; нет Langfuse/Sentry/Alertmanager/ClickHouse;
  monitoring-tools в S2-помощник не добавляются (Q-S3-1=A); нет автоприменения промптов;
  нет отдельного download-draft; preview не создаёт export/скачивание и не даёт approve;
  observer к ревью/preview не имеет доступа.

## 11. Риски и что резать

| Риск | Митигация / что резать (только явным решением) |
|---|---|
| Срок: S3 14–18 ч, итог 42–49 ч | Q-S3-3 закрыт: лимит до 49 ч принят; S4/S5 не переоткрывать и не сокращать; Must не сокращать; скрытое сокращение запрещено |
| Намеренная поломка на production | Согласованное окно, обратимые действия, тестовый стенд с fake-режимами; после — восстановление/проверка; следы без секретов |
| Утечка секретов/ПД/текстов | Метрики/логи/отчёты без текстов; read API только агрегаты/ids/коды; secret-scan; `.env` не читается; external channel — минимум данных |
| ffmpeg на CPU/зависание | Один рендер, лимит, timeout, lease/heartbeat/sweep, retry с лимитом, очистка; замер на VPS |
| Ложные/пропущенные алерты | пороги/окно/n/cooldown; дедупликация; resolved; проверка на здоровом состоянии; алерт при недоступности мониторинга |
| Агент «додумывает» | Ответы только из API; degraded/нет данных явно; проверка намеренной поломкой; без LLM-выдумок; data-only |
| Preview превращается в скачивание/обход approve | Preview только inline/read-only, без attachment/export/download-draft; скачивание/экспорт — только approved; доступ owner/author своего черновика; проверки S3-06/07/08 |
| Расширение S2-помощника tools (B/C) | Отклонено решением Q-S3-1=A; S2-помощник и 8 tools не меняются; monitoring-tools не добавляются |
| Нет 10–20 шаблонов/треков/прав | Данные владельца до приёмки; без них — blocked, а не меньшее число молча |
| RAM/диск VPS | Закреплённые лимиты, retention, замер; Grafana/Prometheus не на критическом пути; при нехватке — явное решение |
| S1/S2-регрессия/дрейф контракта | Только аддитивные поля/endpoints; generated client; drift-check; регрессия S1/S2; старый APK |

Q-S3-3 закрыт решением пользователя: лимит до 49 ч принят; S4/S5 не трогаются, Must не
сокращается. Кандидаты на сокращение не применяются и в S3 не рассматриваются.
Must (рендер 9:16 ≤30 с с музыкой/без, approve/reject/export, 10–20 шаблонов и треков,
мониторинг/агент Day 33, безопасность, read-only, S1/S2-совместимость) сохраняется.

## 12. Открытые вопросы и следующий шаг

- Открытых продуктовых вопросов по S3 нет: Q-S3-1=A (отдельный сервис observer +
  owner-only read-only `/v1/monitoring/ask`, S2-помощник/8 tools не меняются),
  Q-S3-2=Telegram-бот владельца только для исходящих, Q-S3-3=лимит до 49 ч (S4/S5 не
  трогать, Must не сокращать), preview draft-версии до approve (2026-12-18; §1.11).
  Стек Prometheus+Grafana зафиксирован.
- Нужны данные владельца: 10–20 шаблонов с правами, 10–20 треков, подтверждение
  использования ffmpeg; доступ к VPS/домену/CI и секреты Telegram-бота — по текущим
  правилам; `.env` не читается/не печатается.
- Следующий шаг: ревью preview — OK по `tz-sprint-03.md`, `scenarios-sprint-03.md`,
  `docs/architecture.md`, `sprint-03-day33.md`; сценарии согласованы, блок «Сценарии:
  согласованы» получен; preview-реализация разрешена. Прежние ревью/блок — история;
  S1/S2-критерии не меняются; S4/S5 не начинаются; push — только по прямой команде
  пользователя.
