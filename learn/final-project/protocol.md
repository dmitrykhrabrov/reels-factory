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
