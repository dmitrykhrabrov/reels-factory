# STATE final-project

Статус: smoke
Открытый вопрос: видео/приёмка
Роль: fix-23 + fix-24 закоммичены/запушены/задеплоены 58abd00 (владелец разрешил деплой без независимого тестирования; разработчик: unit 220/220, integration 114/114, web unit 3/3, typecheck/lint/build 0); production readiness 200, commit 58abd00, worker online. Осталось: env VPS (deepseek-v4-pro/deepseek-flash + цены/лимиты), production-замер/нагрузка/отключение модели, видео 5–7 мин
Обновлено: 2026-12-21 13:58

## Инструкции владельца

- **2026-12-21 01:55 — Day 34: делегирование согласования.** Согласование сценариев и
  гейтов пользователь делегирует диспетчеру/аналитику; пользователь привлекается
  только при явных противоречиях.
- **2026-12-20 22:20 — автономия гейтов по рекомендации:** если на гейте есть решение
  с рекомендацией — применять рекомендацию и не выносить вопрос пользователю. Пользователь
  привлекается только при: (а) нет решения и нужен явный выбор; (б) после отмены этой
  инструкции. Содержательные гейты, safety и продуктовые развилки это не отменяет.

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

## Sprint 3.5 — Remotion/визуал (2026-12-18)

- Пользователь 2026-12-18 запустил Sprint 3.5 по стандартному контуру:
  аналитик → старший → разработчики → DevOps → тестировщик/приёмка.
  Sprint 3.5 выполняется до Day 34/35 (Q-B1).
- Вход: `learn/final-project/backlog.md`, `learn/final-project/remotion-template-types.md`,
  решения Q-B1…Q-B11. Sprint 3 (Day 33) остаётся принятым условно; S1–S3
  критерии не переоткрываются.
- Объём Sprint 3.5: 4 типа Remotion (`photo_slideshow`, `meme_caption`,
  `author_intro_memes`, `quote_card`), дизайн-код и перенос текста, медиа
  шаблонов, интеграция в render/job, demo. AI-конвейер пока не реализуем
  (Q-B8); Q-B9 — разрешение на ADR-018 и зависимости worker (Remotion,
  Chromium) получено; Q-B11 = B — новый объём и превышение лимита 49 ч
  приняты.
- Плановая оценка: Sprint 3.5 — 21–29 ч, Day 34 — 10–14 ч (Day 34 после
  Sprint 3.5). Day 35 не входит.
- 2026-12-18 14:53 диспетчер: статус `analyst`; запущен аналитик для
  требований Sprint 3.5. Код не пишется до требований/ТЗ/сценариев/старшего.
- 2026-12-18 14:59 первый аналитик упал до закрывающего сообщения; частичные
  требования сохранены в `requirements.md` §14. Запущен свежий аналитик на
  проверку/завершение; статус `analyst` не применён.
- 2026-12-18 15:04 аналитик завершил §14 `requirements.md` (FR-S35-01…12,
  NFR-S35-01…07, открытые Q-S35-1…3) и новую запись `postanovka.md`.
  Статус `analyst` → `await_user`, вопрос `требования`. ТЗ и сценарии не
  писались; открыты Q-S35-1 (legacy-шаблоны), Q-S35-2 (demo), Q-S35-3
  (owner-UI). Ждём блок `Решение:`.
- 2026-12-18 15:06 пользователь → аналитик: Q-S35-1 = B — legacy-шаблоны
  перевести/архивировать; Q-S35-2 = A — новый короткий demo; Q-S35-3 = A —
  минимальный owner-контур. §14 принят с учётом B; аналитик пишет ТЗ и
  сценарии Sprint 3.5; статус `await_user` → `analyst`.
- 2026-12-18 15:18 аналитик завершил шаг 3: `tz-sprint-3.5.md` v1.0
  (13 AC-S35), `scenarios-sprint-3.5.md` (18 сценариев S35-01…S35-18),
  `sprints/sprint-03.5.md`; обновлены архитектура (ADR-023, §22), требования
  §14 (`согласовано: да`), postановка. ТЗ/сценарии — `согласовано: нет`.
  Статус `analyst` → `await_user`, вопрос `сценарии`; нужен блок
  «Сценарии: согласованы».
- 2026-12-18 15:20 пользователь дал дословный блок **«Сценарии: согласованы»**.
  Аналитик фиксирует `согласовано: да` в `tz-sprint-3.5.md` и
  `scenarios-sprint-3.5.md`; затем — старший. Статус `await_user` → `analyst`.
- 2026-12-18 15:22 аналитик зафиксировал `согласовано: да` в ТЗ/сценариях,
  убрал противоречащие статусные фразы в requirements §14, architecture §22,
  плане. Статус `analyst` → `senior`; запущен старший аналитик на ревью.
  Код не начинался.
- 2026-12-18 15:51 старший вернул **не OK**: B-S35-1 (AC-S35-08/замеры/ресурсы/
  CI не покрыты S35-11) и B-S35-2 (`scope.md`/`AGENTS.md` не синхронизированы
  с Q-B1/Q-B11). Остальные 13 AC, 18 сценариев, Q-S35, ADR-023, медиа,
  RenderManifest v2 и совместимость согласованы; есть неблокирующие замечания.
  Решения Q-B1/Q-B11 уже приняты пользователем; блокеры направлены аналитику
  на исправление. Статус `senior` → `analyst`; после правки сценарии снова
  пойдут на гейт «Сценарии: согласованы» и повторное ревью старшего.
- 2026-12-18 15:51 диспетчер: UI-драфты Sprint 3.5 (экраны и путь) сохранены
  отдельно в `docs/ui-drafts/sprint-3.5/`; на ролевой процесс/критерии не влияют.
- 2026-12-18 15:57 аналитик закрыл B-S35-1/B-S35-2: добавлен S35-19 (замер 30-с
  ролика, ресурсы, CI/образ), AC-S35-08 связан с S35-11/S35-19, TZ v1.1;
  `scope.md`/`AGENTS.md` синхронизированы с Q-B1/Q-B11; неблокирующие
  противоречия поправлены. ТЗ/сценарии — `согласовано: нет`; нужен новый
  блок «Сценарии: согласованы». Статус `analyst` → `await_user`, вопрос
  `сценарии`; затем повторное ревью старшего.
- 2026-12-18 15:58 пользователь дал дословный блок **«Сценарии: согласованы»**
  (S35-19, ТЗ v1.1). Аналитик фиксирует `согласовано: да` в ТЗ/сценариях и
  передаёт повторному ревью старшего; статус `await_user` → `analyst`.
- 2026-12-18 16:00 аналитик зафиксировал `согласовано: да` в ТЗ/сценариях,
  убрал статусные противоречия в TZ/сценариях/плане/requirements/architecture/
  scope/AGENTS. Статус `analyst` → `senior`; запущен повторный старший.
- 2026-12-18 16:02 повторное ревью старшего — **OK**: B-S35-1/B-S35-2 закрыты,
  новых блокеров нет; ТЗ v1.1/сценарии v1.1, 19 сценариев, S1–S3 не
  переоткрыты. Статус `senior` → `dev`; запущен разработчик
  (backend/contracts/данные/API/RenderManifest v2) по TZ; фронтенд — после
  фиксации контракта, Remotion-движок — после контракта/пакета, DevOps — после
  локального тестировщика. Код начинается с этого момента.
- 2026-12-18 16:11 первый backend-разработчик упал до закрывающего сообщения.
  Частичные правки сохранены: `packages/contracts/src/index.ts` (типы S3.5,
  RenderManifest v2) и новый `packages/contracts/src/design-code.ts`; migrations/
  schema/API ещё не трогались. Запущен свежий backend-разработчик на проверку и
  продолжение; статус `dev` не менялся.
- 2026-12-18 17:45 backend-разработчик завершил часть 1: контракты/типы,
  design-code/текст, миграция `0006_sprint35_template_media.sql`, API
  template-media, версии шаблонов, RenderManifest v2, job/render-интеграция,
  seed/legacy, OpenAPI/generated client; unit 115/115, integration 56/56
  (локальная тестовая PostgreSQL), typecheck/build/lint/contracts — pass.
  Remotion-движок и render.service.ts не реализованы (dispatch-guard и
  `render-engine.port.ts`); v2-рендер ждёт движок. Backend-статус `test` не
  применён: тестировщик ждёт остальные части. Запущены Remotion-разработчик и
  frontend-разработчик; DevOps — после локального тестировщика.
- 2026-12-18 18:10 frontend-разработчик завершил web-часть: owner-минимум
  «Шаблоны» (4 типа, фильтры, legacy/архив), «Медиа-библиотека», минимальный
  редактор версии (сцены/слоты/медиа/палитра/шрифты), локальная проверка
  design-code, авторский поток S3 сохранён; web typecheck/lint pass, Vite build
  заблокирован sandbox `spawn EPERM`, live-браузер/Playwright не запускались.
  Реальный sample-рендер из owner-редактора в контракт TZ не входит — в UI
  локальная проверка design-code + схематичный предпросмотр; визуальная
  приёмка — через demo/job. Статус тестировщика не применён; ждём Remotion.
- 2026-12-18 18:28 Remotion-разработчик завершил часть 2: новый пакет
  `packages/remotion` (`@reels/remotion`), 4 композиции, props/design-code,
  бандл, worker-движок, `render.service.ts` v2→Remotion / v1→ffmpeg, порт
  `REMOTION_RENDERER`, `duration_sec` в порту. Проверено: remotion typecheck/
  build/lint/unit 20/20; API typecheck/build/lint/unit 115/115; интеграция
  (включая v2 pipeline со stub) pass; `pnpm install --frozen-lockfile` pass.
  Реальный `test:render` заблокирован sandbox (`spawn EPERM` на запуске Chrome);
  реальные кадры/ffprobe/30-с замер/образ/CI не проверены — нужен DevOps/CI и
  S35-19. Путь `packages/remotion` и расширение порта приняты. Все dev-части
  готовы; статус `dev` → `test`; запущен локальный тестировщик Sprint 3.5
  (S35-01…S35-19).
- 2026-12-18 18:29 диспетчер прогнал реальный `test:render` с доступом к Chrome:
  Chrome запустился, выявлен дефект кода — Remotion composition id не допускает
  `_` (передан `photo_slideshow`). Дефект передан Remotion-разработчику;
  локальный тестировщик ещё работает. После фикса — повторный реальный
  `test:render`.
- 2026-12-18 18:32 после фикса id реальный `test:render` дошёл до Chrome, но
  упал позже в `renderMedia`/ffmpeg (~18 с); `shortError` обрезает причину до
  400 символов и виден только баннер ffmpeg. Передано Remotion-разработчику:
  полный/хвостовой stderr, проверка параметров `renderMedia` по Remotion
  4.0.550, исправление. Тестировщик ещё работает.
- 2026-12-18 18:40 Remotion-разработчик исправил диагностику и classic-stitch
  (`disallowParallelEncoding: true`, hardwareAcceleration disable); unit 23/23.
  Диспетчер с доступом к Chrome и `TEMP` внутри workspace прогнал реальный
  `test:render`: **pass 1/1**, 4 композиции, 1080×1920/30 fps/H.264, без аудио,
  длительность/ffprobe проверены; лог `.tmp/s35-dispatcher-remotion-render5.log`.
  Это диспетчерское подтверждение (tester в песочнице по-прежнему blocked).
- 2026-12-18 18:44 локальный тестировщик завершил Sprint 3.5: **1 pass / 3 не
  пройдены / 15 blocked** из 19; протокол — `protocol.md` (новый раздел в начале,
  история сохранена). Не пройдены: S35-01 (v1 drawtext без переноса/safe zones;
  template-design не синхронизирован, нет эталонов/подтверждения), S35-15
  (нет приоритизированного списка дефектов B35-08), S35-18 (README/runbook/
  .env.example не обновлены; template-design). Blocked: S35-10/S35-19 (образ/CI
  без Remotion/Chromium; нужен замер), owner-данные 4 типов, demo, live UI/S3/
  VPS. API unit 115/115, integration 57/57, api-client 12/12, remotion unit
  23/23, typecheck/lint, миграции/seed — pass. Запущены fixes: разработчик
  S35-01 + B35-08, DevOps (S35-10/18/19), продукт (template-design).
- 2026-12-18 18:48 продукт синхронизировал `docs/template-design.md` с
  `design-code.v1` §2 TZ и точечно обновил use-cases/user-stories; явно
  зафиксировано, что подтверждение владельца дизайн-кода и эталонных кадров
  не получено на 2026-12-18. Это остаётся открытым продуктовым гейтом
  S35-01/S35-18; developer/DevOps ещё работают.
- 2026-12-18 18:50 первый разработчик fix S35-01/B35-08 упал до закрывающего
  сообщения. Частично: новый `apps/api/src/media/legacy-text-layout.ts` и
  изменённый `render.service.ts`; `docs/sprint-3.5-defects.md` ещё нет. Запущен
  свежий разработчик на проверку/продолжение; DevOps продолжает.
- 2026-12-18 18:52 DevOps подготовил S3.5-инфраструктуру в рабочем дереве:
  `Dockerfile.api` (Remotion-бандл, Chrome Headless Shell 158.0.8127.2,
  DejaVu/Liberation, Chrome libs, `REMOTION_*`, `RENDER_CONCURRENCY=1`),
  Compose worker (предварительно `mem_limit 2560m`, `shm_size 512mb`),
  CI verify с реальным `test:render`, images-проверка бандла/Chrome/шрифтов,
  README/runbook/env/`devops.md`. Docker build/CI/VPS/30-с замер не выполнялись
  (Docker/VPS в среде нет) — S35-10/S35-19 не pass, нужен прогон и решение по
  памяти; push/deploy не было. `packages/remotion bundle` (rspack) и YAML/имена
  env проверены; реальный test:render в песочнице DevOps — `spawn EPERM`.
- 2026-12-18 19:06 разработчик fix S35-01/B35-08 завершил: v1-рендер переносит
  текст по пиксельной ширине, учитывает safe zones/лимиты/минимум шрифта,
  v1-манифесты не переписываются, old manifest с невместимым текстом →
  failed/TEXT_OVERFLOW; B35-08 список создан (`docs/sprint-3.5-defects.md`,
  backlog §3.3). API unit 121/121, integration 58/58, typecheck/build/lint pass.
  Открыты/blocked: подтверждение владельца design-code/эталонов, owner-данные,
  demo, реальный образ/CI/VPS/замер, Remotion test:render в песочнице. Ждём
  эталонные кадры Remotion, затем повторный локальный тест.
- 2026-12-18 19:18 эталонные кадры Remotion сгенерированы диспетчером
  (`docs/reference-frames/sprint-3.5/`: 21 PNG + manifest, реальный Chrome),
  но визуальная проверка выявила P0-дефект: текст выходит за правую границу
  контентной области/кадра (например, `photo_slideshow-max.png`, строка
  «уважает границы кадра»). Причина: приближённые метрики design-code
  недооценивают фактическую ширину DejaVu Sans Bold: расчёт ~892 px при
  фактических ~1018 px для 72 px. Эталоны владельцу не предъявлялись;
  подтверждение design-code/эталонов не получено. Передано разработчику:
  исправить измерение/перенос и/или render-side safeguard, пересобрать эталоны,
  добавить тест, обновить дефекты/backlog.
- 2026-12-18 19:41 D-12 исправлен: реальные advance-таблицы DejaVu/Liberation,
  запас 1.03, проверка фактической ширины строк; render safeguard; unit
  API 122/122, remotion 30/30, integration 58/58, typecheck/build/lint pass.
  Диспетчер пересобрал 21 эталонный PNG реальным Chrome: текст теперь в
  контентной области; manifest frame_count=21, owner_confirmation=pending.
  Статус `dev` → `test`; запущен повторный локальный тестировщик. Владелец
  ещё не подтверждал design-code/эталоны; owner-данные/demo/VPS/CI остаются.
- 2026-12-18 19:53 пользователь: текущий `design-code.v1` оставляем без
  изменений; per-profile design code и выбор/добавление шрифтов — не в S3.5;
  CTA-фразу «Сохрани ролик и поделись» из контента/примеров исключить, роль
  `cta` в дизайн-коде не удалять. Визуальную проверку и приёмку проводить вживую
  после выкатки; формальное подтверждение эталонов пока не зафиксировано.
  Нужна прямая команда push/deploy и окно VPS/CI. Повторный тестировщик ещё
  работает.
- 2026-12-18 19:55 повторный тестировщик (`a2f29893`) завершился без
  сообщения/результата; `protocol.md` не обновлялся (последняя запись 18:41).
  Запущен свежий тестировщик на тот же объём; статус `test` не менялся.
- 2026-12-18 19:55 и второй свежий тестировщик (`534e4002`) упал без
  закрывающего сообщения; нового раздела в `protocol.md` нет (файл содержит
  только первый прогон). По правилу контура два падения роли подряд — стоп.
  Статус `test` → `await_user`, вопрос `конфликт выбора`: продолжать локальный
  тест третьим запуском или переходить к выкатке/live-тесту по решению
  владельца. Код/ТЗ не менялись.
- 2026-12-18 19:56 пользователь выбрал B — запустить третьего локального
  тестировщика. Статус `await_user` → `test`; запущен третий прогон. Выкатка
  и live-тест — после его результата и прямой команды push/deploy.
- 2026-12-18 20:08 третий тестировщик завершился сбоем доставки сообщения, но
  новый раздел в `protocol.md` записан (20:05): **1 pass / 0 не пройдены /
  18 blocked из 19**. S35-01/S35-15/S35-18/D-12 подтверждены локально (API unit
  122/122, integration 58/58, remotion unit 30/30, 21 эталон, TTF-метрики);
  blocked — owner confirmation/данные, реальный Chrome, старый APK, VPS/CI и
  30-с замер. Статус `test` → `await_user`, вопрос `доступы`: нужна прямая
  команда commit/push/deploy и окно VPS/CI для live-проверки. CTA-фраза в код
  пока не внесена.
- 2026-12-18 20:10 пользователь разрешил **commit/push/deploy S3.5** в main и
  подтвердил: owner-данных нет, live-проверка сначала на текущих seed
  (`quote_card`); остальные типы остаются blocked. Статус `await_user` →
  `devops`; запущен DevOps для commit/push/deploy и CI/readiness; tester VPS —
  после деплоя. ТЗ/сценарии/дизайн-код не менялись.
- 2026-12-18 20:18 DevOps-субагент упал после commit/push до закрывающего
  сообщения. Проверено: commit `26b4d2c` в `origin/main`; ci-cd run #16
  (50346391778) — **failure** на шаге «Remotion: build bundle and run a real
  short render»; образ/deploy skipped. android-apk run #12 ещё in_progress.
  Причина шага по логам не извлечена (GitHub logs API без прав admin; локальный
  credential-manager токен не отдан). Запущен свежий DevOps на диагностику/
  исправление CI и повторный deploy; статус `devops`.
- 2026-12-18 20:30 DevOps установил причину CI #16: `ensureBrowser()` пишет
  прогресс/подсказки в stdout, а `chrome_path="$(node -e ...)"` захватывал
  3 строки лога + путь; `test -x` падал. Исправлено:
  `infra/scripts/ensure-remotion-browser.cjs` (тихий вывод только пути),
  workflow/Dockerfile переведены на него; commit `c837b8a` в origin/main.
  CI run #17 (50349253359): шаг Remotion — **success** (реальный рендер 4
  композиций ~69 с); шаги до Lint success, Test идёт; образ/deploy впереди.
  Android APK run #12 (26b4d2c) — success. Production пока `66fbdca`; live-
  проверка после deploy.
- 2026-12-18 20:31 DevOps завершил: commit `c837b8a`; ci-cd run #17 (50349253359)
  **success** — PR/Main checks, реальный Remotion 4 композиций, Test, image
  api/web (проверка образа `--network none`), deploy production, health/smoke;
  android-apk run #13 (c837b8a) success. Production readiness HTTP 200, commit
  `c837b8a`, config/database/migrations/queue/embeddings/s3 ok, worker online.
  Живой production-рендер с owner-данными не выполнялся; 30-с замер, 4 типа,
  демо остаются blocked. `devops.md` не закоммичен; STATE/handoff — диспетчер.
  Статус `devops` → `smoke`; запущен tester VPS.
- 2026-12-18 20:45 tester VPS завершил: production `c837b8a` (web 200,
  health/live/ready 200, worker online, CI #17 success, APK #13 success;
  `/metrics`/internal 404, защищённые API и новые template-media без токена
  401); подтверждённых дефектов в доступном объёме нет. Сценарии S35-01…19:
  **0 pass / 0 failed / 19 blocked**; инфраструктура **12 pass / 0 failed /
  2 blocked**. Blocked — owner/author-учётки, owner-данные 4 типов, live UI/4
  типа, реальный production-рендер/30-с замер, demo, старый APK, S3/логи.
  Статус `smoke` → `await_user`, вопрос `доступы`: нужен live-вход владельца
  или учётки/данные для тестировщика, либо условная приёмка S3.5. Owner
  confirmation design-code/эталонов и CTA-правка остаются; `devops.md`,
  protocol VPS и STATE/handoff не закоммичены.
- 2026-12-18 21:27 пользователь выбрал: **проверю вживую сам на seed**. Ждём
  его live-результат/скриншоты по production `c837b8a` (owner/author вход,
  `quote_card`, preview/approve/export, ошибки/обрезка); после результата —
  фиксация приёмки/дефектов и owner confirmation. Тестировщику учётки не
  передаются; 30-с замер/4 типа/demo остаются blocked.
- 2026-12-18 21:32 live-проверка владельца: job
  `2b0b331d-25b1-4398-978a-677864c794ba`, trace
  `61d01103-3904-4b9f-a92b-db05c7325944`, шаблон `quote_micro` vv3
  (id 102). Job **failed** на подтверждении рендера: `TEXT_OVERFLOW`,
  `hook_text` не помещается в зону hook при 72px (сцена 1); hook 73 символа,
  maxChars слота/промпта 80. Защита от обрезки сработала корректно, но
  генерация не укладывается в пиксельную ёмкость. Дополнительно: CTA-фраза
  «Сохраните видео…» всё ещё в профиле/промпте (решение не было внесено в
  seed/производство) и раскадровка показывает «сток»/«видео автора» и
  4/7/4с вместо фиксированного `quote_card` 5/5/5с. Заведены D-13/D-14/D-15;
  live-приёмка не пройдена. Статус `await_user` → `dev`; фикс — без изменения
  design-code/safe zones: убрать старую CTA-фразу из профиля/промпта
  (CTA-слот оставить), исправить лимит/промпт hook, выровнять генерацию/
  раскадровку с фиксированным шаблоном.
- 2026-12-18 21:35 пользователь указал на пропуск аналитика: D-13/D-14/D-15 —
  не только технический багфикс, а изменения правил генерации/CTA/отображения
  шаблона. Разработчик `f6310b2c` остановлен до начала правок; кодовых
  изменений нет. Статус `dev` → `analyst`; аналитик оформляет изменение S3.5
  (requirements/TZ/scenarios/acceptance) без изменения design-code и без
  переоткрытия S1–S3; далее старший → разработчик → тест → DevOps. Live-приёмка
  остаётся не пройденной.
- 2026-12-18 21:45 аналитик вернул `await_user / требования`: подготовлен
  `learn/final-project/fix-d13-d15.md` (348 строк), требования/ТЗ/сценарии/
  design-code/код не менялись. D-13 — развилка A (динамическое окно, меняет
  design-code) / B (ограничивать модель; рекомендуется; design-code.v1/safe zones
  без изменений) / гибрид; D-14 — что в обязательном CTA (A модель без
  фиксированного CTA / B нейтральный CTA владельца / C), глубина запрета и
  штатное обновление production; D-15 — backend формирует сцены/тайминги/медиа
  из замороженного шаблона, storyboard только текстовые слоты, UI показывает
  шаблон; объём — storyboard/рендер/раскадровка или также idea/script.
  Нужны решения Q-S35-4/5/6; после них — requirements/TZ/scenarios, новый гейт
  «Сценарии: согласованы», старший, разработчик. Live-приёмка не принята.
- 2026-12-18 21:47 пользователь ответил частично: D-13 — **B** (ограничивать
  модель; design-code.v1/safe zones не менять), переполнение — **на storyboard
  с retry**, финальный TEXT_OVERFLOW сохраняется. D-14 — спросил «что такое
  CTA?», выбор содержимого/глубины запрета не сделан. D-15 — legacy v1 не
  интересен: продукт в MVP, обратная совместимость не нужна, старые решения
  признаны неудачными; выбор объёма (storyboard vs idea/script) не сделан.
  Зафиксировано правило в AGENTS.md: в MVP обратная совместимость со старыми
  решениями/legacy не требуется без прямого указания; старые решения можно
  менять/удалять. Нужны ответы по CTA и объёму D-15; production-путь
  подтвердить с учётом этого правила.
- 2026-12-18 21:50 решения пользователя получены: D-13 — **B** (ограничивать
  модель; design-code.v1/safe zones без изменений; переполнение — на storyboard
  с retry, финальный TEXT_OVERFLOW остаётся). D-14 — модель пишет CTA; профиль
  без фиксированного CTA; запрет **любых** призывов «сохрани/поделись»;
  CTA-слот/роль в design-code не удалять. D-15 — минимальный объём:
  storyboard/рендер/раскадровка; backend формирует сцены/медиа/тайминги из
  замороженного шаблона; модель на storyboard отдаёт только текстовые слоты;
  идея/сценарий остаются текстовыми; их визуал/тайминги не используются и не
  показываются как структура шаблона. Legacy-совместимость не поддерживаем
  (MVP); старые решения признаны неудачными. Статус `await_user / требования`
  → `analyst`: обновить requirements/TZ/scenarios, затем новый гейт
  «Сценарии: согласованы», старший, разработчик.
- 2026-12-18 22:06 аналитик завершил: обновлены `requirements.md` §14,
  `tz-sprint-3.5.md` v1.2, `scenarios-sprint-3.5.md` v1.2, `fix-d13-d15.md`;
  код/design-code/safe zones и файлы S1–S3 не менялись. Применены D-13 B
  (пиксельный предел, storyboard retry, TEXT_OVERFLOW), D-14 (CTA пишет
  модель; запрет любых «сохрани/поделись»; CTA-слот/роль сохранены), D-15
  (backend формирует сцены/медиа/тайминги; storyboard только слоты; UI
  показывает шаблон). Из S3.5 удалены legacy-требования (v1/v2, старый
  ffmpeg, старый APK, регрессия S1–S3, legacy-маппинг, безусловная
  аддитивность) по MVP-правилу; S1–S3 критерии не переписаны. Добавлены
  S35-20/21/22, изменены S35-01/06/07/09/11/12/13/14/15/18. ТЗ/сценарии
  v1.2 — `согласовано: нет`; статус `analyst` → `await_user / сценарии`.
  Нужен блок «Сценарии: согласованы», затем старший, разработчик.
- 2026-12-18 22:12 пользователь дал блок **«Сценарии: согласованы»**.
  Аналитик фиксирует гейт в `tz-sprint-3.5.md`/`scenarios-sprint-3.5.md`/
  `requirements.md` (согласовано: да) и возвращает `senior`; затем ревью
  старшего. Код/design-code не менялись; live-приёмка не принята.
- 2026-12-18 22:16 аналитик зафиксировал блок «Сценарии: согласованы»:
  ТЗ/сценарии v1.2 и requirements §14 — `согласовано: да`; `fix-d13-d15.md`
  — решение согласовано. Статус `analyst` → `senior`; запущен старший
  аналитик на ревью v1.2/D-13/D-14/D-15. Код/design-code/S1–S3 не менялись;
  live-приёмка не принята.
- 2026-12-18 22:27 старший вернул `await_user / конфликт выбора`; ревью v1.2
  не OK, два блокера. B-S35-v1.2-1: двойной порядок выбора шаблона — v1.2
  разрешает выбрать/сменить шаблон после storyboard, но D-13/D-15 требуют
  storyboard/слоты/retry против замороженного шаблона; `drafts.service.ts`
  допускает `requestedId ?? job.templateId`. Нужно выбрать: A — фиксировать
  шаблон при создании job и не менять на подтверждении/рендере (без
  расширения объёма), или B — смена с повторным storyboard/валидацией/retry
  (расширение объёма). B-S35-v1.2-2: в `docs/architecture.md` §22/ADR-023 и
  FR-S35-07 остались legacy-требования (S1–S3-совместимость, старый APK,
  чтение старых job/draft/v1-манифестов, только аддитивные API/миграции,
  перевод owner-шаблонов, неизменность S2-помощника/8 tools/RAG/pending/
  confirm/DeepSeek, «API-изменения аддитивные»), противоречащие MVP-правилу;
  нужно подтвердить их отмену или назвать остающееся обязательным.
  Код/design-code/S1–S3 не менялись; старший обновил только `review.md`.
- 2026-12-18 22:20 пользователь решил оба блокера: **A** — для 4 типов
  шаблон/версия фиксируются при создании job и не меняются на подтверждении/
  рендере; **отменить все перечисленные legacy-требования** (S1–S3-совместимость,
  старый APK, чтение старых job/draft/v1-манифестов, только аддитивные
  API/миграции, перевод owner-шаблонов вне seed, неизменность S2-помощника/8
  tools/RAG/pending/confirm/DeepSeek, «API-изменения аддитивные»). Текущие
  preview/approve/export/media-функции S3 остаются новым путём. Статус
  `await_user / конфликт выбора` → `analyst`: обновить requirements/TZ/
  scenarios/architecture §22/ADR-023/FR-S35-07, затем новый гейт сценариев и
  повторное ревью старшего. Код/design-code/S1–S3 не менять.
- 2026-12-18 22:40 аналитик закрыл блокеры в документах: requirements/
  TZ/scenarios v1.3; architecture §22 v1.3/ADR-023; FR-S35-07. Зафиксированы
  A (шаблон/версия фиксируются при создании job; смена на подтверждении/
  рендере отклоняется), отмена всех перечисленных legacy-требований,
  `pixelCap = floor(W * maxLines / (A_max * S_min * K))` и `maxChars ≤ pixelCap`
  (иначе TEMPLATE_INVALID), CTA-словоформы, чистка FR-S35-01 и architecture.
  Код/design-code/S1–S3 не менялись. ТЗ/сценарии v1.3 — `согласовано: нет`;
  статус `analyst` → `await_user / сценарии`; нужен новый блок «Сценарии:
  согласованы», затем повторное ревью старшего.
- 2026-12-18 23:06 пользователь дал блок **«Сценарии: согласованы»** по v1.3.
  Аналитик фиксирует гейт в TZ/scenarios/requirements/fix/architecture и
  возвращает `senior`; затем повторное ревью старшего. Код/design-code не
  менялись; live-приёмка не принята.
- 2026-12-18 23:10 аналитик зафиксировал гейт v1.3: ТЗ/сценарии/
  requirements — `согласовано: да`; architecture §22.6 и fix-d13-d15 — гейт
  получен, следующий шаг — старший. Статус `analyst` → `senior`; запущен
  старший на повторное ревью v1.3 и закрытие B-S35-v1.2-1/-2. Код/design-code
  не менялись; live-приёмка не принята.
- 2026-12-18 23:15 повторное ревью старшего v1.3 — **OK**; B-S35-v1.2-1/-2
  закрыты, новых блокеров нет. Статус `senior` → `dev`; запущен разработчик:
  A (шаблон фиксирован при создании job, смена на подтверждении/рендере
  отклоняется), D-13 (pixelCap/maxChars, промпт, retry, TEXT_OVERFLOW),
  D-14 (CTA пишет модель, запрет словоформ, CTA-слот/роль, production-промпт,
  удаление старой фразы), D-15 (backend формирует сцены/медиа/тайминги;
  storyboard только слоты; UI показывает шаблон), MVP-удаление legacy.
  Неблокирующие: устаревшие формулировки в sprint-03.5/scope/postanovka/AGENTS
  (Q-S35-1=B) синхронизировать до реализации; TZ v1.3 — норматив. Live-приёмка
  не принята.
- 2026-12-18 23:55 разработчик `2e75f55d` упал после ~40 минут без
  закрывающего сообщения, успев внести частичные изменения (A/D-13/D-14/D-15:
  prompt/validation/seed/composition/drafts/render-manifest/storyboard v2/
  cta-policy/text-capacity/тесты; новые файлы). Изменения сохранены; commit/push
  не выполнялись. Запущен свежий разработчик на проверку/завершение частичного
  патча, тесты и typecheck. Статус остаётся `dev`; design-code/safe zones/ТЗ
  v1.3 и S1–S3 не менять.
- 2026-12-19 01:33 свежий разработчик завершил частичный патч: A (шаблон/версия
  фиксированы при создании job; смена отклоняется; legacy активный шаблон
  отклоняется), D-13 (pixelCap/effectiveLimit, seed v4 maxChars 13/35/25/20,
  storyboard retry, TEXT_OVERFLOW), D-14 (CTA пишет модель; старое CTA удалено
  из seed/профиля/промпта/fixtures; профиль CTA=''; активный prompt v2), D-15
  (storyboard.v2, сцены/медиа/тайминги из шаблона, UI показывает шаблон).
  API unit 128/128, integration 58/58, typecheck/build/lint pass; web
  typecheck/lint pass; web build spawn EPERM. Диспетчер перегенерировал 21 PNG
  эталонов; старые CTA-словоформы удалены (на max-кадрах новый текст).
  Девопс-деплой и live-проверка впереди. Статус `dev` → `test`; запущен
  тестировщик. History legacy-код физически не удалён, новые job его не
  используют (MVP-требование — не поддерживать, не обязательно удалять).
- 2026-12-19 01:48 локальный тестировщик v1.3: API unit 128/128, integration
  58/58, root typecheck/lint 11/11, web typecheck/lint pass, remotion unit
  30/30; A/D-13/D-14/D-15 подтверждены локально. Сценарии: **0 pass / 0 fail /
  13 blocked** (live/Chrome/owner/CI/VPS). Эталоны 21 PNG/manifest SHA
  совпадают, 0 запрещённых CTA-словоформ, 0 выходов за safe zones.
  Non-blockers: (1) owner-версия может создать cta.required=false; FR-S35-13
  «обязательный cta» не enforced; (2) `TemplatesService.listForRole` может
  показать author активный legacy-шаблон, хотя POST /v1/jobs его отклоняет.
  Статус `test` → `devops`: commit/push/deploy в рамках ранее разрешённого
  S3.5; затем tester VPS/live. Chrome/owner-данные/30-с/demo blocked.
- 2026-12-19 01:50 DevOps-субагент `f61c6e7c` упал до commit/push;
  `HEAD` остался `c837b8a`, изменения v1.3 не закоммичены. Запущен свежий
  DevOps на commit/push/deploy; статус `devops` не менялся.
- 2026-12-19 09:58 commit `e212987` всё же запушен (второй DevOps сделал
  commit/push, но упал до отчёта); ci-cd run #18 (50405339207): PR/Main checks,
  Remotion, Test, образы api/web — success; **Deploy production — failure
  (exit 255)**, Verify/Rollback skipped. android-apk #14 success.
  `https://reelsfactory.space` сейчас недоступен: DNS резолвится, TCP 443/health
  timeout; production не подтверждён. Два DevOps-субагента подряд не дали
  отчёта; нужен пользователь: проверить VPS/провайдера, дать доступ или
  перезапустить deploy/rollback (workflow_dispatch на c837b8a). Статус
  `devops` → `await_user / провал деплоя`; live-проверка невозможна.
- 2026-12-19 10:05 пользователь выбрал: даст доступ/окно новому DevOps для
  восстановления production. Доступ ещё не предоставлен/не описан; статус
  `await_user / доступы`. Нужно подтвердить способ (SSH/канал без секретов в
  чате или GitHub workflow), после чего запустить свежего DevOps на диагностику/
  rollback/deploy. Production остаётся недоступен; live-приёмка не принята.
- 2026-12-19 10:16 диагностика: сервер активен; production был на `c837b8a`,
  health 200, worker online; TCP 22/80/443 открыты, DNS 155.212.183.163.
  CI #18 (e212987) проверки/образы success, но Deploy production failed
  (exit 255); production оставался на старом теге. Ручной
  `sudo -n /usr/local/sbin/reels-deploy deploy e212987` по SSH выполнен
  успешно: production переключён на `e212987`; `/api/health/ready` 200,
  commit `e212987`, все checks ok, worker online; `reels-deploy current` =
  e212987. CI-деплой не перезапускался (run #18 still failed); код/образ OK,
  сбой CI-деплоя не код. Android #14 success. Статус `await_user` → `smoke`;
  запущен tester VPS. Owner-данные/30-с/demo/live 4 типов blocked.
- 2026-12-19 10:25 tester VPS подтвердил production `e212987`: web/health 200,
  checks ok, worker online, `reels-deploy current`=e212987; CI #18 — checks/
  образы success, **Deploy production failed** (run red); APK #14 success;
  публичные endpoints закрыты/401; S35 — **0 pass / 0 failed / 22 blocked**;
  инфраструктура — 12 pass / 1 failed (CI deploy) / 2 blocked. D-14 production
  не подтверждён без owner/БД (401); старая фраза в web-бандле отсутствует;
  seed/prompt v2 — по коду. Live 4 типа/owner-данные/30-с/demo/старый APK/
  Chrome/Remotion/приватный S3/логи blocked. Статус `smoke` → `await_user /
  доступы`: нужна live-проверка владельца на e212987 (seed quote_card v4) или
  owner/author-доступ; CI #18 deploy исправить/перезапустить (не тестировщик).
- 2026-12-19 11:20 диагностика жалобы «сайт недоступен»: root-домен
  `https://reelsfactory.space/` доступен — web 200, health live/ready 200
  (commit e212987), TLS-сертификат валиден (CN/SAN `reelsfactory.space`,
  Let's Encrypt, до 2027-03-16), JS/CSS 200; HTTP 80 → 301 HTTPS; DNS root A
  155.212.183.163, TCP 22/80/443 открыты; `reels-deploy current`=e212987.
  `https://www.reelsfactory.space/` резолвится в тот же IP, но TLS-ошибка:
  Caddy обслуживает только `DOMAIN` (SAN только bare-домен), отдельного
  site-блока/сертификата для www нет. Вероятная причина жалобы, если открыт
  www. Root-URL работает и у tester VPS. Если root не открывается у
  пользователя — нужен точный код/текст ошибки браузера; для фикса www нужен
  root/Caddy-доступ (deploy-ключ только read-only `current`). Chrome headless
  из этой среды не дал скриншот (завис), но HTTP/TLS/asset-проверки пройдены.
  Статус остаётся `await_user / доступы`.
- 2026-12-19 11:25 причина таймаута найдена: на машине пользователя включён
  системный прокси `127.0.0.1:10809` (`ProxyEnable=1`). Напрямую с той же
  машины `https://reelsfactory.space` — 200 (health, commit e212987); через
  прокси CONNECT получает 200, но TLS-хендшейк до сайта завершается таймаутом
  (проверка Node: `PROXY_TLS_TIMEOUT`). Браузер использует системный прокси,
  поэтому видит таймаут; сервер/DNS/сертификат исправны. Решение: отключить
  системный прокси или добавить `reelsfactory.space`/`155.212.183.163` в bypass/
  direct-правила; использовать root без www. `www` по-прежнему не настроен.
  Это локальная настройка, серверные субагенты не нужны.
- 2026-12-19 11:30 пользователь начал ручное тестирование production e212987
  (доступ через root-URL после обхода локального прокси). Указание: фидбек
  собирать, аналитику/разработчику сразу не передавать — только после окончания
  ручного теста и отдельной команды. Создан `learn/final-project/live-feedback.md`;
  F-01: в выборе шаблона только 2 активных шаблона, оба `quote_card` vv4
  (`quote_micro`/`quote_card`), хотя по описанию ожидались 4 типа. Причина:
  seed/нет шаблонов и медиа для 3 типов; UI-плашка «4 типов» вводит в
  заблуждение. Варианты/роли/сложность зафиксированы в файле; аналитик не
  запускался. Статус `await_user / правка сценариев по прогону`.
- 2026-12-19 11:31 F-02 ручного теста: ошибка `AI_INVALID_OUTPUT` после всех
  попыток, trace `485bc01b-f912-4a95-86c9-6f5d82ab5deb`, job_id/стадия не
  указаны. Зафиксировано в `live-feedback.md`; вероятные причины — CTA-бан на
  idea/script без правила в их промпте, жёсткие лимиты seed v4 13/35/25/20
  или несовместимость storyboard.v2 с реальной моделью. Нужны job_id/стадия;
  аналитик/разработчик не запускались.
- 2026-12-19 11:50 пользователь: `AI_INVALID_OUTPUT` — не ручной тест, а баг,
  блокирующий дальнейшее тестирование; устранять немедленно, отправить
  аналитику и далее по цепочке. F-02 передан аналитику; F-01 остаётся в
  `live-feedback.md` (не в этом фиксе). Статус `await_user` → `analyst`;
  затем старший → разработчик → тест → DevOps.
- 2026-12-19 11:56 аналитик оформил F-02: `fix-01.md`, TZ §17. Подтверждена
  несогласованность: CTA-бан в валидаторе применяется к idea/script/storyboard,
  явное правило — только в storyboard-промпте; профиль v2 даёт общую строку без
  списка словоформ. Точная стадия F-02 не подтверждена (нужны issues); добавлена
  диагностика: сохранять stage+issues в error_details и показывать их в UI.
  План: единое CTA-правило для всех стадий, тесты prompt/validator/integration/UI;
  design-code/лимиты v4/storyboard.v2 не менять; новый гейт сценариев не нужен —
  сценарии v1.3 не менялись, TZ-дополнение по ходу. Статус `analyst` → `senior`;
  запущен старший на ревью fix-01. F-01 остаётся вне фикса.
- 2026-12-19 12:00 старший вернул **OK** по fix-01, статус dev. Обязательное
  условие для разработчика: UI должен явно показывать `stage` из
  `error_details` (не только issues), иначе цель диагностики не достигнута.
  Тесты: prompt-composer переписать (список словоформ теперь в промпте),
  integration CTA-бана на idea/script, сохранить validators/seed-policy;
  web-тестового harness нет — UI вручную. Объём мелкий, без миграций/зависимостей.
  F-01 вне фикса. По обещанию пользователю фикс выведен на его утверждение до
  разработки: статус `senior` → `await_user / требования`; старт разработки —
  после «ок». Код/design-code/ТЗ/сценарии не менялись.
- 2026-12-19 12:05 пользователь подтвердил: **расширяем fix-01 сейчас** —
  диагностика должна сохраняться не только для AI_INVALID_OUTPUT, но и для
  других ошибок job (AI_PROVIDER_ERROR, AI_TIMEOUT, BUDGET_EXCEEDED,
  WORKER_ERROR): stage/attempt/безопасные детали; UI показывает stage и
  details. Аналитик обновляет fix-01/TZ §17; затем повторное ревью старшего,
  затем разработка. F-01 и UI мониторинга (F-04, после ручного теста) не
  входят. Код не менялся.
- 2026-12-19 12:10 аналитик расширил fix-01/TZ §17: диагностика для всех
  StageFailure (stage/attempt; AI_INVALID_OUTPUT issues; AI_PROVIDER_ERROR
  provider/provider_code/provider_type/provider_status; AI_TIMEOUT timeout_ms;
  BUDGET scope; WORKER_ERROR type), UI whitelist-поля и stage; тесты prompt/
  validators/integration; F-01/F-04 вне; design-code/limits/storyboard не
  меняются. Статус `analyst` → `senior`; запущено повторное ревью. Код не
  менялся; затем разработка → тест → DevOps.
- 2026-12-19 12:12 повторный старший `d1fe0f60` упал без отчёта. В `review.md`
  осталась только секция первого ревью fix-01 (AI_INVALID_OUTPUT/idea-CTA);
  ревью расширения на все StageFailure/provider/timeout/worker в ней нет.
  Запущен свежий старший на повторное ревью расширенного fix-01; статус
  `senior`. Код не менялся; разработчик не запускался.
- 2026-12-19 12:16 свежий старший завершил повторное ревью расширенного
  fix-01 — **OK**, блокеров нет; в `review.md` добавлена новая секция. Условия:
  единое CTA-правило idea/script/storyboard, stage+issues в UI, безопасные
  whitelist-детали для всех StageFailure, не менять validation/cta-policy/
  design-code/лимиты/storyboard.v2/seed; тесты; F-01/F-04 вне. Статус `senior`
  → `dev`; запущен разработчик. Код/design-code/ТЗ/сценарии не менялись.
- 2026-12-19 12:32 разработчик `2c6446c1` упал без отчёта, внеся частичный
  fix-01: prompt-composer, job.pipeline, llm.port, deepseek/fake adapters,
  ErrorNotice/JobScreen/errors, tests (prompt-composer, integration errors).
  Изменения сохранены; commit/push не выполнялись. Запущен свежий разработчик
  на проверку/завершение и тесты; статус `dev`; validation/cta-policy/
  design-code/лимиты/seed не менять.
- 2026-12-19 12:45 свежий разработчик завершил fix-01: prompt CTA-правило,
  stage/attempt и безопасные details для всех StageFailure, UI ErrorNotice/
  JobScreen whitelist, тесты. API unit 128/128, integration 62/62 (после
  добавления provider-status теста отдельно errors 13/13; полный набор 63/63
  одним прогоном не запускался), root typecheck/lint, web typecheck/lint.
  validation/cta-policy/seed/design-code/limits/storyboard.v2 не менялись;
  commit/push нет. Статус `dev` → `test`; запущен тестировщик.
- 2026-12-19 12:52 тестировщик fix-01: 8/8 локальных проверок pass; API unit
  128/128, полный integration 63/63, root typecheck/lint 11/11, web typecheck/
  lint; prompt/диагностика/UI по коду; валидатор/cta-policy/design-code/лимиты/
  seed/сценарии не менялись; дефектов fix-01 нет. Сценарии 0 pass / 0 fail /
  3 blocked (live/браузер/DeepSeek/production). Статус `test` → `devops`;
  commit/push/deploy и затем ручной ретест.
- 2026-12-19 13:15 DevOps: commit `f816815` запушен; CI #19 (50473134588)
  **success**, включая Deploy production/Verify; APK #15 success. Production
  health/ready 200, commit f816815, checks ok, worker online, web 200;
  `reels-deploy current`=f816815. Причина CI #18 deploy не установлена.
  Статус `devops` → `await_user / правка сценариев по прогону`: нужен ручной
  ретест F-02 (тот же вход, новый job) и дальнейшая обратная связь; при
  отказе UI должен показать stage/issues. F-01/F-04 вне fix-01.
- 2026-12-19 13:20 ручной ретест F-02 на f816815: job
  `7e5e7847-1acf-4f76-a741-720c2df65e37`, trace
  `91028f5b-9174-492f-8889-13c660edc3bd`. Идеи и сценарий сгенерированы; job
  упал на **storyboard**, 3 попытки, tokens 12837/1156, cost 0.004738.
  Диагностика сработала: UI показал stage storyboard и issues
  `/slots/0/content: TEXT_OVERFLOW hook_text > 13`, `/slots/1/content:
  TEXT_OVERFLOW quote_text > 35`. Это подтверждает, что CTA-пробел fix-01
  закрыт; оставшаяся причина — жёсткие лимиты D-13 (B/формула pixelCap),
  не fix-01. F-05 — блокер ручного теста; нужна аналитика вариантов
  (пересмотр формулы/лимитов, B, гибрид/динамическое окно) и решение
  пользователя; затем senior → dev → test → deploy. Статус
  `await_user` → `analyst`; F-01/F-04 вне.
- 2026-12-19 13:30 аналитик подготовил `fix-02.md` по F-05. Причина: формула
  `pixelCap` использует худший глиф (13/35/25/20 для DejaVu), а эталонные
  max-фикстуры hook 30/quote 81 физически помещаются; 13/35 — артефакт
  worst-case, не ёмкость. Варианты: B1 — реалистичная метрика формулы при
  design-code без изменений; B2 — отделить бюджет maxChars от worst-case
  pixelCap, отказаться от maxChars≤pixelCap/effectiveLimit=min, финальная
  проверка layoutText/TEXT_OVERFLOW, новая версия seed; A/гибрид — менять
  design-code/эталоны; C — оставить 13/35, не решает. Рекомендация аналитика
  (не решение) — B2. Нужно решение пользователя F-05-1…4; затем
  requirements/TZ/scenarios, новый гейт если сценарии меняются, senior → dev →
  test → deploy. F-01/F-04 вне.
- 2026-12-19 14:30 пользователь выбрал **B2**: отделить `maxChars` от
  worst-case `pixelCap`. design-code/safe zones/эталоны не меняются; отказ от
  `maxChars ≤ pixelCap` и `effectiveLimit = min(maxChars, pixelCap)`;
  эффективный лимит — реалистичный `maxChars`; финальная проверка
  `layoutText`/`TEXT_OVERFLOW` и retry сохраняются; новая версия seed.
  Ориентиры maxChars из фикстур — hook 30 / quote 81 / source 59 / CTA 42 —
  рабочие, значения будут проверены/подтверждены. Статус `await_user /
  требования` → `analyst`: обновить requirements/TZ/scenarios; при изменении
  сценариев — новый гейт, затем senior → dev → test → deploy. F-01/F-04 вне.
- 2026-12-19 13:40 аналитик применил B2: requirements/TZ/scenarios/fix-02
  v1.4. `maxChars` — реалистичный бюджет, maxChars≤pixelCap и
  effectiveLimit=min отменены; layoutText/TEXT_OVERFLOW/retry сохранены; seed
  v5 hook 30/quote 81/source 59/CTA 42; design-code/safe zones/эталоны не
  менялись. Изменены FR-S35-04, TZ §2.2/§3.6/§9/AC-S35-14, S35-06/S35-20;
  S35-14/21 не меняются; нужен новый гейт сценариев v1.4. Статус `analyst` →
  `await_user / сценарии`; после блока — старший → разработчик.
- 2026-12-19 13:58 пользователь дал блок **«Сценарии: согласованы»** по v1.4.
  Аналитик фиксирует согласование и возвращает `senior`; затем старший →
  разработчик → тест → deploy → ручной ретест F-05. F-01/F-04 вне.
- 2026-12-19 14:00 аналитик зафиксировал гейт v1.4: TZ/scenarios/requirements
  — `согласовано: да`; fix-02 — гейт получен. Статус `analyst` → `senior`;
  запущено ревью B2: maxChars 30/81/59/42 как бюджет, maxChars≤pixelCap и
  effectiveLimit=min отменены, design-code/safe zones/эталоны не меняются,
  layoutText/TEXT_OVERFLOW/retry сохраняются; S35-06/S35-20/AC-S35-14
  изменены и согласованы. После ревью — разработка → тест → deploy → ручной
  ретест. Код не менялся.
- 2026-12-19 14:05 старший `7eb447d3` упал без отчёта; в `review.md` нет
  секции ревью F-05/B2 (есть только предыдущие fix-01). Запущен свежий старший;
  статус `senior`. Код/design-code не менялись.
- 2026-12-19 14:08 второй старший `6bb52144` также упал без отчёта; секции
  ревью F-05/B2 в `review.md` нет (mtime 12:14, последняя — fix-01). По правилу
  два падения подряд — стоп. Статус `senior` → `await_user / конфликт выбора`:
  нужен выбор пользователя (третий старший / остановка / иной путь). Код и
  design-code не менялись; разработка не начиналась.
- 2026-12-19 14:12 пользователь выбрал третьего старшего. Статус `await_user /
  конфликт выбора` → `senior`; запущен третий старший на ревью F-05/B2.
  Разработка не начиналась.
- 2026-12-19 14:15 третий старший завершил ревью F-05/B2 v1.4 — **OK**,
  блокеров нет; новая секция в review.md. B2: maxChars 30/81/59/42 бюджет,
  pixelCap справочный; maxChars≤pixelCap/effectiveLimit=min отменены; промпт
  maxChars; layoutText/TEXT_OVERFLOW/retry; seed v5; design-code/safe zones/
  эталоны не меняются; S35-06/20/AC-S35-14 согласованы; F-01/F-04 вне.
  Статус `senior` → `dev`; запущен разработчик F-05/B2. Код f816815 пока
  содержит старые ограничения — ожидаемо до реализации.
- 2026-12-19 14:40 разработчик `269a5718` упал без отчёта, внеся частичный
  F-05/B2: prompt-composer, validation.ts, text-capacity.ts, composition,
  render-manifest, template-spec, seed-data/seed, тесты/fixtures, web
  template-composition. Изменения сохранены; commit/push нет. Запущен свежий
  разработчик на проверку/завершение и тесты; для B2 изменения
  text-capacity/validation (отмена maxChars≤pixelCap/effectiveLimit=min)
  необходимы; design-code/safe zones/эталоны/CTA-валидатор не менять.
- 2026-12-19 14:42 второй разработчик `9cafb372` также упал без отчёта;
  частичный F-05/B2 сохранён (26 файлов, изменены prompt/validation/
  text-capacity/seed/шаблоны/тесты/web). По правилу два падения подряд — стоп.
  Статус `dev` → `await_user / конфликт выбора`: нужен выбор пользователя
  (третий разработчик / остановка / иной путь). Commit/push и deploy не
  выполнялись; ручной тест блокирован.
- 2026-12-19 14:45 пользователь выбрал третьего разработчика. Статус
  `await_user / конфликт выбора` → `dev`; запущен третий разработчик на
  проверку/завершение F-05/B2 и тесты. Частичный патч сохранён; commit/push
  нет.
- 2026-12-19 15:25 третий разработчик завершил F-05/B2: maxChars 30/81/59/42
  seed v5; maxChars≤pixelCap/effectiveLimit=min отменены; промпт maxChars;
  layoutText/TEXT_OVERFLOW/retry; CTA/fix-01 сохранены; design-code/safe
  zones/эталоны/cta-policy не менялись. API unit 130/130, integration 64/64
  на чистой БД, root typecheck/lint 11/11, API build, web typecheck/lint;
  добавлен тест seed v5 поверх v4 и идемпотентности. Web build — spawn EPERM;
  live/DeepSeek/Chrome/owner-данные не проверялись; временная БД
  `reels_tester_b2` осталась. Статус `dev` → `test`; запущен тестировщик.
- 2026-12-19 15:38 тестировщик `f534aaa6` упал без отчёта; нового раздела
  F-05/B2 в `protocol.md` нет (mtime 12:52). Запущен свежий тестировщик;
  статус `test`. Код не менялся; commit/push/deploy нет.
- 2026-12-19 16:22 второй тестировщик `b2cd7a3f` также упал без отчёта;
  `protocol.md` не изменился (mtime 12:52). Два падения подряд — стоп.
  Статус `test` → `await_user / конфликт выбора`: нужен выбор пользователя
  (третий тестировщик / остановка / иной путь). Код не менялся; deploy нет.
- 2026-12-19 16:24 пользователь вручную перезапустил упавшего тестировщика
  `b2cd7a3f`; он снова `running`. Не запускаю нового; ждём его результат.
  Статус `await_user / конфликт выбора` → `test`; код/commit/push не менялись.
- 2026-12-19 16:45 тестировщик b2cd7a3f (после ручного перезапуска) завершил:
  7/7 локальных проверок pass; API unit 130/130, integration 64/64 на чистой
  БД, root typecheck/lint 11/11, web typecheck/lint. B2 подтверждён: seed v5,
  maxChars 30/81/59/42, v2–v4 не переписаны, maxChars≤pixelCap/effectiveLimit
  отменены, layoutText/TEXT_OVERFLOW/retry, design-code/safe zones/эталоны/
  cta-policy не изменены, fix-01 сохранён. Сценарии 0 pass / 0 fail / 2
  blocked (live). Статус `test` → `devops`; commit/push/deploy → ручной
  ретест F-05 на v5.
- 2026-12-19 17:10 DevOps: commit `376ad17` запушен и задеплоен; CI #20
  success, включая Deploy/Verify; APK #16 success. Production health 200,
  commit 376ad17, checks ok, worker online, web 200; deploy-лог: migrations +
  db:seed, deploy OK. Seed v5 (30/81/59/42) активирован по логу/коду/CI;
  production-БД выборка без owner недоступна. Статус `devops` → `await_user /
  правка сценариев по прогону`: нужен ручной ретест F-05 новым job на
  quote_micro/quote_card v5; при фактическом переполнении — stage/issues.
  F-01/F-04 вне.
- 2026-12-19 20:50 повторная жалоба «сайт недоступен»: production доступен
  напрямую (health 200, commit 376ad17, worker online, TCP 80/443 открыты;
  `reels-deploy current`=376ad17), но на машине снова ProxyEnable=1,
  ProxyServer=127.0.0.1:10809; через прокси CONNECT 200, TLS timeout. Причина
  та же — локальный прокси; нужно отключить/добавить reelsfactory.space в
  bypass. Сервер/DNS/сертификат исправны. Ждём выбора пользователя, менять
  системные настройки без разрешения не стал.
- 2026-12-19 21:05 ручной тест: видео сгенерировалось корректно; F-05/B2
  подтверждён live (video success). Новые замечания F-06…F-11:
  тема/контекст не на видео; убрать дисклеймер; video-фразы короче script и
  потерян вводный хук; перечисления не оформлены визуально; нужны фото/фоны
  с описаниями под настроение; создать шаблоны видео-мемов из Telegram-экспорта.
  Экспорт проанализирован: 2524 сообщения, 1021 медиа (801 mp4, 214 mov, 3 png,
  3 jpg), 937 подписей, 3.68 ГБ; это видео-мемы с описаниями, не фото-датасет;
  встроенного фото-датасета нет. Аналитику не передавал: сбор до окончания
  ручного теста; пользователь должен подтвердить финальность списка.
- 2026-12-19 21:25 пользователь подтвердил: **ручной тест закончен**. F-05/B2
  live успешен; накопленные F-01, F-04, F-06…F-11 (включая Telegram-экспорт и
  поиск датасетов) переданы аналитику одним пакетом. Статус `await_user` →
  `analyst`; analyst готовит разбор/приоритеты/варианты и выносит решения
  пользователю; код/commit не менялись.
- 2026-12-19 21:32 аналитик подготовил `fix-03.md`: F-01/F-07 — P0
  (приёмка/безопасность); F-04 — отдельный fix-04; F-06/F-08 + F-09
  (prompt-list) — fix-03; F-10/F-11 — новые data-эпики; F-01 отдельно.
  Вопросы: F-01 A/B/C; F-04 утвердить/отложить; F-06/F-08 prompt-only /
  слот/4 сцены / script-first; F-07 A/B/C/D; F-09 текст/design-list;
  F-10/F-11 A/B/C/D и права/куратор; пакетирование. Статус `analyst` →
  `await_user / требования`; решения за пользователем. Код/ТЗ не менялись.
- 2026-12-19 21:55 пользователь дал решения: F-01 — C (через F-10/F-11);
  F-04 — реализуем сейчас в рамках текущего фикса; F-06 — prompt/контент-правило
  без design-code/нового слота; F-07 — A (только видео/генерируемые тексты);
  F-08 — script-first slot generation + возможность выбрать сценарий при
  понравившейся идее и дать промпт модели на корректировку; F-09 — отдельный
  list-стиль/роль (design-code); F-10 — Russian Meme Dataset + COCO Captions
  выборочно; F-11 — A, права пока игнорировать, author-video брать из
  Telegram-канала и сводить 2 разных видео. Статус `await_user` → `analyst`:
  обновить requirements/TZ/scenarios/fix-03, оценить F-09 design-code,
  script-first/revision, F-04 в текущем пакете, F-10/F-11; вернуть гейт/вопросы.
  Код/commit не менялись.
- 2026-12-19 22:15 аналитик формализовал решения в requirements/TZ/scenarios
  v1.5 (черновик, `согласовано: нет`) и fix-03: F-01=C; F-04 в fix-03; F-06
  prompt; F-07=A (profile v3); F-08 script-first + выбор/ревизия; F-09
  design-code v2/list; F-10 Russian Meme Dataset + COCO; F-11 A, author-video
  из Telegram, права owner-risk. Пакет fix-03a content, 03b monitoring, 03c
  design, 03d data; предварительно 30–58 ч, новый объём сверх лимита 49 ч.
  Открыты F-08-2/3, F-11-2/3, F-09-2, F-10-2/3 и лимит/приоритеты. Статус
  `analyst` → `await_user / требования`; v1.5 требует нового гейта; код/seed/
  design-code не менялись.
- 2026-12-19 22:20 новый блокер F-12: job `8c39ecdd...`, trace `69791d67...`,
  quote_card v5; storyboard 3 попытки; quote>81, source_note>59, cta>42; идеи
  и сценарий готовы. Пользователь просит пересмотреть дизайн-код под длинные
  строки/уменьшение шрифта и спрашивает, почему модель игнорирует лимиты и
  нельзя ли задать maxLength в DeepSeek JSON-schema. Причина: B2-бюджеты
  81/59/42 тесны; maxChars проверяется до layoutText; DeepSeek json_object не
  strict schema; JSON-schema maxLength — валидация, не гарантия. Статус
  `await_user / требования` → `analyst`; F-12 передан аналитику, fix-03 v1.5
  вопросы остаются. Код/design-code не менялись.
- 2026-12-19 22:40: F-14 (AI-помощник AI_PROVIDER_ERROR, trace `f5788e0e...`;
  assistant скрывает provider_status) и F-15 (объединить assistant и RAG-чат в
  один агентский чат: search-document/RAG по умолчанию, citations, fallback
  «без документов», вложения, генерация видео из чата) переданы аналитику.
  Assistant уже имеет knowledge.search/templates/jobs.create, но отдельный
  RAG-чат и MCP search-document отсутствуют; это смена S2-архитектуры/новый
  объём. Статус `analyst`; fix-03/F-12/F-14/F-15 вместе; код не менялся.
- 2026-12-19 22:45: F-16 — упростить шкалы (оставить температуру, юмор,
  жёсткость, формальность; убрать тон/серьёзность/длину) и ввести один
  пользовательский опросник (юмор/примеры/комики/мемы, жёсткость, формальность,
  открытые ответы) для генерации персональных промптов. Это меняет профиль/
  онбординг/промпт-слой; аналитику вместе с F-12/F-14/F-15. Код не менялся.
- 2026-12-19 22:50 F-16 уточнён: анкета генерирует не дефолты, а
  пользовательские варианты промптов для юмора (лёгкий/средний/сильный),
  жёсткости (умеренно/жёстко) и формальности; шкала выбирает вариант. Примеры
  шуток опционально, комики/шоу/мемы — выбор + свободный ввод; отдельного
  свободного раздела нет; формальность объяснять примерами. Открыто: 3 уровня
  vs 0–5, LLM vs composer, профиль/per-user, хранение/версии, safety,
  per-user style layer. Передано аналитику; код не менялся.
- 2026-12-19 23:00 F-17: владелец просит скрыть из UI избыточный блок
  «Профиль: Психология» (`ProfilePanel`: только просмотр, язык, аудитория, CTA,
  дисклеймер, темы, запрещённые темы, активные версии промптов). Данные/API
  сохранить; это UI-правка, требует аналитика. Передано аналитику вместе с
  F-12/F-14/F-15/F-16; код не менялся.
- 2026-12-19 23:05 владелец: превышение временных затрат принимается, это не
  блокер; лимит 49 ч не является гейтом. Аналитик ведет `TIME.md` и сообщает
  **остаток** часов, а не общий объем/лимит. В `TIME.md` зафиксированы открытые
  пакеты fix-03 (30–58 ч, требует пересчета) и F-12/F-14/F-15/F-16/F-17
  (оценка аналитиком); обновлять после каждого шага. Правило внесено в
  `AGENTS.md`. Код не менялся.
- 2026-12-19 23:10 аналитик свел F-12/F-14/F-15/F-16/F-17 в v1.5;
  TIME.md пересчитан: **осталось 61–117 ч** (fix-03 34–66; F-14 2–4;
  F-15 16–30; F-16 8–16; F-17 0.5–1; лимит 49 ч не гейт). v1.5 —
  `согласовано: нет`; нужны Ответы F-08-2/3, F-11-2/3, F-12-1…5,
  F-14, F-15, F-16-1…8, F-17. Статус `analyst` → `await_user / требования`;
  затем гейт → senior → разработка. Код/seed/design-code не менялись.
- 2026-12-19 23:15 пользователь подтвердил **«по рекомендациям»** по
  F-08-2/3, F-11-2/3, F-12/F-09, F-14, F-15, F-16, F-17, F-09/F-10.
  Аналитик фиксирует в v1.5/TZ/requirements/scenarios/TIME, затем новый гейт
  «Сценарии: согласованы» (v1.5) → senior → разработка. Остаток 61–117 ч;
  лимит не гейт. Код/seed/design-code не менялись.
- 2026-12-19 23:20 аналитик не прислал финальное сообщение (упал), но v1.5
  обновлён: requirements v1.5 — согласовано: да; TZ/scenarios v1.5 —
  согласовано: нет; fix-03/TIME/планы fix-15/fix-16 обновлены. Решения «по
  рекомендациям» зафиксированы; остаток 61–117 ч. Статус `analyst` →
  `await_user / сценарии`: нужен гейт «Сценарии: согласованы» v1.5. Код/
  design-code/seed не менялись.
- 2026-12-19 23:25 пользователь дал блок **«Сценарии: согласованы»** по
  v1.5. Аналитик фиксирует гейт в requirements/TZ/scenarios v1.5 и возвращает
  `senior`; затем старший → разработка. Остаток 61–117 ч; лимит не гейт.
  Код/design-code/seed не менялись.
- 2026-12-19 23:30 аналитик зафиксировал гейт «Сценарии: согласованы» v1.5;
  requirements/TZ/scenarios v1.5 — согласовано: да. Решения «по рекомендациям»
  внесены; остаток 61–117 ч. Статус `analyst` → `senior`; запущено ревью v1.5
  (F-09/F-12/F-14/F-15/F-16/F-17, fix-03). Код/design-code/seed/commit не
  менялись.
- 2026-12-19 23:35 старший завершил ревью v1.5 — **НЕ OK**, блокеры
  B-S35-v1.5-1…6: сценарии без «Реплика пользователя»; design-code v2 не
  интегрирован в нормативное ТЗ/AC; F-08 противоречит AI-storyboard;
  owner_risk vs rights_confirmed; F-15/F-16/F-17/architecture/план/AGENTS не
  синхронизированы; «maxChars по фактической раскладке» vs B2. Разработку не
  начинать. Единственная продуктовая развилка: F-09/F-12 source/caption —
  A отдельные сцены или B отдельные зоны в одной сцене. Остальное —
  синхронизация аналитиком. Статус `senior` → `await_user / конфликт выбора`;
  после ответа — правки → новый гейт → повторное ревью → dev. Остаток
  61–117 ч; лимит не гейт.
- 2026-12-19 23:40 пользователь выбрал **B** по F-09/F-12: source/caption —
  отдельные зоны в одной сцене (не отдельные сцены). Аналитик снимает
  B-S35-v1.5-1…6 и синхронизирует requirements/TZ/scenarios/architecture/
  fix-03/fix-15/fix-16/план/AGENTS; проверить вместимость/координаты B и
  безопасные зоны, при невозможности — вернуть вопрос. Затем новый гейт
  сценариев v1.5 → повторное ревью senior → dev. Код/design-code/seed не
  менялись; остаток 61–117 ч.
- 2026-12-20 00:10 аналитик снял B-S35-v1.5-1…6 и зафиксировал B:
  source/caption — две зоны в одной сцене; design-code v2 в ТЗ/AC; F-08
  2 slot-ready варианта/backend mapping без LLM-storyboard; F-11 owner_risk/
  2 клипа/только cut; F-15/F-16/F-17 в ТЗ/architecture ADR-024; план/AGENTS
  синхронизированы. Требования/ТЗ/сценарии v1.5 — согласовано: нет; нужен
  новый гейт «Сценарии: согласованы», затем повторное ревью senior. Код/
  design-code/seed не менялись; остаток 61–117 ч.
- 2026-12-20 00:15 пользователь дал блок **«Сценарии: согласованы»** по v1.5
  после правок B-S35-v1.5. Аналитик фиксирует гейт в requirements/TZ/scenarios
  v1.5 и возвращает senior; затем повторное ревью старшего. Код/design-code/
  seed не менялись; остаток 61–117 ч.
- 2026-12-20 00:20 аналитик не прислал финальное сообщение (квота/падение), но
  гейт v1.5 зафиксирован: requirements/TZ/scenarios — согласовано: да
  (2026-12-20 00:15); AGENTS/планы синхронизированы. Статус `analyst` →
  `senior`; запущено повторное ревью старшего v1.5 после B-S35-v1.5-1…6.
  Код/design-code/seed не менялись; остаток 61–117 ч.
- 2026-12-20 00:25 повторное ревью v1.5 (16a3b277) — **НЕ OK**:
  B-S35-v1.5-1…6 сняты не полностью (старые «согласовано: нет»/ограничения
  в TZ/scenarios/плане/architecture/fix-15/16/TIME; design-code.v2 vs v1;
  F-08 AI-storyboard; F-11 формулировка; F-15/F-16 противоречия; plan/legacy).
  Разработку не начинать. Нужны подтверждения: F-11 один author_video + один
  meme; F-15 кто прикладывает/правило knowledge.search/старые RAG-треды;
  F-16 LLM+предпросмотр vs гибрид, assistant в style layer. Остальное —
  синхронизация аналитиком. Статус `senior` → `await_user / конфликт выбора`;
  после подтверждений — правки → новый гейт → повторное ревью → dev. Остаток
  61–117 ч; лимит не гейт.
- 2026-12-20 00:32 пользователь подтвердил: F-11 — один author_video + один
  meme; F-15 — вложения только owner, поиск по содержательным/библиотечным
  вопросам всегда (служебные без поиска, модель может вызвать, fallback),
  старые RAG-треды **удалить**; F-16 — LLM-варианты + предпросмотр/правка,
  финальный промпт собирает composer, style layer для idea/script/storyboard
  и чата assistant, не для RAG-цитат. Аналитик досинхронизирует v1.5/
  architecture/планы/AGENTS по остаточным B-S35-v1.5-1…6, затем новый гейт
  сценариев (если требуется) → повторное ревью → dev. Код не менялся.
- 2026-12-20 00:40 аналитик снова упал без финала на досинхронизации v1.5
  (requirements/TZ/scenarios/fix-15/fix-16 обновлены частично, 00:36; TZ
  сохраняет старые «согласовано: нет», design_code_version v1, plan/legacy,
  F-15/F-16 остатки). Два падения подряд — стоп. Статус `analyst` →
  `await_user / конфликт выбора`: нужен выбор (дописать синхронизацию
  диспетчером по уже принятым решениям / свежий аналитик / остановка).
  Код/design-code/seed не менялись; остаток 61–117 ч.
- 2026-12-20 00:42 пользователь выбрал свежего аналитика; запущен на
  завершение досинхронизации v1.5 по B-S35-v1.5-1…6 с уже принятыми
  решениями (F-11 один author_video + один meme; F-15 owner-only/search/
  удалить старые RAG-треды; F-16 LLM+предпросмотр/composer, style layer для
  видео и чата assistant, не RAG). Код не менялся.
- 2026-12-20 00:50 свежий аналитик (31e1057a) завершил финальную
  досинхронизацию v1.5: старые противоречия/legacy/LLM-storyboard/«или гибрид»
  убраны; requirements v1.5 — согласовано: да (00:15); TZ/scenarios v1.5 —
  согласовано: нет, нужен новый гейт. Причина: сценарное содержание изменено
  (S35-34 критерий по MVP, S35-28 20–50, S35-29 один author_video + один meme).
  Статус `analyst` → `await_user / сценарии`; остаток 61–117 ч; лимит не гейт;
  код/design-code/seed не менялись.
- 2026-12-20 01:30 старший завершил финальное ревью v1.5 — **OK**, блокеров
  нет; B-4/B-6 закрыты. Статус `senior` → `dev`; первый пакет — **fix-03a**
  (F-04 мониторинг + F-06/F-07). В пакет не включать F-08/F-09/F-12/F-10/
  F-11/F-01 C/F-14…F-17; F-04 без секретов/ПД/промптов; F-06 тема/контекст/
  хук; F-07 дисклеймер только из видео/генерируемых текстов, safety не
  ослаблять; design-code.v2/seed v6 — отдельные пакеты. Код не менялся;
  остаток 61–117 ч.
- 2026-12-20 01:48 разработчик caa52807 упал без отчёта, внеся частичный
  fix-03a: prompt-composer, monitoring dto/service, monitoring-diagnostics,
  MonitoringPanel, seed-data (F-07), tests/API-client/OpenAPI. Изменения
  сохранены; commit/push нет. Запущен свежий разработчик на проверку/
  завершение и тесты; design-code/seed v6/F-08+ не менять.
- 2026-12-20 00:55 пользователь дал блок **«Сценарии: согласованы»** по v1.5
  после досинхронизации. Аналитик фиксирует гейт и возвращает senior; затем
  повторное ревью старшего. Код/design-code/seed не менялись.
- 2026-12-20 01:00 аналитик 31e1057a зафиксировал гейт v1.5 (00:55) во всех
  документах/планах/architecture/AGENTS; старые «согласовано: нет»/«новый гейт»
  убраны. Статус `analyst` → `senior`; запущено повторное ревью старшего v1.5.
  Остаток 61–117 ч; лимит не гейт; код/design-code/seed не менялись.
- 2026-12-20 01:05 финальное ревью v1.5 (6696d5d1) — снова не OK:
  B-S35-v1.5-4 (в TZ §1.7/§7.2/AC-S35-03, requirements §14.5/14.6, S35-07/08
  остались проверки прав без исключения owner_risk) и B-S35-v1.5-6 (порядок
  пакетов в sprint-03.5 §9 vs fix-03 §1; F-12-3/F-08-2/3 история). Остальные
  B закрыты. Нужны подтверждения пользователя: F-11 owner_risk как общее
  исключение из проверок прав без rights_confirmed=true; действующий порядок
  §9 (fix-03a F-04+F-06/F-07; 03b F-08; 03c F-09/F-12; 03d F-10/F-11/F-01;
  затем F-14→F-15→F-16→F-17), §1 fix-03/F-12-3/F-08-2/3 — история. Статус
  `senior` → `await_user / конфликт выбора`; затем правки → новый гейт →
  повторное ревью → dev. Остаток 61–117 ч; лимит не гейт.
- 2026-12-20 01:10 пользователь подтвердил: F-11 owner_risk — общее
  исключение из проверок прав (без rights_confirmed=true, с аудитом); порядок
  §9 плана (fix-03a F-04+F-06/F-07; 03b F-08; 03c F-09/F-12; 03d F-10/F-11/
  F-01 C; затем F-14→F-15→F-16→F-17); §1 fix-03, F-12-3, F-08-2/3 — история.
  Аналитик правит docs; S35-07/08 меняются → новый гейт сценариев → повторное
  ревью → dev. Код не менялся.
- 2026-12-20 01:10 аналитик 31e1057a исправил B-S35-v1.5-4/-6:
  owner_risk — общее исключение из проверок прав; порядок пакетов §9
  синхронизирован; §1 fix-03/F-12-3/F-08-2/3 помечены историей. S35-07/08
  изменены → нужен новый гейт сценариев v1.5. Статус `analyst` →
  `await_user / сценарии`; затем повторное ревью старшего → dev с fix-03a.
  Код/design-code/seed не менялись; остаток 61–117 ч.
- 2026-12-20 01:15 пользователь дал блок **«Сценарии: согласованы»** по v1.5
  после правок S35-07/08. Аналитик фиксирует гейт и возвращает senior; затем
  повторное ревью. Код/design-code/seed не менялись.
- 2026-12-20 01:20 аналитик зафиксировал гейт v1.5 (01:15) во всех действующих
  документах; old-маркеры убраны. Статус `analyst` → `senior`; запущено
  финальное ревью старшего v1.5 после S35-07/08. Остаток 61–117 ч; лимит не
  гейт; код/design-code/seed не менялись.
- 2026-12-20 01:30 финальное ревью v1.5 — OK; статус `senior` → `dev`;
  первый пакет fix-03a (F-04 + F-06/F-07). Разработчик caa52807 упал, оставив
  частичный патч; свежий 4afbc354 завершил fix-03a. API unit 137/137,
  integration 66/66, root typecheck/lint 11/11, web typecheck/lint; F-04/F-06/
  F-07 A; live/браузер не проверялись; commit/push нет. Статус `dev` → `test`;
  запущен тестировщик 39640905. Остаток 61–117 ч; лимит не гейт.
- 2026-12-20 02:20 тестировщик 39640905 завершил fix-03a: 8/8 локальных
  проверок pass (API unit 137/137, integration 66/66 на чистой БД, root
  typecheck/lint 11/11, web typecheck/lint, contract-drift, OpenAPI/api-client);
  F-04/F-06/F-07 подтверждены; live 0 pass / 0 fail / 3 blocked. Дефектов
  fix-03a нет. Статус `test` → `devops`; commit/push/deploy → ручной ретест.
  Остаток 61–117 ч; лимит не гейт.
- 2026-12-20 02:30 пользователь: не ждать результата deploy fix-03a, начинать
  следующий пакет; при падении deploy решить в следующей выкатке/фиксе.
  fix-03a закоммичен `20565fa`; рабочее дерево чистое; deploy продолжается.
  Статус `devops` → `dev`; запущен разработчик fix-03b (F-08: 2 варианта/
  выбор/ревизия/slot-ready/backend mapping/awaiting_script/API/UI). Design-code/
  шаблоны в fix-03b не меняются; отдельное подтверждение дизайн-кода
  потребуется в fix-03c, шаблонов/медиа — в fix-03d. Код fix-03a не менять.
- 2026-12-20 02:35 пользователь разрешил **полное делегирование design-code/
  эталонов/шаблонов/медиа** на ночной прогон: их можно выкатывать без
  отдельного визуального подтверждения; визуальный риск принят владельцем.
  Остальные продуктовые развилки и safety-гейты сохраняются. fix-03b (F-08)
  продолжается; ночью можно идти по плану fix-03b → fix-03c → fix-03d → F-14…
  в пределах остатка. Код fix-03a/20565fa не менять.
- 2026-12-20 02:35 DevOps: fix-03a задеплоен `20565fa`; CI #21 success, APK
  #17 success; production health 200, commit 20565fa, worker online, profile v3
  seed OK (прямая проверка БД/owner API недоступна); ручной ретест F-04/F-06/
  F-07 остаётся. Инцидент: GitHub OAuth-токен один раз попал в локальный
  вывод инструмента (не в файлы/репозиторий/коммит); рекомендуется отозвать/
  перевыпустить credential. Остаток 61–117 ч (fix-03a закрыт, пересчет
  аналитиком); лимит не гейт.
- 2026-12-20 02:40 пользователь принял риск по GitHub OAuth-токену: **не
  отзывать**, ночной прогон продолжается. Риск зафиксирован; в файлы/репозиторий
  токен не записывать и не повторять. Ночной режим/full delegation сохраняются.
- 2026-12-20 02:40 разработчик c7f6324c упал, оставив частичный fix-03b:
  script variants schema v2/v3, migration 0007, schema/contracts, prompt-composer,
  validation, fake LLM, job.pipeline. Изменения сохранены; commit/push нет.
  Запущен свежий разработчик на завершение F-08; F-09/F-12 и остальные пакеты
  не входят.
- 2026-12-20 02:45 пользователь: при падении субагента не выводить решение
  пользователю после 2 неудач; автоматически перезапускать до 10 попыток
  подряд, только после 10-й — сообщать. Правило внесено в `AGENTS.md` и
  `learn/contour.md`. Текущий fix-03b (попытка 2) продолжается; ночной режим
  сохраняется.
- 2026-12-20 02:50 владелец: в fix-03d (F-10/F-11/F-01 C) выбирать примеры
  разных оттенков — грустные, весёлые, жёсткие, милые, официальные,
  фамильярные; по фото и мемам аналогично; теги mood/tone, избегать
  однотонного набора; фильтры/лицензии/owner_risk сохраняются. Записан
  `fix-03d-curation.md`; fix-03b продолжается.
- 2026-12-20 02:50 разработчик 3729615c (попытка 2) упал; частичный fix-03b
  расширен: job DTO/controller/service, API выбора/ревизии, миграция/schema.
  Изменения сохранены; commit/push нет. Запущена попытка 3; по правилу до
  10 попыток без вывода пользователю. fix-03a/20565fa не менять.
- 2026-12-20 02:55 попытка 3 (0a0dd0c7) упала; частичный fix-03b дополнен
  web/mobile JobScreen, форматами/статусами, тестами/OpenAPI/API-client.
  Изменения сохранены; commit/push нет. Запущена попытка 4; до 10 попыток
  пользователю не выводить.
- 2026-12-20 03:35 попытка 4 (a8cc78a0) завершила fix-03b (F-08): 2 slot-ready
  варианта, выбор/ревизия новой версией/лимит 3/idempotency, API, web/mobile
  статусы, backend mapping, без LLM-storyboard; миграция 0007/схемы v2/v3;
  старые integration-тесты переведены на script-first; OpenAPI/api-client
  стабильны. API unit 140/140, integration 67/67, root typecheck/lint 11/11,
  web/mobile typecheck/lint, api-client 12/12. Live/браузер/Android/production
  не проверялись; mobile selection UI не входил; commit/push нет. Статус `dev`
  → `test`; запущен тестировщик.
- 2026-12-20 03:50 тестировщик fix-03b: 13/14 pass, 1 fail — краевой дефект
  идемпотентности: revise (201, ключ K) → select этого варианта (202) → повтор
  revise с K даёт 409 вместо replay 201; `selectScript` перезаписывает
  idempotency_key/request_hash строки job_script_variants (jobs.service.ts
  ~610–619). Остальные проверки 67 integration/140 unit/typecheck/lint зелёные;
  live/S35-22 blocked. Статус `test` → `dev`: разработчик исправляет раздельное
  хранение ключей выбора/ревизии + тест; затем повторный тест/DevOps.
  F-09+ не входят; commit/push нет.
- 2026-12-20 04:00 разработчик 755e6f95 исправил дефект: ключи/хеши выбора
  вынесены в отдельные nullable-колонки job_script_variants.selection_*;
  idempotency_key/request_hash — только ревизия; replay revise после select
  даёт 201, реальные конфликты 409; миграция 0008 аддитивная (0007 не тронута),
  regression-тест добавлен. API unit 140/140, integration 68/68, worker-
  redelivery 1/1, root typecheck/lint 11/11, web/mobile typecheck/lint, API
  build; live/браузер/Android/production не проверялись; commit/push нет.
  Статус `dev` → `test`; запущен повторный тестировщик.
- 2026-12-20 04:10 повторный тестировщик aeb93e99: 16/16 pass; edge-case
  идемпотентности закрыт (revise→select→replay 201, конфликты 409); API unit
  140/140, integration 68/68, worker-redelivery 1/1, root typecheck/lint
  11/11, web/mobile typecheck/lint, api-client 12/12, contract-drift; миграции
  0007/0008 применимы/идемпотентны. Live/браузер/Android/production blocked.
  Статус `test` → `devops`; commit/push/deploy fix-03b → fix-03c. Остаток
  61–117 ч; лимит не гейт.
- 2026-12-20 04:30 DevOps: fix-03b задеплоен `64f24de`; CI #22 success, APK
  #18 success; production health 200, commit 64f24de, migrations 0007/0008+
  seed, worker online; web 200; прямой БД/owner access недоступен. Нужен ручной
  ретест F-08. Статус `devops` → `dev`; запущен разработчик fix-03c
  (F-09/F-12 design-code.v2, полное делегирование владельца). Остаток 61–117 ч;
  лимит не гейт; ручной ретест F-04/F-06/F-07/F-08 — на утро.
- 2026-12-20 04:40 разработчик 8d60f47b (fix-03c, попытка 1) упал без
  отчёта; частичный патч: design-code.ts, text-capacity, composition/manifest/
  template-spec, seed v6/seed, Remotion SceneRenderer/props/render, reference
  fixtures/tests, web TemplateVersionEditor, документы/эталоны. Изменения
  сохранены; commit/push нет. Запущена попытка 2; по правилу до 10 попыток.
  fix-03a/03b не менять; visual delegation сохраняется.
- 2026-12-20 04:55 попытка 2 (b951c123) упала; частичный fix-03c дополнен
  `.github/workflows/ci-cd.yml`, `s35-v2-pipeline.test.ts`, seed/tests/Remotion.
  Изменения сохранены; commit/push нет. Запущена попытка 3; до 10 попыток
  пользователю не выводить.
- 2026-12-20 06:40 DevOps: fix-03c задеплоен `ce4974e`; CI #23 success, APK
  #19 success; production health 200, commit ce4974e, migrations/seed, worker
  online, web 200, bundle design-code.v2. Остаётся gap 3 PNG (Chrome EPERM)
  и ручной ретест F-09/F-12 (и F-04/F-06/F-07/F-08). fix-03d в работе;
  некоммиченные docs аналитика/DevOps — в следующий docs-коммит.
- 2026-12-20 06:40 разработчик fix-03d (6ea66200, попытка 1) упал без кода;
  в дереве только docs. Запущена попытка 2: минимальная курируемая выборка
  (Telegram 10–20, Russian Meme Dataset/COCO выборочно) и реализация F-10/
  F-11/F-01 C; если данные/лицензии/сеть блокируют — сообщить точный блокер.
  До 10 попыток пользователю не выводить.
- 2026-12-20 07:55 разработчик ee0c1903 (fix-03d наблюдения) исправил:
  PATCH 409 TEMPLATE_MEDIA_RIGHTS_CONFLICT при взаимоисключающих
  owner_risk/rights_confirmed + аудит; media-gate OR; статические «4 типов»
  убраны; 2-й фото-«жёсткие» через тег COCO 465675 (37 ассетов); Seed
  отклоняет оба=true; OpenAPI/api-client обновлены. API unit 149/149,
  integration 70/70, root/web/mobile typecheck/lint, Remotion unit 30/30,
  api-client 13/13; Chrome test:render EPERM. Статус `dev` → `test`; запущен
  повторный тестировщик. Commit/push нет.
- 2026-12-20 08:05 повторный тестировщик ba1e6bb2: 12/12 pass; API unit
  149/149, integration 70/70, root/web/mobile typecheck/lint, Remotion unit
  30/30, api-client 13/13, build API; migration 0009 ×2, seed twice
  (37 media/25 audit/7 templates/5 active/14 versions/0 both flags); 13/13
  Telegram 9:16/H.264/no audio; owner_risk conflicts 409+audit; 2 hard photos;
  6 tones; F-01 C 5 active/4 types. Наблюдение: две статические подписи
  «4 типов»/legacy в TemplateMediaLibrary/TemplatePicker (не блокер). Live/
  Chrome/S3 blocked. Статус `test` → `devops`; commit/push/deploy → F-14.
  Остаток 61–117 ч; лимит не гейт.
- 2026-12-20 07:15 разработчик 88022cfe (fix-03d) реализовал: 37 ассетов —
  12 COCO-фото, 12 мемов Russian Meme Dataset, 13 Telegram (3 author_video +
  10 meme); 6 оттенков; manifest с описанием/источником/attribution/
  лицензиями/фильтрами; F-10 COCO CC BY 2.0/rights_confirmed, Russian Meme
  Dataset owner_risk; F-11 owner_risk/2 разных клипа/cut; API/DB owner_risk/
  audit; seed 4 типов = 5 активных шаблонов; UI; tests. API unit 149/149,
  integration 70/70, root typecheck/lint 11/11, Remotion unit 30/30; seed
  идемпотентен; memory-storage 37 objects. Production S3/HTTP slow/Chrome/
  visual blocked. Commit/push нет. Статус `dev` → `test`; запущен тестировщик.
- 2026-12-20 09:10 разработчик 0a923822 (F-14, попытка 2) завершил:
  assistant provider_code/type/status/details, безопасные события/API/UI/
  monitoring, tool-name alias `templates.find`→`templates_find` (DeepSeek
  формат), без allowlist/8 tools/pending/safety изменений. API unit 157/157,
  integration 73/73, root/web/mobile typecheck/lint 11/11, api-client 13/13;
  Chrome EPERM; live/DeepSeek/VPS не проверялись. commit/push нет. Статус
  `dev` → `test`; запущен тестировщик. VPS 155.212.183.163 всё ещё недоступен
  (TCP 22/80/443 timeout), deploy c25b6d6 и F-14 ждут VPS.
- 2026-12-20 09:20 тестировщик f72e758a: F-14 pass (API unit 157/157,
  integration 73/73, root/web/mobile typecheck/lint, api-client 13/13,
  Remotion unit 30/30); безопасные provider details/alias подтверждены;
  live/DeepSeek/VPS blocked. VPS всё ещё TCP 22/80/443 timeout / HTTPS
  timeout. Статус `test` → `devops`: commit/push F-14; deploy c25b6d6 и F-14
  только после восстановления VPS. F-15+ после коммита; вопросы пользователю
  по VPS остаются.
- 2026-12-20 09:40 DevOps: F-14 закоммичен/запушен `0dcad61`; CI #25
  verify/build success, Deploy production failed (VPS SSH no route), APK #21
  success. c25b6d6 (fix-03d) и F-14 не задеплоены; VPS 155.212.183.163
  по-прежнему TCP 22/80/443 timeout/HTTPS timeout. Нужно проверить VPS в
  консоли провайдера; после восстановления rerun job/workflow_dispatch deploy
  0dcad61 (включает c25b6d6+F-14). Статус `devops` → `dev`; запущен F-15
  (единый чат assistant+RAG) независимо от VPS. Остаток 61–117 ч; лимит не гейт.
- 2026-12-20 09:45 разработчик F-15 (71137fab) упал; частично изменён
  contracts/index.ts (19 строк), секретов/коммитов нет. Запущена попытка 2.
  VPS всё ещё недоступен (TCP 22/80/443 timeout); deploy 0dcad61 (c25b6d6+
  F-14) ждёт VPS. До 10 попыток пользователю по падению не выводить.
- 2026-12-20 09:55 попытка 2 (1791800c) упала; частичный F-15 расширен:
  assistant intent/dto/service/tool-registry, migration 0010, удаление RagChat/
  rag-chat, web/mobile Assistant, citations/tests. Изменения сохранены;
  commit/push нет. Запущена попытка 3; VPS ещё недоступен.
- 2026-12-20 10:05 попытка 3 (731e7884) упала; диспетчер проверил код:
  contracts build нужен (dist stale), после сборки API unit **163/163**;
  integration **65/73** — 8 fail; rag-citations 2 fail из-за удалённого
  POST /v1/knowledge/chat; остальные старые RAG-тесты требуют перевода на
  единый чат/удаления. Запущена попытка 4 с этой диагностикой. VPS всё ещё
  недоступен; deploy 0dcad61 ждёт VPS.

## 2026-12-20 16:50 владелец отменил F-19 (3 идеи)
F-19 не реализовывать и не катить: 3 идеи избыточны. Код/тесты/доки F-19
удалены из рабочего дерева (idea.v1 снова 1–3, default AI_MAX_OUTPUT_TOKENS
2000); stash F-19 удалён; F-20/F-17/F-15/F-18 остаются в production 5877006.
F-19 3–6 ч исключён из остатка; F-16 (шкалы/анкета) — следующий пакет.
См. amendments/2026-12-20-f19-canceled.md.
