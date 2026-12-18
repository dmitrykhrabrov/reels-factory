# STATE final-project

Статус: devops
Открытый вопрос: нет; пользователь дал прямую команду commit/push main и deploy S3 (данные 10–20 подготовит позже); DevOps выполняет commit/push/CI/deploy; при необходимости root bootstrap VPS; live-тестировщик — после deploy
Роль: DevOps Sprint 3
Обновлено: 2026-12-18 12:50

## Контекст

Discovery завершён. Границы согласованы, требования v1.3 приняты.
В MVP один профиль; мобильный approve остаётся. По Day 32 мобильный AI-помощник
с RAG возвращается в MVP; второй профиль остаётся сокращённым.
Режим: один спринт = один день задания. Sprint 1 — Day 31, Sprint 2 — Day 32.
Архитектура согласована экспертной группой: TypeScript end-to-end, NestJS + Fastify,
React/Vite, Expo, PostgreSQL + pgvector + pg-boss, без Redis, S3/MinIO с S2,
Caddy, Docker Compose, VPS, GitHub Actions. `docs/architecture.md`.
Day 31 и Day 32 получены; Sprint 1 и Sprint 2 нарезаны.
Каркас, созданный вне ролевого контура, откачен. Пользователь подтвердил:
Sprint 1 стартует, ТЗ считается утверждённым, роли запускаются субагентами.
Ошибка процесса: роли реализации были запущены одновременно с аналитиком. Реализация
остановлена; частичный `apps/web` и кэши удалены. Пользователь подтвердил строгую
последовательность: аналитик → старший (OK/блокеры) → разработчик/фронтенд/DevOps →
тестировщик → DevOps → тестировщик на VPS → продукт. Срок 36–42 часа принят.
Старший дал OK; пользователь подтвердил `Сценарии: согласованы`.
ТЗ v1.2, сценарии v1.2, архитектура и планы согласованы. `review.md` обновлён.
DevOps завершил infra/CI (реальный деплой не выполнялся: нет доступов).
Backend доведён: API typecheck/build/lint, contract:check, root typecheck/lint —
зелёные. Ошибка CJS/ESM path-to-regexp закрыта `skipMiddie`; nullable-типы
api-client корректны; unit 25/25, integration 11/11, worker-redelivery 1/1
прямым запуском. Root `pnpm build` падает только на Vite web из-за Node 20.16;
CI на Node 20 latest. APK и VPS не проверялись. Фронтенд и DevOps завершены.
Повторный прогон тестировщика: D1/D2 pass, регрессии pass, вердикт passed
в объёме D1/D2. Всего 3 pass, 0 failed, 12 blocked (браузерный UI, CI, VPS, APK,
реальный AI). Код/CI/APK clean; protocol.md обновлён. `STATE.md`/`handoff.md` —
служебные изменения.
Деплой и автодеплой через GitHub Actions прошли: main bef7569, ci-cd run #8
success (verify/images/deploy/smoke), android-apk run #4 success. `/health/ready`
200, commit bef7569, worker online. Root SSH после bootstrap отключён; deploy-ключ
работает, root-команды — через `su -`/Selectel Console. В `/opt/reels-factory/.env`
устранены BOM, CRLF и `JWT_EXPIRES_IN=7d` → `604800`; шаблоны v2 (hook 80, cta 60)
и storyboard prompt задеплоены. Пользователь подтвердил новый AI-job на web.
Тестировщик: smoke 3 pass / 0 failed / 12 blocked; реальный AI-job только
user-confirmed, установка APK bef7569 не проверена (устройства нет). Продукт
условно принял Day 31; замечания перенесены в Sprint 2. Root Vite build в
песочнице блокирован EPERM.

Новое решение по Sprint 2 (RAG): пользователь выбрал OpenAI embeddings вместо
локальной ONNX e5-small. План: `EMBEDDING_PROVIDER=openai`,
`OPENAI_API_KEY` только на VPS, `OPENAI_EMBEDDING_MODEL=text-embedding-3-large`,
`OPENAI_EMBEDDING_DIMENSIONS=1536` (HNSW ≤2000; 3072 требует halfvec).
До старта Sprint 2 обновить TZ/architecture и провести ревью старшего.

Домен: `reelsfactory.space`, A и www A → 155.212.183.163; AAAA удалён (проверено).
Root SSH к VPS отключён bootstrap; deploy-пользователь и ключ работают.
GitHub remote `origin` настроен, main bef7569. Actions: ci-cd run #8 success
(verify/images/deploy/smoke), android-apk run #4 success (debug-signed release).
`OPENAI_API_KEY` для Sprint 1 не используется; он запланирован для Sprint 2 RAG.
Live-доступы: VPS/домен/GitHub получены; AI-ключ подтверждён (новый job на web).
Независимо не подтверждены: установка APK на устройстве, S1-01/03/04/06/09/10-15.
День 31 принят условно; эти пункты — вход в Sprint 2, не переоткрывать S1.
В MVP: вариант B, свой VPS, один seeded профиль; схема допускает несколько позже.
У профиля свой RAG, пользовательские промпты и дизайн-код; общий только системный каркас.
Один триггер — пользовательский промпт.
Видео до 30 секунд. Музыка — пользовательская библиотека 10–20 треков.
RAG-документы — на этапе реализации. Оригиналы шаблонов пользователь скачивает.

## Sprint 2 (Day 32) — старт

- Вердикт тестировщика Day 31 проверен: 3 pass / 0 failed / 12 blocked. Sprint 1
  принят условно и не переоткрывается; открытые проверки перенесены в backlog Sprint 2.
- Старт Sprint 2: аналитик готовит `learn/final-project/tz-sprint-02.md` и
  `learn/final-project/scenarios-sprint-02.md`, синхронизирует архитектуру, план и
  env-контракт. Критерии и сценарии Sprint 1 не меняются.
- Эмбеддинги: OpenAI `text-embedding-3-large`, `OPENAI_EMBEDDING_DIMENSIONS=1536`;
  `OPENAI_API_KEY` только в VPS `.env`, не в GitHub/CI/APK. Данные RAG уходят в
  OpenAI; зафиксировать ограничение по 152-ФЗ и запрет персональных данных.
- Порядок ролей: аналитик → старший (OK/блокеры) → разработчик/фронтенд/DevOps →
  тестировщик → DevOps deploy → тестировщик на VPS → продукт.
- Q-S2-1 закрыт пользователем: RAG-библиотекой (загрузка, версии, права, теги,
  переиндексация, архив) управляет только owner; author — поиск, RAG-чат, цитаты и
  чтение метаданных. Аналитик вносит решение в ТЗ/сценарии/архитектуру/план.
- Ревью старшего Sprint 2: первое — **НЕ OK** (B-S2-1…B-S2-3), повторное — **OK**:
  все три блокера закрыты. Пользователь дал блок «Сценарии: согласованы»
  2026-12-17; `tz-sprint-02.md` и `scenarios-sprint-02.md` отмечены `согласовано: да`.
  Разработка S2 разрешена; фронтенд — после фиксации контракта.
- DevOps-субагент S2: первый упал, свежий проверил и завершил инфраструктуру —
  MinIO/S3, minio-init, тестовый MinIO в CI, secret-scan web/APK, env-примеры,
  bootstrap/deploy/watchdog, runbook. Live-проверки (Docker/Compose, VPS, CI, APK)
  не выполнялись; production-деплой отложен до тестировщика и команды пользователя.
- Разработчик S2 завершил backend/contracts/RAG/assistant: миграция 0002, 8 tools,
  assistant loop/pending actions, RAG/S3/embeddings, OpenAPI/api-client, unit 67/67,
  api-client 8/8, contract-drift 1/1. 41 integration-тест не запущен: нужна тестовая
  PostgreSQL с pgvector. OpenAI/DeepSeek live и tool calling не проверялись; провайдер
  не менялся. Запускается фронтенд web/mobile; затем тестировщик.
- Временная тестовая PostgreSQL 17.12 + pgvector 1.0.0 поднята в `.tmp/pgvector-test`
  (копия установки, system PostgreSQL не изменён): `postgresql://postgres@127.0.0.1:55440/reels_tester`,
  `vector` 1.0.0, HNSW smoke pass. Сервер удерживается background job
  `pwsh-4ba82a5f95b3450c`; перед прогоном integration тестировщик использует этот URL.
- Фронтенд S2 завершён: web-помощник, RAG-чат, RAG-библиотека (owner-only управление)
  и Android-помощник; S1-экраны сохранены. Web/mobile typecheck и lint — pass, mobile
  JS bundle собран; Vite build/Gradle/APK и живой прогон не проверялись. Открытый вопрос:
  в контракте нет list-endpoints `GET /v1/assistant/threads` и
  `GET /v1/knowledge/chat/threads`; фронтенд временно держит список thread'ов в
  sessionStorage/памяти, сообщения грузятся с сервера по id.
- Пользователь выбрал добавить серверные list-endpoints: `GET /v1/assistant/threads` и
  `GET /v1/knowledge/chat/threads`. Разработчик добавил их в OpenAPI/api-client
  (`listAssistantThreads`/`listRagChatThreads`), курсор/limit/preview, изоляцию и
  тесты; полный integration-прогон на тестовой БД — 44/44 pass, unit 70/70,
  api-client 9/9. Фронтенд переключает web/mobile на серверный список; далее тестировщик.
- Первый фронтенд-субагент S2 успешно завершил UI; его продолжение по серверному списку
  упало без отчёта, но частичные правки уже используют `listAssistantThreads`/
  `listRagChatThreads`. Запущен свежий фронтенд на проверку и завершение. Тестировщик
  не запускается до готовности и проверки фронтенда.
- Второй фронтенд-запуск также упал (stream idle timeout). Частичные правки серверного
  списка в рабочем дереве; web/mobile typecheck и lint — pass (проверено диспетчером),
  живой браузер/эмулятор не проверялся. По контуру после двух падений подряд —
  остановка и вопрос пользователю: запускать тестировщика на текущем коде или ещё раз
  перезапускать фронтенд. Тестовая PostgreSQL с pgvector остаётся доступной.
- Пользователь выбрал не перезапускать фронтенд третий раз, а запустить тестировщика
  на текущем коде. Web/mobile typecheck и lint pass; живой UI/браузер/эмулятор не
  проверялись. Тестировщик пишет протокол Sprint 2, включая 44 integration-теста,
  новые list-endpoints, S1-регрессию и честные blocked по live-контурам.
- Тестировщик Sprint 2: **5 pass / 0 failed / 13 blocked**; дефектов кода/контракта
  не выявлено. Локально подтверждены S2-05…S2-08, S2-12; S1-регрессия pass; unit
  70/70, api-client 9/9, integration 44/44 на тестовой PostgreSQL. Blocked — live
  web/DeepSeek, MinIO/S3, OpenAI, APK/Android, CI/VPS, live-метрики, демо-видео.
  Локальный commit `68b6557` создан (151 файл); ранее push не выполнялся. 2026-12-17
  пользователь сообщил, что S2 env на VPS подготовлены, и дал команду «запусти сам» —
  это принято как прямая команда на push main и deploy. Стартует DevOps; HEAD
  `6b2a9c1`.
- Первый push `6b2a9c1` (ci-cd run 50110313845, android-apk run 50110313850) упал на
  secret-scan из-за 65-символьного SHA-256 gitleaks; production остаётся `bef7569`
  (readiness 200, worker online). Checksum исправлен и добавлен guard 64 hex:
  commit `4ce8852`, новый push. `ci-cd` run 50113805998 снова failed на secret-scan:
  gitleaks установился и нашёл 1 совпадение — синтетический `JWT_SECRET` в
  `apps/api/tests/support/harness.ts:62`; значения не выводились. Причина — path-
  паттерны allowlist (`^apps/api/tests/`) не матчат абсолютные пути. Deploy skipped.
  DevOps исправляет `infra/gitleaks.toml` на `(^|/)...`, проверяет 0 findings,
  коммитит/пушит и повторяет CI/deploy. `android-apk` для 4ce8852 ещё выполнялся.
- Gitleaks allowlist исправлен и запушен: `ddc12d2`. `secret-scan`/typecheck/lint —
  green; `android-apk` для ddc12d2 успешен (APK + debug APK опубликованы). Но
  `ci-cd` run 50116623061: verify job 154527440745 cancelled на шаге 18 `Test` по
  30-мин таймауту; явной ошибки тестов нет, процесс не завершается после `ok`.
  worker-redelivery/contract/images/deploy skipped; production на `bef7569`.
  Разработчик исправляет завершение тестового процесса (не просто увеличивать
  timeout); затем DevOps push/CI/deploy.
- Разработчик исправил завершение тестового процесса: в `apps/api/package.json`
  (`test:unit`, `test:integration`, `test:worker-redelivery`) и
  `packages/api-client/package.json` добавлен `--test-force-exit`; assertions/тесты не
  менялись, пропусков нет. Root `pnpm test` завершился 7/7 задач за ~3m11s; unit 70/70,
  integration 44/44, worker-redelivery 1/1, api-client 9/9. Нужен commit/push DevOps
  и повторный CI → deploy; production пока `bef7569`.
- Test-fix запушен: `a107ac3`. `ci-cd` run 50127097027: verify (secret-scan,
  typecheck, lint, Test, worker-redelivery, contract) — success, images api/web —
  success; deploy job 154568464504 упал на шаге Deploy (exit 127), smoke/rollback
  skipped. `android-apk` для a107 успешен. Причина: на VPS остались S1
  `/opt/reels-factory/docker-compose.yml` и `/usr/local/sbin/reels-deploy` без MinIO
  (проверено через deploy-пользователя, без чтения `.env`); CI обновляет только
  образы, infra требует root bootstrap. Production остаётся `bef7569` (readiness 200,
  worker online). S2 infra-архив подготовлен на VPS: `/home/deploy/infra-s2-a107.tar.gz`.
  Нужен root bootstrap с `--image-tag a107ac36abe07596b663f21a275224582453f46e`;
  затем повторный CI/verify и тестировщик VPS.
- Пользователь сообщил «выполнил», но проверка production 23:33–23:40: readiness commit
  `bef7569`, helper/compose по-прежнему от 16 Dec без MinIO. Bootstrap не применился;
  похоже, root-сессия оборвалась на этапе SSH/UFW или запуск был не из root-консоли.
  Нужен повтор из web-консоли Selectel/провайдера (root), не по SSH; после установки
  helper/compose проверить `current` и readiness.
- Причина ошибки bootstrap установлена: первый архив `infra-s2-a107.tar.gz` был с CRLF
  (в скрипте 409 CR), поэтому bash падал на `set -Eeuo pipefail`. Пересобран LF-архив
  (`git -c core.autocrlf=false archive`, 0 CR) и загружен:
  `/home/deploy/infra-s2-a107-lf.tar.gz` (SHA-256
  `102D199D60CA878138B6108B1DD1371428D8684E456CDAC4D4EC53452C04FB4A`).
  Нужно распаковать его и повторить bootstrap; старый CRLF-архив не использовать.
- LF-bootstrap выполнен: helper/compose обновлены (compose содержит MinIO, helper —
  minio-init), но deploy упал при source `/opt/reels-factory/.env`: строка 4 начинается
  с ключа без `OPENAI_API_KEY=` (shell попытался выполнить её как команду). Production
  остаётся `bef7569`; systemd-юниты после успешного deploy не включались. В консольном
  выводе пользователя также оказались OPENAI_API_KEY и сгенерированные S3-ключи:
  считать их скомпрометированными, отозвать/пересоздать и заменить в `.env` до
  следующего deploy. Сам ключ и значения в файлы/отчёты не записывались.
- 2026-12-18 00:37: bootstrap complete; MinIO и minio-init подняты, migrations/seed
  выполнены, deploy OK для `a107ac36abe07596b663f21a275224582453f46e`, systemd-юниты
  включены. Readiness 200: commit `a107ac3`, checks config/database/migrations/queue/
  embeddings/s3 = ok, worker online. CI run #12 всё ещё показывает failure (deploy
  выполнялся до обновления VPS); нужен rerun failed jobs для зелёного пайплайна.
  Старые OpenAI/S3-ключи: ротация пользователем не подтверждена. Для VPS-тестировщика
  S2 нужны тестовые учётки/способ live-проверки без отправки секретов в чат.
- CI deploy rerun снова упал: `/opt/reels-factory/.env`, строка 4 содержит текст-
  заглушку «sk-proj ...», а не валидное присваивание; shell интерпретирует строку как
  команду (exit 127). Production при этом остаётся на `a107ac3` и работает с уже
  загруженным окружением. Нужно удалить строку-заглушку, оставить ровно один валидный
  `OPENAI_API_KEY=<new>` и повторить CI rerun; SSH-предупреждение о post-quantum —
  не причина падения.
- Пользователь удалил строку-заглушку; проверка awk: один `OPENAI_API_KEY`,
  `EMBEDDING_PROVIDER`, S3-переменные на месте, строк `<INVALID>` нет. Production
  продолжает работать на `a107ac3`. Осталось перезапустить failed jobs CI run
  50127097027 (deploy job теперь использует обновлённые helper/compose). Старый
  OpenAI-ключ нужно отозвать, если ещё не отозван.
- CI run 50127097027 rerun attempt 2 — **success**; production на `a107ac3` (readiness 200,
  embeddings/s3 ok, worker online). Запускается отдельный тестировщик VPS; тестовые
  учётки/вход ему не передавались (секреты в чат не запрашивать) — live-сценарии с
  авторизацией будут blocked, если доступ не появится.
- Пользователь/продукт выбрал **принять Sprint 2 условно с 18 blocked**. Зафиксированы
  ограничения: live UI/Android, реальные DeepSeek/OpenAI/RAG-вызовы, установка APK,
  полные CI-логи, прямой MinIO/БД-доступ и демо-видео не подтверждены. Код `a107ac3`
  развёрнут, CI run #12 success, инфраструктурные проверки 10 pass / 0 failed /
  4 blocked. Sprint 3 не начинать. Старый OpenAI-ключ — подтверждение отзыва за
  пользователем.

## Sprint 3 (Day 33) — старт

- Пользователь 2026-12-18 выбрал: **S3 = оба контура** — видео/рендер, 10–20 шаблонов,
  музыка 10–20 треков, ревью/экспорт и мониторинг/агент-наблюдатель по исходному Day 33.
- Исходный текст Day 33 — мониторинг и агент-наблюдатель; плановый S3 — медиа. Решение
  расширяет S3; оценка 8,5–10,5 ч пересчитывается, итог 36–42 ч под риском; S4/5 не
  начинать.
- Аналитик запущен: ТЗ/сценарии S3, контракты, миграции (спецификация), критерии,
  env-контракт; S1/S2-критерии и контракты не переоткрывать; S2-контур сохранять;
  миграции аддитивны.
- Мониторинг: стек на том же VPS автоматически; метрики по запросу (стоимость/токены,
  latency, tools, ошибки/ретраи); агент читает API мониторинга, отвечает по периоду,
  приносит сводку; отчёт по расписанию и алерты при всплеске ошибок/бюджете; проверка
  намеренной поломкой.
- Открытые продуктовые вопросы: канал доставки сводки/алертов (Telegram/email/webhook/
  иное), форма агента-наблюдателя (расширение S2-помощника read-only tools и/или
  отдельный worker) — аналитик предлагает минимальный вариант и возвращает вопрос,
  если меняет границы.
- Проверка на 01:02: local/main b87e315; production a107ac3; readiness 200, worker
  online; CI #13 и APK #9 для b87e315 in_progress. Push — только по прямой команде.
- Аналитик S3 завершил пакет: `tz-sprint-03.md`, `scenarios-sprint-03.md` (S3-01…S3-21),
  `sprint-03-day33.md`, `postanovka.md`, обновлены `requirements.md`, `docs/architecture.md`,
  `use-cases.md`, `user-stories.md`, `sprints/README.md`. Стек — Prometheus + Grafana;
  агент-наблюдатель отделён от S2-помощника и агента-анализа промптов; оценка S3
  пересчитана: 14–18 ч, неделя 42–49 ч при лимите 36–42 ч. ТЗ/сценарии — `согласовано:
  нет`; ревью старшего ещё не было.
- Открытые вопросы пользователю: Q-S3-1 форма агента (A/B/C), Q-S3-2 канал доставки,
  Q-S3-3 срок/объём (принять до 49 ч или явно сократить Must). Также нужно разрешение
  синхронизировать устаревшие `scope.md` и `AGENTS.md`; по контракту аналитик их не
  правит.
- Пользователь 2026-12-18 01:25 закрыл вопросы: Q-S3-1 = A (отдельный observer-worker
  + owner-only read-only monitoring API, S2-помощник и 8 tools не меняются);
  Q-S3-2 = Telegram-бот владельца для отчётов/алертов, вопросы через web/API, секреты
  только VPS, входящий бот не нужен; Q-S3-3 = принять новый лимит до 49 ч, S4/S5 не
  трогать, Must не сокращать; аналитик точечно синхронизирует `scope.md` и `AGENTS.md`.
  Аналитик вносит правки и возвращает `senior`; сценарии пока `согласовано: нет`.

## 2026-12-18 — изменение RAG-эмбеддингов (в текущей S3)

- Пользователь 2026-12-18: production embeddings — локальная ONNX `intfloat/multilingual-e5-base`, 768; OpenAI embeddings отменены (причина: с VPS `api.openai.com` → 403 unsupported_country_region_territory; VPN на ПК не решает серверный вызов; readiness `embeddings=ok` проверял только конфигурацию). Прежнее решение `text-embedding-3-large` 1536 заменено только в части embedding-провайдера/размерности; S2-помощник, 8 tools, pending/confirm, контракты RAG-чата/поиска/citations и DeepSeek сохраняются.
- S1/S2-критерии не переписываются задним числом: отдельное датированное S2-amendment со списком затронутых пунктов/AC и сохранением истории. S3 media/monitoring-контур остаётся в объёме; S4/S5 не трогать; оценка S3 — в пределах 49 ч.
- Аналитику передано: E5-префиксы query:/passage:, нормализация, лимит 512 токенов, chunking/truncation; закреплённая версия модели и доступность без HF в рантайме (образ/детерминированный механизм); оценка размера образа/CPU/RAM/латентности; forward-миграция vector(1536)→vector(768) и HNSW 768 без редактирования применённых миграций; переиндексация существующих RAG-документов (или проверка их отсутствия); проверка локальной модели в readiness; CI/тесты без OpenAI-ключа и сетевых вызовов HF; стоимость embeddings внешне 0 + учёт локальных вызовов; удаление OpenAI-эмбеддингов из обязательной конфигурации/документации/CI; старый скомпрометированный ключ не использовать, отзыв — отдельно пользователем.
- Аналитик закрывает это изменение вместе с B-S3-1/3/4/5/6; `review.md` обновит старший после правок; `STATE.md`/`handoff.md` — диспетчер. Разработка не запускается до ревью старшего.
- 2026-12-18 01:50 первый аналитик упал до завершения; частичные правки в файлах
  сохранены (`amendments/2026-12-18-rag-e5-base.md`, ТЗ/сценарии S3-22, архитектура
  ADR-022, requirements). Остались README/scope/AGENTS и сквозная сверка. Запущен
  свежий аналитик на продолжение; код не начинается.
- 2026-12-18 01:58 свежий аналитик завершил: B-S3-1…B-S3-6 закрыты, README/scope/AGENTS/
  runbook/архитектура синхронизированы, S2-amendment и S3-22 внесены; TZ/сценарии —
  `согласовано: нет`. Оценка S3 14–18 ч, всего 42–49 ч в лимите до 49 ч; S4/S5 не
  тронуты. Запущен повторный старший; код не начинается.
- 2026-12-18 02:10 повторное ревью старшего — **OK**, B-S3-1…B-S3-6 закрыты,
  S2-amendment e5-base/768 внесён; новых блокеров нет. TZ/сценарии остаются
  `согласовано: нет` до блока пользователя «Сценарии: согласованы». Неблокирующие
  замечания зафиксированы в `review.md`; код/инфраструктура не менялись.
