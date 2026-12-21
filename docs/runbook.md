# Runbook эксплуатации — Sprint 1 (Day 31), Sprint 2 (Day 32), Sprint 3 (Day 33), Sprint 3.5 (Remotion) и Sprint 4 (Day 34)

Дата: 2026-12-15. Обновлено: 2026-12-17 (Sprint 2: MinIO/S3, embeddings,
fake-режимы CI, секрет-скан, backlog Day 31); 2026-12-18 (Sprint 3: Prometheus +
Grafana + отдельный observer, Telegram-отчёты/алерты, retention, намеренная поломка;
S2-amendment: production embeddings — локальная ONNX e5-base/768, OpenAI embeddings
не используются, `OPENAI_API_KEY` для них не требуется; ffmpeg/ffprobe и модель
e5-base/768 упакованы в API/worker-образ; Sprint 3.5: Remotion-бандл 4 композиций,
Chrome Headless Shell и шрифты с кириллицей в worker-образе, замер 30-с ролика —
§20). Статус: инфраструктура S3 и S3.5 подготовлена статически; **production-деплой
S3/S3.5, сборка образа с Remotion и CI в этом заходе не выполнялись** — deploy отложен
до тестировщика и прямой команды пользователя; значения VPS `.env` не читались и не
печатались. Для сборки API-образа нужны заполненные пины модели
`infra/model/e5-base.lock` (см. §13). 2026-12-20: добавлены §21 (Media-RAG: деплой/env/
seed/импорт/замер) и §22 (инцидент MinIO 507/заполненный корневой диск, второй диск 80G).
2026-12-21: добавлен §23 (Sprint 4/Day 34: роутинг моделей, кэш, лимиты, таймаут очереди).

Полная версия с точными командами и разбором рисков:
[infra/RUNBOOK.md](../infra/RUNBOOK.md). Документ ниже — краткий рабочий контур.

Основа: `learn/final-project/tz.md` v1.2, `scenarios.md` v1.2,
`learn/final-project/tz-sprint-02.md` v1.0, `scenarios-sprint-02.md` v1.0,
`tz-sprint-03.md` v1.0, `scenarios-sprint-03.md` v1.0,
`learn/final-project/amendments/2026-12-18-rag-e5-base.md`,
`docs/architecture.md` §21, `learn/roles/devops.md`.

## 1. Контур

| Компонент | Назначение | Публичный доступ |
|---|---|---|
| `api` | NestJS/Fastify API, `/health/*`, assistant/RAG endpoints S2 | только через Caddy по `/api/*` |
| `worker` | pg-boss, AI-стадии, RAG-индексация, heartbeat; Remotion-рендер 4 типов (S3.5) | нет |
| `postgres` | PostgreSQL 16 + pgvector, очередь, события, RAG-таблицы | нет |
| `minio` | приватный S3/MinIO для RAG-файлов (S2) и S3-медиа (S3) | нет; только внутренняя сеть |
| `prometheus` | сбор `/metrics` API/worker/observer, TSDB 30 дней (S3) | нет; порт не публикуется |
| `grafana` | dashboard/datasource как код, owner-only (S3) | только `https://<домен>/monitoring/` через Caddy + вход Grafana |
| `observer` | отдельный сервис на worker-образе: read-only monitoring API, отчёт по расписанию, алерты, Telegram | нет; только внутренняя сеть |
| `caddy` | TLS, web-статика, `/api/*` → `api:3000`, `/monitoring/*` → Grafana | 80/443 TCP |

- Sprint 1/2-контур `api`/`worker`/`postgres`/`minio`/`caddy` сохранён. Redis,
  Alertmanager, ClickHouse, внешние SaaS, автопубликация, второй профиль не
  добавляются. S3 добавляет `prometheus`, `grafana`, `observer` (отдельный процесс,
  не модуль worker) и volumes `prometheus_data`/`grafana_data`.
- `observer` — тот же worker-образ с командой `start:observer` (см. §13). Он **не**
  получает `LLM_API_KEY`/`OPENAI_API_KEY`/S3-секреты и бизнес-`DATABASE_URL`: только
  `OBSERVER_DATABASE_URL` (роль pg-boss-очереди `reels-observer`), monitoring-токены
  и Telegram-переменные.
- MinIO не публикует порт и не проксируется Caddy. API отдаёт файл только после
  аутентификации и проверки профиля/прав; Caddy проксирует только `/api/*` и SPA.
- Caddy `request_body` увеличен до 25MB: API-лимит `RAG_MAX_FILE_BYTES` по умолчанию
  20 MiB, остальное — запас на multipart. При повышении лимита API поднять и Caddy.
- Bucket (`S3_BUCKET`, по умолчанию `reels-rag`) создаётся идемпотентным init-шагом
  deploy-агента: без публичной политики; используется внутренний адрес
  `S3_ENDPOINT=http://minio:9000`.
- Web использует same-origin base `/api`; `Dockerfile.web` принимает
  `VITE_API_BASE_URL` (по умолчанию `/api`).
- Образы GHCR: `ghcr.io/<owner>/<repo>-api` и `-web`, теги `<full-sha>` и `main`;
  деплой — только по `<full-sha>`. MinIO и one-shot bucket-init — публичные
  закреплённые образы, не GHCR-образы приложения.
- Compose, Dockerfile, Caddyfile, bootstrap/deploy/backup/watchdog, systemd,
  секрет-скан и workflows лежат в `infra/` и `.github/workflows/`.

## 2. Что нужно до деплоя

| Что | Куда |
|---|---|
| VPS x86_64 (Ubuntu 22.04/24.04 или Debian 12); для S2 целевой — 4 vCPU / 8 GB / 120+ GB, образы linux/amd64 | — |
| Домен, DNS A на IPv4 VPS, открытые у провайдера SSH/80/443 | DNS/провайдер |
| Deploy SSH-ключ: публичный — в bootstrap, приватный — в GitHub | GitHub `production` |
| `known_hosts` с проверенным fingerprint | GitHub `production` |
| GHCR read-токен (если пакеты приватные) | VPS, root-only |
| AI-ключ DeepSeek (`LLM_API_KEY`) | только VPS `/opt/reels-factory/.env` |
| Локальная ONNX-модель `intfloat/multilingual-e5-base` 768 (S2-amendment; история S2 — `OPENAI_API_KEY` для OpenAI embeddings) | в образе API/worker (build-артефакт из `infra/model/e5-base.lock`: pinned revision + проверка SHA-256); `OPENAI_API_KEY` для эмбеддингов не требуется и не используется |
| `ffmpeg`/`ffprobe` | уже в API/worker-образе (S3); локальный рендер без платных API |
| `GRAFANA_ADMIN_USER`, `GRAFANA_ADMIN_PASSWORD`, `GRAFANA_ROOT_URL` | `GRAFANA_ROOT_URL=https://<домен>/monitoring/`; пароль — только VPS `.env` |
| `MONITORING_AGENT_TOKEN` (read-only), `OBSERVER_SERVICE_TOKEN` (audit), `OBSERVER_DATABASE_URL` (отдельная роль очереди observer) | только VPS `.env`; токены разные, не пользовательские JWT |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (только исходящие отчёты/алерты) | только VPS `.env`; в CI — заглушки/тестовый приёмник |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | только VPS `.env`; одновременно MinIO root и доступ API/worker |
| Seed-пароли owner/author, `JWT_SECRET` (≥32), пароль PostgreSQL | только VPS `.env` |
| 2–3 RAG-документа PDF/DOCX/TXT с подтверждёнными правами и без персональных данных; загружает owner | данные пользователя |
| Подтверждение допустимости передачи фрагментов в DeepSeek (LLM; 152-ФЗ, трансграничная передача); embeddings — локальная e5-base/768, в OpenAI не уходят (S2-amendment) | решение пользователя до прод-эксплуатации |
| Release keystore + пароли (для обычной release-подписи APK; без них — `debug-signed release`) | GitHub `android` |
| Android-устройство для установки APK | — |

GitHub environments: `production` (SSH/deploy) и `android` (keystore/EAS).
OpenAI-ключ для эмбеддингов не используется (история S2; S2-amendment — локальная
e5-base/768); production S3-ключи **не добавляются** в GitHub Secrets, Variables,
CI-логи, web-бандл, APK или репозиторий.

Repository variables: `PRODUCTION_BASE_URL=https://<домен>` и
`API_BASE_URL=https://<домен>/api`.

Environment `production` secrets: `VPS_HOST`, `VPS_PORT` (опционально),
`VPS_DEPLOY_USER` (опционально), `VPS_SSH_PRIVATE_KEY`,
`VPS_SSH_KNOWN_HOSTS`; опционально `SMOKE_USER_EMAIL`/`SMOKE_USER_PASSWORD` для
авторизованного smoke.

Environment `android` secrets: `ANDROID_KEYSTORE_BASE64`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` — все
четыре или ни одного; для EAS-фолбэка дополнительно `EXPO_TOKEN`.

## 3. S2 env на VPS

Взять имена из `infra/.env.example`; значения — только в root-only
`/opt/reels-factory/.env` (chmod 600). Обязательные для S2 (в дополнение к S1):
`S3_ENDPOINT=http://minio:9000`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.
`LLM_PROVIDER=deepseek`, `LLM_API_KEY` сохраняются. `FAKE_*` в production запрещены
(API/worker/readiness отклоняют fake-конфигурацию).

- Действующая S2-amendment (2026-12-18): production embeddings — локальная ONNX
  `intfloat/multilingual-e5-base`, 768; `EMBEDDING_PROVIDER` — local (production; не
  openai; ONNX — реализация провайдера; тесты/CI — `local` или `fake`),
  `EMBEDDING_MODEL=intfloat/multilingual-e5-base`, `EMBEDDING_DIMENSIONS=768`,
  `EMBEDDING_MODEL_REVISION`, `EMBEDDING_MODEL_PATH`, `EMBEDDING_MODEL_SHA256`,
  `EMBEDDING_MAX_TOKENS=512`, `EMBEDDING_QUERY_PREFIX`/`EMBEDDING_PASSAGE_PREFIX`
  (`query:`/`passage:`), `EMBEDDING_BATCH_SIZE`, `EMBEDDING_TIMEOUT_MS`,
  `EMBEDDING_MAX_RETRIES`, `EMBEDDING_RETRY_BASE_MS`, `EMBEDDING_ONNX_THREADS`.
  Модель — в образе/детерминированном кэше без скачивания с Hugging Face в рантайме;
  readiness проверяет загрузку/размерность 768/версию/checksum локальной модели.
  `OPENAI_API_KEY` для эмбеддингов не требуется; OpenAI embeddings не вызываются.
- `S3_REGION`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE`, `S3_PREFIX` имеют значения по
  умолчанию (`us-east-1`, `reels-rag`, `true`, `rag/`); при переопределении
  MinIO init и приложение используют одно значение.
- История S2 (не действующая конфигурация): `EMBEDDING_PROVIDER=openai`,
  `OPENAI_API_KEY` только в VPS `.env`, `OPENAI_EMBEDDING_MODEL=text-embedding-3-large`,
  `OPENAI_EMBEDDING_DIMENSIONS=1536`, readiness по наличию ключа. Причина замены — 403
  `unsupported_country_region_territory` с VPS и проверка readiness только конфигурации.
  Миграция `vector(1536)` → `vector(768)`, HNSW 768 и переиндексация — в S3
  (`tz-sprint-03.md`, `amendments/2026-12-18-rag-e5-base.md`).
- Bootstrap проверяет наличие и формат S3-переменных без печати значений:
  `EMBEDDING_PROVIDER=local` (не openai; ONNX — реализация провайдера),
  `EMBEDDING_MODEL=intfloat/multilingual-e5-base`, `EMBEDDING_DIMENSIONS=768`,
  `EMBEDDING_MAX_TOKENS=512`, `EMBEDDING_MODEL_REVISION` (40 hex),
  `EMBEDDING_MODEL_SHA256` (64 hex, SHA-256 файла `onnx/model_quantized.onnx`),
  `EMBEDDING_MODEL_PATH` внутри `/app/models/...`, внутренний `S3_ENDPOINT`,
  минимальные длины S3/мониторинг-секретов и различие токенов. Затем deploy-агент
  проверяет файл/checksum модели в новом образе (`verify-embedding-model.sh`), а
  API readiness должен проверять загрузку/768/revision/checksum (реализация S3).
  `OPENAI_API_KEY` не обязателен и не используется; readiness больше не проверяет
  OpenAI-ключ.
- `.env` не читается и не печатается в отчётах/логах. Для генерации S3-креда
  использовать URL/hex-безопасные значения; не переиспользовать seed/AI-ключи.

## 4. Первый запуск

1. Push/merge в `main` (по команде пользователя) собирает образы в GHCR. До
   bootstrap VPS deploy job не сможет пройти — это ожидаемо; verify/images должны
   быть зелёными. Verify теперь поднимает тестовый MinIO, гоняет S2-тесты с
   `EMBEDDING_PROVIDER=fake` или `local` и secret-scan репозитория/web.
2. На VPS скопировать `infra/`, подготовить root-only `.env` по
   `infra/.env.example`, публичный deploy-ключ и (при приватных пакетах) GHCR-токен.
3. Выполнить bootstrap (root):

```bash
sudo bash /root/reels-infra/scripts/bootstrap-vps.sh \
  --source-dir /root/reels-infra \
  --env-file /root/reels.env \
  --image-tag <40-char-sha> \
  --deploy-pubkey-file /root/reels-deploy.pub \
  --ghcr-user <github-user> --ghcr-token-file /root/ghcr-read-token \
  --ssh-root-login no
```

Bootstrap ставит Docker/Compose, создаёт deploy-пользователя (не в docker-группе,
узкий sudo только на `reels-deploy deploy/rollback/current`), настраивает
UFW/fail2ban/SSH, каталоги, unit/timers, миграции, seed, health. Deploy-агент
поднимает PostgreSQL и MinIO, создаёт приватный bucket и только затем запускает
API/worker. Root SSH при установленном deploy-ключе по умолчанию выключается.

4. Если первый deploy job не прошёл, выполнить `Actions → ci-cd → Run workflow`
   (ветка `main`), `deploy_sha` = SHA успешного images job.

## 5. Обычный деплой и откат

Push в `main` → verify (миграции/seed на чистой БД, typecheck, lint, test,
`test:worker-redelivery`, build, contract drift, secret-scan) → images → deploy:

- SSH под deploy-пользователем через `sudo -n /usr/local/sbin/reels-deploy`;
- pull точного SHA api/web, MinIO-образа и one-shot bucket-init образа;
- `docker compose up -d --wait postgres minio`; `minio-init` создаёт/проверяет
  приватный bucket; ошибка init останавливает деплой;
- миграции и идемпотентный seed образом новой версии;
- `docker compose up -d --wait`, локальная проверка `/health/ready`;
- внешний smoke: TLS, `/api/health/live`, `/api/health/ready`,
  `commit == SHA`, web 200, 401 без токена; при заданных smoke-секретах —
  login, `/api/v1/me`, `/api/v1/templates`.

Автоматический откат:

- `reels-deploy` возвращает предыдущий тег, если новая версия не прошла локальный
  health;
- workflow вызывает `reels-deploy rollback <previous-sha>`, если не прошёл внешний
  smoke.

Откат возвращает только образы api/web. Миграции только вперёд; несовместимая
миграция требует ручного восстановления БД. Общий `minio_data` сохраняется;
данные RAG-файлов и записи БД при откате образов не откатываются. Перед рискованной
миграцией сделать `sudo /usr/local/sbin/reels-backup` вручную.

Ручные операции: `Actions → ci-cd → Run workflow` с `deploy_sha` (redeploy
существующего тега) или на VPS `sudo /usr/local/sbin/reels-deploy rollback <sha>`.

## 6. Health, smoke, логи

```bash
curl -fsS https://<домен>/api/health/live
curl -fsS https://<домен>/api/health/ready
sudo /usr/local/sbin/reels-deploy current
systemctl status reels-factory.service
journalctl -u reels-factory.service -u reels-watchdog.service -u reels-backup.service -n 200 --no-pager
```

Проверка `worker` — Docker healthcheck по `worker_heartbeats` с
`WORKER_ID=reels-worker`; API readiness проверяет БД/очередь/миграции и в S2 также
конфигурацию S3/embedding (при неверном `EMBEDDING_PROVIDER`/неготовности локальной
модели e5-base/768/S3 readiness возвращает 503; S2-amendment — OpenAI-ключ не
проверяется и не требуется). MinIO healthcheck — внутренний
`/minio/health/live`. `reels-watchdog.timer` перезапускает unhealthy-контейнеры,
включая `reels-minio`.

Compose-команды на VPS выполнять только от root и с актуальным тегом:

```bash
cd /opt/reels-factory
export IMAGE_TAG="$(cat state/current)"
docker compose --env-file .env -f docker-compose.yml ps
```

Проверка bucket без вывода секретов (root, только внутренняя сеть): через
one-shot init или `docker compose --profile init run --rm --no-deps -T minio-init`.
Публичных URL/портов MinIO нет; Caddy к MinIO не ходит.

`.env` не читать и не печатать; deploy-пользователь доступа к docker/systemd и
секретам не имеет.

## 7. Бэкап и восстановление

`reels-backup.timer` ежедневно в 03:15 UTC запускает
`/usr/local/sbin/reels-backup`: `pg_dump -Fc`, проверка `pg_restore --list`,
SHA-256, хранение 14 дней в `/opt/reels-factory/backups`.

S2: файлы RAG лежат в MinIO (`minio_data`), но автоматический бэкап объектов в S2
не входит (по архитектуре — Sprint 3+). Названный volume сохраняется при
перезапуске/деплое; удаление volume или clean bootstrap уничтожает файлы. До
включения объектного бэкапа не удалять `minio_data` и не пересоздавать его без
копии. RAG-документы можно повторно загрузить owner'ом; метаданные/чанки в БД.
Восстановление БД — процедура `infra/RUNBOOK.md` §8 (деструктивно, root-only).

Ручной запуск: `sudo /usr/local/sbin/reels-backup`.

## 8. Перезагрузка VPS

- Docker включён в автозапуск; контейнеры с `restart: unless-stopped`, включая
  `minio`; volume `minio_data` сохраняется.
- `reels-factory.service` при старте выполняет `compose up` с текущим тегом,
  поднимает PostgreSQL/MinIO, проверяет bucket и readiness.
- `reels-watchdog.timer` и `reels-backup.timer` включаются bootstrap-ом.
- После reboot: проверить health, вход, существующие jobs, RAG-документы/поиск и
  обработку нового job; job в `processing` восстанавливается логикой worker
  (lease/timeout). Реальный reboot-сценарий B31-4 — в §11.

## 9. APK

`android-apk.yml` (push в `main` или ручной запуск) выполняет Expo prebuild и Gradle
и **всегда** собирает standalone release-вариант (`assembleRelease`); он содержит
JS-бандл и работает без Metro/dev-сервера. CI проверяет наличие
`apps/mobile/metro.config.js` (резолв pnpm-workspace) и `assets/index.android.bundle`
внутри release APK; без этого primary APK не публикуется.

- Есть все четыре Android-секрета — primary APK: `reels-release-<sha12>.apk`,
  `signing=release`.
- Секретов нет — тот же release-вариант подписывается debug-keystore и маркируется
  **`debug-signed release`**: `reels-debug-signed-release-<sha12>.apk`. Debug-keystore
  генерируется prebuild в gitignored `android/` (или CI, если отсутствует) и не
  коммитится; это не production signing identity.
- S2: после сборки APK выполняется secret-scan (gitleaks) по assets/res primary и
  debug APK; при находке job падает, primary/debug APK не публикуются. В primary
  артефакт добавляется `SECRET_SCAN.txt` (версия gitleaks, commit, scope, результат).
- Primary-артефакт `android-apk-<full-sha>` содержит primary APK, `SHA256SUMS.txt`,
  `BUILD_INFO.txt` (`primary_apk`, `primary_sha256`, `signing`, `signing_mode`,
  `keystore_source`, commit, API base URL) и `SECRET_SCAN.txt`.
- Debug-вариант (`assembleDebug`) может собираться дополнительно и выкладывается
  отдельным артефактом `android-debug-apk-<full-sha>`; он требует Metro/dev-сервер,
  помечен `standalone=false`/`requires_metro=true` и не является основным APK.

API base для APK — `API_BASE_URL` (repo variable), передаётся как
`EXPO_PUBLIC_API_BASE_URL`; localhost запрещён. AI-ключи (`LLM_API_KEY`), Telegram/
agent-токены и S3-креды в APK не передаются и не должны попадать в бандл; это проверяет
secret-scan. OpenAI-ключ для эмбеддингов не используется (S2-amendment).

EAS — только ручной запасной путь (`android-eas-fallback.yml`): нужны
`apps/mobile/eas.json`, `EXPO_TOKEN`; EAS-облако не наследует env runner, поэтому
`EXPO_PUBLIC_API_BASE_URL` должен быть задан в профиле `eas.json`/EAS environment.

## 10. Секреты, 152-ФЗ и скан

- `.env` — только `/opt/reels-factory/.env` (root, 600), не в git/CI/образах.
- AI-ключи (`LLM_API_KEY`) — только на VPS, не в GitHub/CI/web/APK/логах. Production
  S3-ключи — только на VPS. Deploy-пользователь их не читает. `OPENAI_API_KEY` для
  эмбеддингов не требуется и не используется (S2-amendment: локальная e5-base/768).
- В CI: `LLM_PROVIDER=fake`, `EMBEDDING_PROVIDER=fake` или `local` (локальный
  e5-base/768 из закреплённого артефакта/кэша образа), `FAKE_*`; тестовый MinIO
  поднимается на время job с эфемерными кредами, производные от run id, не
  production; `LLM_API_KEY`/`OPENAI_API_KEY` в job не задаются, шаг проверяет их
  отсутствие; сетевые вызовы HF/OpenAI в CI не выполняются. Bucket тестового MinIO
  создаётся отдельным шагом и удаляется с runner.
- Secret-scan в CI: gitleaks закреплённой версии (checksum) по текущему дереву
  репозитория и собранному `apps/web/dist`; отчёт — артефакт
  `secret-scan-<sha>`. В APK workflow — скан assets/res primary и debug APK с
  `--redact`; `SECRET_SCAN.txt` в артефакте.
- CI-логи и VPS/журналы: ручная процедура `infra/RUNBOOK.md` §15 — скачать логи
  запуска и прогнать gitleaks с `--redact`; результат в отчёт B31-7, значения
  секретов не печатать. Автоматического скана собственных CI-логов в этом заходе
  нет (честно: не проверено).
- 152-ФЗ: персональные данные не загружать; загрузка в RAG требует явных
  `rights_confirmed=true` и `no_personal_data=true`, права подтверждает owner.
  Эмбеддинги — локальная ONNX e5-base/768 (OpenAI embeddings не используются,
  S2-amendment; фрагменты на эмбеддинги в OpenAI больше не уходят), а
  вопрос/фрагменты/ответ — в DeepSeek; это ограничение зафиксировано в ТЗ/
  архитектуре. До прод-эксплуатации проверить договор/локализацию и трансграничную
  передачу; смена провайдера/модели — только решением пользователя, не DevOps.
- Не выводить секреты, JWT, пароли, полные промпты, сырые тексты документов и
  ПД в логи/отчёты. Наружу только 80/443 и SSH; PostgreSQL/MinIO/API/worker портов
  на хосте не имеют.

## 11. Backlog Day 31: инфраструктурная часть

Процедуры готовы; реальные проверки на VPS — позже, после доступа и команды
пользователя. Не выдавать подготовку за pass.

- **B31-4 Reboot VPS.** На тестовом/согласованном стенде создать job в `processing`
  (fake `slow` или согласованное окно), зафиксировать job_id/время, выполнить
  reboot. После подъёма: `docker compose ps`, MinIO/API/worker healthy, health,
  существующие данные и RAG-документы доступны, job восстановлен lease/timeout,
  дублей нет. След: job_id, время reboot, статусы, события/lease.
- **B31-5 Clean bootstrap.** На чистом VPS (или отдельном тестовом) выполнить
  документированную команду bootstrap с S2-env; проверить миграции, seed, MinIO
  bucket (приватный, без публичной политики), health. Повторить bootstrap — без
  дублей и без пересоздания данных. След: логи bootstrap, список миграций,
  результат повторного запуска. Изменения infra требуют повторного root bootstrap.
- **B31-6 Drift-PR.** В тестовой ветке изменить DTO/OpenAPI без перегенерации и
  открыть PR; verify job `contract:check` обязан упасть; изменение откатить.
  След: ссылки на красный и зелёный CI run. Это не меняет S1-критерии.
- **B31-7 Secret-scan APK/CI.** Проверить: gitleaks по репозиторию и web-бандлу
  (CI job verify), APK assets/res (APK workflow, `SECRET_SCAN.txt`), логи CI и
  VPS-журналы (ручная процедура с `--redact`). В отчёт: версия gitleaks, SHA APK,
  scope, результат, отсутствие значений секретов. Реальные прогоны — позже.
- **B31-1 APK на устройстве, B31-2 реальный AI-job, B31-3 браузерный UI/owner-
  метрики** — зона тестировщика/разработчика; DevOps предоставляет APK-артефакт
  с SHA-256/commit, деплой и health-следы.

## 12. Не проверено и ограничения

- Реальный деплой, TLS/ACME, bootstrap, GHCR, SSH, smoke, откат, MinIO и bucket
  init не выполнялись.
- Образы `bitnamilegacy/minio:2025.7.23-debian-12-r5` и
  `amazon/aws-cli:2.44.2` не скачивались/не запускались. Официальные образы MinIO
  в Docker Hub/Quay недоступны (проект MinIO перешёл на source-only); выбран
  закреплённый legacy-образ без обновлений. Зеркалирование в собственный registry
  или замена — отдельным решением; токен/доступы не требуются для подготовки, но
  нужны для реального деплоя.
- `docker compose config/up`, healthcheck MinIO, init bucket (AWS CLI в Compose),
  миграции/seed S2, readiness S3/embedding — не проверялись.
- GitHub Actions (MinIO service, fake S2-тесты, secret-scan), gitleaks и APK не
  запускались. `gitleaks`-скан мог не учитывать будущие тестовые фикстуры
  разработчика; при ложных срабатываниях править `infra/gitleaks.toml`, не
  отключать скан секретов.
- Caddyfile не проверялся live-валидатором; HTTP/3 отключён.
- Нет HA/zero-downtime; один VPS. Pre-deploy и offsite-бэкапы не автоматизированы;
  объектный бэкап RAG — вне S2 (архитектура: Sprint 3+).
- Изменения compose/systemd/helper-скриптов требуют повторного root bootstrap;
  push обновляет только образы (Caddyfile входит в web-образ).
- Первый deploy требует bootstrap VPS и ручного `deploy_sha`; после этого push в
  `main` деплоит автоматически.

## 13. S3: локальная ONNX-модель e5-base/768 и ffmpeg

- Production embeddings: `EMBEDDING_PROVIDER=local`, `EMBEDDING_MODEL=intfloat/multilingual-e5-base`,
  `EMBEDDING_DIMENSIONS=768`, `EMBEDDING_MAX_TOKENS=512`. `OPENAI_API_KEY`/`OPENAI_EMBEDDING_*`
  не используются; OpenAI embeddings не вызываются. DeepSeek `LLM_API_KEY` сохраняется.
- Модель и токенизатор (ONNX) упакованы в API/worker-образ на этапе сборки
  (`infra/Dockerfile.api`): `infra/model/e5-base.lock` задаёт артефакт-репозиторий,
  **immutable revision** (40 hex) и **SHA-256 файла модели**; путь в образе —
  `/app/models/multilingual-e5-base` (`EMBEDDING_MODEL_PATH`). В рантайме скачивания
  с Hugging Face нет: HF вызывается только при сборке образа.
- Подтверждённый артефакт: `Xenova/multilingual-e5-base` (ONNX-экспорт
  `intfloat/multilingual-e5-base`), revision
  `1ec9243030a27d1a115d5c340572074c125b58b2`. **Выбран quantized**
  `onnx/model_quantized.onnx` (решение пользователя после замера VPS §18):
  SHA-256 `df7a9a29309e3ad491e1783adf8baee710262cc06079c7cbab63c630277fac94`;
  fp32 `onnx/model.onnx` (`84a4d426...6d7a77aa`) — история. В lock активные
  `E5_MODEL_FILE=onnx/model_quantized.onnx`, `E5_MODEL_SHA256` = quantized SHA,
  `E5_FILES` включает quantized-файл; `EMBEDDING_MODEL_PATH=/app/models/multilingual-e5-base`.
  На VPS задаются `EMBEDDING_MODEL_REVISION`/`EMBEDDING_MODEL_SHA256` (quantized).
- Проверки: build-скрипт сверяет SHA-256; deploy-агент запускает
  `/app/infra/scripts/verify-embedding-model.sh` в новом образе до переключения;
  `/health/ready` должен проверять загрузку модели, 768 измерений, revision/checksum
  (реализация разработчика). Если модель/размерность не готовы — readiness 503,
  deploy не переключается.
- `ffmpeg`/`ffprobe` установлены в runtime API/worker-образа (локальный рендер S3);
  `FFMPEG_PATH`/`FFPROBE_PATH` по умолчанию указывают на них. Платные API, TTS и
  генеративное видео не используются. Нативный ONNX runtime — `onnxruntime-node`
  (зависимость `apps/api`; `libgomp1`/`libstdc++6` в образе); CI проверяет загрузку
  модуля и создание ONNX-сессии на модели. `pnpm-lock.yaml` должен включать
  `onnxruntime-node` (иначе `--frozen-lockfile` не соберёт образ).
- ONNX runtime — **CPU-only**: `onnxruntime-node` на linux/x64 по умолчанию в
  postinstall тянет CUDA 12 EP (`libonnxruntime_providers_cuda.so`/TensorRT).
  `infra/Dockerfile.api` (builder) и `Dockerfile.web` задают
  `ONNXRUNTIME_NODE_INSTALL=skip`; CI/APK workflows — тоже; `Dockerfile.embedding-bench`
  передаёт skip при `npm install`. CUDA/TensorRT не входят в стек и не должны
  появляться в образе: CI image-check их отсутствие проверяет. Если когда-либо
  понадобится GPU — отдельное решение/образ, не включать скрыто.
- Ресурсы: замер VPS 2026-12-18 — fp32: образ 3134 MiB, peak RSS 1982 MB, passage
  p50 658 ms; quantized: образ 1912 MiB, peak RSS 642 MB, passage p50 305 ms. Выбран
  quantized; API/worker `mem_limit` 1536m на момент замера S3, observer 512m
  (в S3.5 worker — 2560m, см. §20.2). Это единичный замер на VPS,
  не замена приёмочному S3-22; качество проверено одной парой (quantized relevant >
  unrelated), полноценная quality-проверка не проводилась. При нехватке ресурсов —
  явное решение, не скрытое отключение RAG.
- Локальная сборка с моделью: `INCLUDE_EMBEDDING_MODEL=1` и заполненный lock; по
  умолчанию `docker-compose.local.yml` собирает без модели для fake-режимов.

## 14. S3: мониторинг, доступ и retention

- Compose добавляет `prometheus`, `grafana`, `observer`; API/worker/postgres/minio/
  caddy сохранены. `observer` — отдельный процесс на worker-образе (command
  `pnpm --filter ./apps/api start:observer`), не модуль worker; остановка worker не
  останавливает observer. Redis, Alertmanager, ClickHouse, OTel и внешние SaaS нет.
- Prometheus: конфиг и entrypoint — `infra/monitoring/prometheus/` (монтируются
  read-only), scrape `api:3000/metrics`, `worker:<WORKER_METRICS_PORT>/metrics` (9464),
  `observer:<OBSERVER_METRICS_PORT>/metrics` (9465); retention 30 дней
  (`PROMETHEUS_RETENTION`), volume `prometheus_data`. Порт 9090 только внутренняя
  сеть, не публикуется, Caddy не проксирует.
- Grafana: provisioning datasource/dashboard — `infra/monitoring/grafana/`
  (`reels-prometheus`, дашборд `reels-factory-s3`), volume `grafana_data`; порт 3000
  только внутренняя сеть. Наружу только `https://<домен>/monitoring/` через Caddy;
  вход Grafana обязателен (`GRAFANA_ADMIN_USER`/`GRAFANA_ADMIN_PASSWORD`), анонимный
  доступ и регистрация выключены, cookie secure; для owner один админ-аккаунт.
  `GRAFANA_ROOT_URL` обязан быть `https://<домен>/monitoring/` (bootstrap проверяет).
- `/metrics` API/worker/observer и внутренний audit-endpoint
  `/api/v1/internal/monitoring/observer/*` **не проксируются Caddy**: Caddy отвечает
  404 на `/metrics`, `/api/metrics` и `/api/v1/internal/*`. `smoke.sh` проверяет, что
  `/api/metrics` и внутренний endpoint публично отдают 404.
- Health: Prometheus `/-/healthy`, Grafana `/api/health`, observer — собственный
  healthcheck по `OBSERVER_HEALTH_PORT` (3003, пути `/health`, `/health/live`,
  `/health/ready`, `/healthz`). Health мониторинга **не является гейтом деплоя API**:
  deploy проверяет только `/health/ready` API; деплой не использует `compose up
  --wait` для всего стека, статусы monitoring-контейнеров пишутся в лог как
  диагностика. Падение мониторинга не меняет readiness API; observer сообщает о
  деградации.
- Read-only monitoring API получает внутренний URL Prometheus из `PROMETHEUS_URL`
  (Compose default `http://prometheus:9090`); при недоступности источник `degraded`,
  readiness API от этого не зависит.
- Retention: Prometheus — 30 дней; события S1/S2/S3 — 30 дней (приложение/очистка);
  audit observer (`monitoring_reports/alerts/deliveries/runs`) — 90 дней
  (`MONITORING_AUDIT_RETENTION_DAYS`); очистка по расписанию, без ручных действий.
  Проверка фактической очистки — на тестовом стенде/по расписанию; если окно не
  воспроизводится, фиксируется явная проверка конфигурации/расписания.
- Автоподъём: bootstrap устанавливает `infra/monitoring` в `/opt/reels-factory/monitoring`,
  deploy поднимает три сервиса вместе со стеком; `restart: unless-stopped` и systemd
  unit возвращают их после reboot. Отдельных ручных шагов настройки нет.
- Внешний uptime-монитор (проверка доступности VPS/домена снаружи) в S3 не входит и
  на том же VPS не работает: если лёг VPS, observer об этом не сообщит. Настроить
  отдельный внешний монитор вне VPS — ограничение, а не скрытая функция.

## 15. S3: observer, отчёты, алерты и Telegram

- `observer` читает метрики только через read-only monitoring API
  (`MONITORING_API_URL`, bearer `MONITORING_AGENT_TOKEN`), аудит пишет только через
  внутренний endpoint (`OBSERVER_AUDIT_API_URL`, `OBSERVER_SERVICE_TOKEN`);
  пользовательского/owner JWT и доступа к бизнес-таблицам у него нет. Для pg-boss
  расписания — отдельное соединение `OBSERVER_DATABASE_URL` (роль только на очередь
  `reels-observer`); observer не получает `LLM_API_KEY`/`OPENAI_API_KEY`/S3-ключи.
  LLM в observer не используется (детерминированные отчёты/алерты).
- Расписание: `OBSERVER_SCHEDULE_CRON` (UTC, по умолчанию `0 9 * * *`), период
  `OBSERVER_REPORT_PERIOD_HOURS` (24). Отчёт идемпотентен по типу+периоду; ручной
  запуск — owner `POST /v1/monitoring/reports`.
- Доставка: Telegram-бот владельца, только исходящие
  (`TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`), `MONITORING_REPORT_CHANNEL=telegram`;
  входящий webhook/polling/whitelist не используются. В сообщении только агрегаты/
  ids/коды/окно/порог; без промптов, текстов документов, ПД, JWT и секретов. Сбой
  доставки виден (`failed`, retry/backoff), не теряется молча; dedup/cooldown/resolved.
- Алерты: `MONITORING_ERROR_RATE_THRESHOLD` (0.05), `MONITORING_ERROR_RATE_WINDOW_SEC`
  (300), `MONITORING_ALERT_MIN_REQUESTS` (20), `MONITORING_BUDGET_ALERT_RATIO` (0.8),
  `MONITORING_ALERT_COOLDOWN_SEC` (1800). Один путь уведомлений — observer/Telegram
  (Grafana alerting/Alertmanager не дублирует).
- Q&A — только через web/API (`POST /v1/monitoring/ask`), не через бота; owner-only.
  Тестовое сообщение владельцу проверяется по S3-13 (кто/куда/что видно, id/trace,
  без секретов).
- Внутренняя проверка: `docker compose ps`, health по `/-/healthy`, `/api/health`,
  observer healthcheck; `docker logs --since 10m reels-observer` (без `.env`).
  Публичный dashboard — `https://<домен>/monitoring/` после входа Grafana. Grafana/
  Prometheus-токены агенту не выдаются.

## 16. S3: проверка намеренной поломкой и восстановление

Окно согласуется с пользователем; production-ключи не менять; fake-режимы в
production запрещены (ошибки AI/бюджет — на тестовом стенде/этапе). После каждого
шага — восстановление и проверка `/health/ready`, метрик и отсутствия дублей; след
в протоколе: время, действие, метрики до/во время/после, ответ агента, alert_id,
Telegram-сообщение (без секретов).

1. **Worker остановлен** (`docker compose stop worker`, 2–5 минут): observer остаётся
   жив (отдельный сервис) и присылает алерт/отчёт с числами; `up{job="worker"}=0`,
   `reels_worker_heartbeat_age_seconds` растёт, `reels_queue_depth`/
   `reels_queue_oldest_age_seconds` растут, `/health/ready` API — 200 с
   `worker.online=false` (не 503). Восстановить `docker compose start worker`,
   проверить `worker.online=true`, разошедшуюся очередь, resolved.
2. **Ошибки AI** (тестовый стенд: `FAKE_LLM_MODE=error`/`FAKE_TOOL_MODE=error` на
   ограниченное время): растут `reels_ai_errors_total`, error rate, retries; алерт;
   агент называет AI/стадию/ошибку и окно. Вернуть режим, проверить resolved.
3. **Бюджет** (тестовый стенд: временно снизить `AI_DAILY_BUDGET_USD`/исчерпать):
   `reels_budget_used_usd`/`reels_budget_limit_usd`/`reels_budget_exceeded_total`,
   `BUDGET_EXCEEDED`; немедленный алерт; лимит не меняется агентом. Вернуть лимит.
4. **Мониторинг недоступен** (остановить/закрыть Prometheus на 1–2 минуты): monitoring
   API/observer сообщает `degraded`/«данные неполные», не нули и не «всё хорошо»;
   `/health/ready` API — 200, приложение работает; после восстановления данные снова
   поступают, пропуск отмечен, observer жив.
5. **Health мониторинга не гейт деплоя**: при остановленном Prometheus/Grafana/observer
   deploy API не должен падать/откатываться из-за их health. Проверять по логу deploy
   (диагностическая строка monitoring) и по `/health/ready`.

## 17. S3: что не проверено и ограничения

- Реальный `docker compose build/up` S3, сборка API-образа с ffmpeg + ONNX-моделью,
  работа нативного ONNX runtime (`onnxruntime-node`/transformers.js) в образе,
  Prometheus/Grafana/observer live, Telegram-доставка, алерт/деградация, retention-
  очистка и намеренная поломка на VPS — не выполнялись (нет Docker/VPS/сети HF в
  этом заходе).
- Revision и оба SHA-256 получены из Hugging Face API (`?blobs=true`); замер на VPS
  выполнен, пользователь выбрал **quantized**; `E5_MODEL_FILE`/`E5_MODEL_SHA256`/
  `E5_FILES` в lock заполнены quantized-вариантом (§13, §18). CI images job
  разблокирован по пинам (сама сборка в этом заходе не выполнялась); verify (без
  модели) и APK-пайплайн от пинов модели не зависят.
- `obs` entrypoint/health/metrics-порты — контракт с разработчиком: команда
  `start:observer`, `/metrics` на `OBSERVER_METRICS_PORT`, health на
  `OBSERVER_HEALTH_PORT` (пути healthcheck — `/health`, `/health/live`, `/health/ready`,
  `/healthz`). Если реализация использует другие имена/пути, обновить Compose/
  healthcheck, не меняя S1/S2-контракты.
- Откат образов на pre-S3 (S2) API-образ при S3-`.env`/схеме: observer-сервис
  останется без `start:observer` (мониторинг деградирует), а старый config не примет
  `EMBEDDING_PROVIDER=local`, плюс миграция 1536→768 только вперёд. Автоматический
  откат безопасен между S3-совместимыми тегами; возврат к S2 — только с S2-env и
  восстановлением БД из бэкапа. Health мониторинга не гейт S3-деплоя.
- Grafana/Alertmanager: Alertmanager не добавляется (алерты доставляет observer);
  правила алертов — логика observer, не Prometheus alerting rules.
- Внешний uptime-монитор вне S3 (§14); при недоступности VPS observer не сообщит.
- Объектный бэкап S3/MinIO и Prometheus TSDB не входят в S3; audit-таблицы входят в
  обычный `pg_dump`. Восстановление БД — процедура `infra/RUNBOOK.md` §8.
- Секреты monitoring/Telegram/observer — только root-only VPS `.env`; в CI — только
  заглушки; `.env` не читается и не печатается.

## 18. S3: замер fp32 vs quantized e5-base на VPS (выполнен; выбран quantized)

Пользователь выбрал сначала замерить оба варианта и только потом закрепить формат.
Замер выполнен на VPS 2026-12-18; по его итогам пользователь выбрал **quantized**
`onnx/model_quantized.onnx`. Артефакт `Xenova/multilingual-e5-base` подтверждён;
revision `1ec9243030a27d1a115d5c340572074c125b58b2`; SHA-256 моделей — §13 и
`infra/model/README.md`.

Результаты замера (VPS, переданы пользователем):
- fp32 `onnx/model.onnx`: образ 3134 MiB, peak RSS 1982 MB, passage p50 658 ms;
- quantized `onnx/model_quantized.onnx`: образ 1912 MiB, peak RSS 642 MB, passage
  p50 305 ms;
- quality sanity на одной паре: у quantized relevant > unrelated; полноценная
  quality-проверка не проводилась.
Выбран quantized; fp32 оставлен только историческим комментарием в lock.

### 18.1 Что подготовлено

- `infra/Dockerfile.embedding-bench` — отдельный диагностический образ (не
  production): Node 20 + `onnxruntime-node@1.31.1` + модель/токенизатор выбранного
  варианта; скачивание HF только на этапе build, в рантайме `--network none`.
- `infra/scripts/embedding-benchmark.cjs` — бенчмарк внутри контейнера: cold load
  сессии, RSS/пик RSS (`/proc/self/status`), p50/p95 latency короткого `query:` и
  `passage:` 512 токенов, CPU user/system и % от wall, число потоков, размеры файлов,
  короткая sanity-проверка качества (релевантный passage должен иметь cosine выше
  нерелевантного).
- `infra/scripts/run-embedding-benchmark.sh` — обёртка для VPS: собирает **отдельные
  теги** `reels-factory-embed-bench:fp32` и `:quantized`, запускает по одному
  одноразовому контейнеру (`--rm`, `--network none`, `--read-only`, tmpfs `/tmp`,
  `--memory=2048m`, `--cpus=2`, `--pids-limit=256`, `--cap-drop ALL`, без портов и
  volume), печатает JSON и удаляет теги на выходе. Production-образы/контейнеры/
  volume/БД/MinIO/Caddy не затрагиваются; `.env` не читается.
- Диагностический build-контекст — `infra/`; `Dockerfile.embedding-bench.dockerignore`
  исключает `.env`, бэкапы и ключи. Нужны только `infra/` + сеть до Hugging Face и
  Docker на этапе сборки.

### 18.2 Что выполнено пользователем/root

Замер выполнялся на VPS под root/консолью провайдера (deploy-пользователь не в группе
`docker`), не через CI и не через production Compose. Команда/процедура для
повторения (LF-архив, CRLF не использовать):

1. Скопировать содержимое каталога `infra/` на VPS в `/root/reels-bench` так, чтобы
   существовали `/root/reels-bench/Dockerfile.embedding-bench` и
   `/root/reels-bench/scripts/run-embedding-benchmark.sh`.
2. В root-консоли провайдера (Selectel) выполнить:

```bash
cd /root/reels-bench
sudo bash scripts/run-embedding-benchmark.sh 2>&1 | tee /tmp/reels-embed-bench.log
# отчёт: /tmp/reels-embedding-bench.XXXXXX/{fp32,quantized}.json и *.image.txt
```

Скрипт проверяет Docker daemon, собирает оба диагностических образа, запускает
замеры с лимитами и удаляет свои образы. При необходимости:
`BENCH_MEMORY=2560m` (если fp32 не влезает в 2048m), `BENCH_CPUS=2`,
`BENCH_READONLY=0` (если read-only мешает runtime), `BENCH_REPORT_DIR=/root/bench-report`.
Не запускать `docker compose up/down`, `reels-deploy`, `reels-backup` и не менять
`/opt/reels-factory/.env` во время замера.

### 18.3 Что снимать и как трактовать

- `*.image.txt`: `image_size_bytes/MiB` (диагностический образ с одним вариантом),
  `model_file`, `model_sha256`; `quantized` меньше примерно на 831 MiB файла модели.
- JSON: `model_file_bytes`, `model_dir_bytes`, `tokenizer_file_bytes`,
  `tokenizer_load_ms`, `cold_session_load_ms`, `rss_mb_before_load`,
  `rss_mb_after_load`, `peak_rss_mb_after_load`, `rss_mb_end`, `peak_rss_mb_end`,
  `query.{token_count,p50_ms,p95_ms,mean_ms}`, `passage.*`, `cpu_ms_total`,
  `cpu_percent_of_wall`, `threads_at_end`, `quality.relevant_ranks_higher`.
- Сравнивать с production-лимитами на момент замера: API/worker `mem_limit=1536m`
  каждый (S3, локальная модель + ffmpeg; в S3.5 worker — 2560m, §20.2), observer
  `512m` (модель не загружает); целевой VPS
  4 vCPU/8 GB. Бенчмарк — отдельный Node+ONNX-процесс (тот же runtime), его RSS/пик
  RAM — оценка добавки на каждый процесс API/worker; фактический RSS API/worker
  замерить после сборки финального S3-образа (временный контейнер или
  `docker stats --no-stream reels-api reels-worker` после деплоя, без секретов).
- Реакция: если fp32 `peak_rss_mb_after_load` близок к 1536m или превышает — выбрать
  quantized либо отдельным решением поднять `mem_limit` (не скрывать). Если
  `quality.relevant_ranks_higher=false` у quantized — не выбирать его без решения.
- Формат выбран (quantized): `infra/model/e5-base.lock` заполнен
  `E5_MODEL_FILE=onnx/model_quantized.onnx`,
  `E5_MODEL_SHA256=df7a9a29...7fac94`, `E5_FILES` с quantized-файлом; на VPS
  задать те же `EMBEDDING_MODEL_REVISION`/`EMBEDDING_MODEL_SHA256` и
  `EMBEDDING_MODEL_PATH=/app/models/multilingual-e5-base`; после этого images job
  собирает API-образ с моделью. Production deploy — только после тестировщика и
  прямой команды пользователя.

### 18.4 Ограничения замера

- Замер выполнен пользователем на VPS; DevOps не перепроверял цифры и не запускал
  диагностический образ в своём окружении (нет root/Docker/сети HF).
- Бенчмарк не является полным приложением: он не поднимает Nest/БД/очередь и не
  заменяет приёмочный S3-22; это оценка модели/runtime. Фактический RSS API/worker
  после загрузки quantized-модели остаётся проверить после сборки/деплоя S3-образа.
- Полноценная quality-проверка не проводилась: только одна пара (quantized
  relevant > unrelated). Нативный ONNX runtime в production-образе проверяется
  отдельно CI-шагом (загрузка модуля и создание сессии на `onnx/model_quantized.onnx`);
  в диагностическом образе стоит та же версия `onnxruntime-node@1.31.1`, но не те же
  mount/слои production-образа.

## 19. Telegram: обход DNS-блокировки на VPS

Причина: DNS VPS отдаёт `api.telegram.org` → `149.154.166.110`, TCP 443 до этого
IP уходит в timeout; IPv6-маршрута нет. Альтернативный публичный IP
`149.154.167.220` отвечает Telegram (302 на `core.telegram.org/bots`, валидный TLS).
Токен и настройки бота тут ни при чём.

Обход в infra: `observer` (единственный сервис, который реально отправляет Telegram;
API сообщения не отправляет) получает в Compose
`extra_hosts: api.telegram.org:${TELEGRAM_API_IP:-149.154.167.220}`. Это запись в
`/etc/hosts` контейнера: TLS-проверка остаётся для `api.telegram.org` (SNI/Host не
меняются), сертификат и токен не отключаются. `TELEGRAM_API_IP` — публичный
не-секретный IP, опционально переопределяется в `.env`; `observer` дополнительных
секретов не получает (только `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`/
`TELEGRAM_API_BASE_URL`, как и раньше).

Проверка с VPS (root/консоль; сеть, не Docker):
```bash
curl -sS -o /dev/null -w 'http=%{http_code} ip=%{remote_ip}\n' \
  --resolve api.telegram.org:443:149.154.167.220 https://api.telegram.org/bots
# ожидается http=302 (валидный TLS); сравнить с DNS-маршрутом без --resolve
```
После деплоя/подъёма observer (root):
```bash
docker compose --env-file .env -f docker-compose.yml exec -T observer cat /etc/hosts | grep telegram
docker compose --env-file .env -f docker-compose.yml exec -T observer \
  curl -sS -o /dev/null -w '%{http_code}\n' https://api.telegram.org/bots
# ожидается 302; ошибка TLS/DNS — смотреть /etc/hosts/сеть, не печатать токен
```
Ограничение: IP может измениться; это обход DNS-блокировки, а не постоянное
решение. При изменении — задать новый `TELEGRAM_API_IP` (публичный) или заменить
обход на рабочий DNS VPS/прокси; при использовании `TELEGRAM_API_BASE_URL` с другим
доменом запись `extra_hosts` для `api.telegram.org` не поможет — нужен прокси/DNS
для этого домена. Не отключать TLS-проверку и не печатать `TELEGRAM_BOT_TOKEN`.
Это не относится к чтению входящих сообщений (бот только исходящий, Q-S3-2).

## 20. Sprint 3.5: Remotion, Chromium, шрифты и ресурсы

Основа: `learn/final-project/tz-sprint-3.5.md` §5/§10/§11/§14/§15, `scenarios-sprint-3.5.md`
(S35-10/S35-18/S35-19), `docs/architecture.md` ADR-023/§22, `packages/remotion/README.md`.
Детальные команды — `infra/RUNBOOK.md` §18.

### 20.1 Что входит в worker-образ

- API и worker — один образ (`infra/Dockerfile.api`), Node 20. Кроме ffmpeg/ffprobe,
  локальной ONNX-модели e5-base и кода, в образ входят:
  - фиксированный Remotion-бандл 4 композиций — `/app/remotion-bundle`
    (`index.html`, `bundle-info.json`, `public/fonts`), собирается на этапе build
    командой `pnpm --filter @reels/remotion run bundle`;
  - Chrome Headless Shell — `/opt/chrome-headless-shell/chrome-headless-shell`
    (симлинк на фактический бинарник); версия задаётся закреплённым
    `@remotion/renderer` 4.0.550 — `158.0.8127.2-remotion-v3`;
  - шрифты с кириллицей `DejaVu Sans` и `Liberation Sans` (Regular/Bold) —
    `/usr/share/fonts/truetype` + копии в `public/fonts` бандла.
- Версии Remotion/React/Chromium/шрифтов закреплены `pnpm-lock.yaml`/пакетами образа.
  Бандл, браузер и шрифты устанавливаются только при сборке; рантайм worker их не
  скачивает. Приватный S3/MinIO для медиа шаблонов сохраняется (S3, `S3_MEDIA_PREFIX`).
- Env worker (значения по умолчанию заданы в образе/Compose):
  `REMOTION_BUNDLE_DIR=/app/remotion-bundle`,
  `REMOTION_CHROMIUM_PATH=/opt/chrome-headless-shell/chrome-headless-shell`,
  `REMOTION_FONTS_DIR=/usr/share/fonts/truetype`, `REMOTION_CONCURRENCY=1`,
  `REMOTION_DISABLE_SANDBOX=false`, `RENDER_CONCURRENCY=1`. Имена — в `.env.example` и
  `infra/.env.example`; секретов среди них нет.
- `--no-sandbox` (`REMOTION_DISABLE_SANDBOX=true`) по умолчанию выключен. Включать
  только если Chromium в контейнере иначе не стартует, с зафиксированным риском
  (ADR-023/этот runbook), не скрытой настройкой.

### 20.2 Ресурсы и принятое решение

- VPS — 4 vCPU / 8 GB. Worker: `mem_limit: 2560m`, `shm_size: 512mb`,
  `RENDER_CONCURRENCY=1`, `REMOTION_CONCURRENCY=1`. API — 1536m; PostgreSQL 1g;
  MinIO 512m; Caddy 256m; Prometheus 512m; Grafana 512m; observer 512m. Сумма
  лимитов ≈ 7,25 GB; лимиты — потолки, фактическое потребление ниже.
- **Решение (2026-12-18, до обязательного VPS-замера):** лимит worker поднят
  1536m → 2560m; отдельный render-worker не вводится, пока замер не покажет
  необходимость. Это проектное решение с явным условием пересмотра:
  - peak RSS worker (включая Chrome) уверенно ниже ~2,3–2,5 ГБ, нет OOM/рестартов,
    `/health/ready` и S1–S3 не деградируют → оставить 2560m;
  - peak RSS выше ~2,5 ГБ, OOM, рестарты или деградация API/очереди →
    вынести render-worker отдельным решением (не отключать Remotion скрыто).
- **Замер 30-с ролика в этом заходе не выполнялся**: в среде DevOps нет Docker/VPS,
  owner-данных для 30-с шаблона нет. Цифры не выдумывать; S35-19 остаётся blocked до
  прогона на VPS. Процедура — §20.4.

### 20.3 Сборка образа и проверки

```bash
# локальная сборка образа (по умолчанию — с моделью e5-base; fake-локально можно
# добавить --build-arg INCLUDE_EMBEDDING_MODEL=0)
docker build -f infra/Dockerfile.api --build-arg GIT_SHA=local -t reels-api:local .

# проверки внутри образа (аналог CI images; сеть отключена)
docker run --rm --network none --entrypoint sh reels-api:local -c '
  test -f /app/remotion-bundle/index.html
  test -x /opt/chrome-headless-shell/chrome-headless-shell
  /opt/chrome-headless-shell/chrome-headless-shell --version
  test -f /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf
  test -f /usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf
  node -e "console.log(require(\"/app/remotion-bundle/bundle-info.json\"))"
'
```

- CI `verify`: собирает бандл (`pnpm --filter @reels/remotion run bundle`), ставит
  шрифты/зависимости Chrome на runner, загружает закреплённый Chrome Headless Shell
  через `ensureBrowser` и запускает реальный
  `CI=true pnpm --filter @reels/remotion run test:render` (4 композиции, 1080×1920,
  30 fps, H.264, без аудио; не макет и не ffmpeg-подмена). Без бандла/браузера/ffmpeg
  тест в CI падает, а не пропускается.
- CI `images`: проверяет в API-образе наличие бандла/браузера/шрифтов, версию Chrome,
  `bundle-info.json`, `REMOTION_*` и не-root пользователя при `--network none`.
- CI не содержит production-ключей; `OPENAI_API_KEY`/`LLM_API_KEY` не передаются.
  CI-прогон с новыми шагами в этом заходе не выполнялся (нет Docker/GitHub runner).

### 20.4 Замер 30-с ролика: план и статус

Предусловия: образ с Remotion; активный шаблон 4 типов с суммарной длительностью 30 с
(1080×1920, 30 fps) и фиксированные медиа с подтверждёнными правами (данные владельца;
на 2026-12-18 — blocked); согласованное окно на VPS 4 vCPU/8 GB.

1. До старта: `docker image inspect <api-image> --format '{{.Size}}'` — размер образа
   worker/API; зафиксировать SHA/тег и `nproc`/`free -m` VPS.
2. Запустить максимальный 30-с рендер через обычный путь (job → render) и замерить:
   - wall-time: от `render.started` до `render.completed` (события/логи) и/или по
     времени запроса;
   - peak RSS worker + Chrome: опрос `docker stats --no-stream reels-worker` раз в
     секунду (максимум MEM USAGE), при cgroup v2 — `/sys/fs/cgroup/memory.peak`
     внутри worker, если доступно; при возможности — `VmHWM` процессов `node`/Chrome;
   - CPU: `CPUPerc` из того же опроса (100% = 1 ядро) или дельта `cpu.stat`;
   - OOM/рестарты: `docker inspect reels-worker --format '{{.State.OOMKilled}} {{.RestartCount}}'`;
   - `/health/ready` (200, worker online) и отсутствие деградации S1–S3;
   - ffprobe результата: 1080×1920, 30 fps, H.264, длительность 30 с, аудио только
     `with_music` и только выбранный трек.
3. Сравнение с ffmpeg: тем же образом и на том же VPS отрендерить эквивалентный
   30-с 1080×1920/30 fps H.264 ролик ffmpeg-путём (benchmark-only, не подмена
   Remotion), замерить wall-time/peak RSS/CPU теми же командами, сравнить качество
   визуально/по кадрам. Цифры и условия — в отчёт без секретов/ПД.
4. Записать вывод в `learn/final-project/devops.md`/этот runbook, обновить решение по
   `mem_limit`/render-worker и отразить его в Compose/runbook. Пока замер не выполнен,
   решение из §20.2 остаётся предварительным; S35-19 не pass.

### 20.5 Добавление шаблона и фиксированного медиа

- Только owner через web/API: загрузка `POST /v1/template-media` (multipart `file`,
  `kind`, `rights`, `rights_basis`, `rights_confirmed`, `Idempotency-Key`) → приватный
  S3 (`S3_MEDIA_PREFIX`), метаданные/checksum в БД. `author` — 403; прямой доступ к
  S3/БД в обход API не использовать (теряются права/checksum/валидация).
- Лимиты — env `TEMPLATE_MEDIA_MAX_IMAGE_BYTES`, `TEMPLATE_MEDIA_MAX_VIDEO_BYTES`,
  `TEMPLATE_MEDIA_MAX_IMAGE_SIDE_PX`, `TEMPLATE_MEDIA_MAX_VIDEO_DURATION_SEC`,
  `TEMPLATE_MEDIA_ALLOWED_IMAGE_MIME`, `TEMPLATE_MEDIA_ALLOWED_VIDEO_MIME` (имена в
  `.env.example`, значения по умолчанию — TZ §11: 10 MB / 100 MB / 4096 px / 30 с,
  jpeg/png/webp, mp4/webm).
- Версия шаблона 4 типов создаётся owner-API/UI с `composition_type` и `composition`
  (сцены, слоты, медиа `asset_id`+checksum, `design_code_version=design-code.v4` для
  активных seed-версий всех 4 типов; v1/v2/v3 остаются историей; v2 поддерживает list-роль,
  quote 48–88/5–6, source/caption двумя зонами B, CTA 42–72/3; v3 — hook 3 строки/60,
  main 6 строк/120 и per-slot `maxChars`);
  активация/архив — owner. Медиа всегда без звука (`mute=true`), используются только
  из версии шаблона; новых типов и AI-конвейера нет — новая композиция требует кода и
  пересборки образа, новая версия того же типа — только конфиг.
- Медиа/права/черновики не удалять; архив не удаляет файл; используемые медиа не
  менять, замена — новый ассет/новая версия.

### 20.6 Запуск и отладка

- Проверить образ/контейнер: `docker compose exec -T worker sh -c 'cat /app/remotion-bundle/bundle-info.json; /opt/chrome-headless-shell/chrome-headless-shell --version; ls /usr/share/fonts/truetype/{dejavu,liberation}'`.
- Перед выкладкой: `CI=true pnpm --filter @reels/remotion run test:render` (локально/в
  CI) с `REMOTION_BUNDLE_DIR`, `REMOTION_CHROMIUM_PATH`; `pnpm --filter @reels/remotion
  run test:unit`; `pnpm --filter @reels/api typecheck`.
- По коду ошибки:
  - `RENDER_FAILED` «REMOTION_BUNDLE_DIR не задан/не найден», нет `index.html`/
    `bundle-info.json` — проверить env и содержимое `/app/remotion-bundle`;
  - `RENDER_FAILED` про `REMOTION_CHROMIUM_PATH` — путь/симлинк/исполняемость;
    `--version` должен печатать версию Chrome; без браузера рендер не запускается;
  - падение Chrome в контейнере — проверить non-root, `shm_size`/`/dev/shm`, логи
    worker; `REMOTION_DISABLE_SANDBOX=true` — только с зафиксированным риском;
  - `TEXT_OVERFLOW`/`TEMPLATE_*`/`COMPOSITION_UNSUPPORTED` — контент/конфиг/медиа, а
    не образ; исправлять через owner-API/UI;
  - `RENDER_TIMEOUT` — фактический замер; не уменьшать таймаут и не менять движок
    молча;
  - OOM/рестарты — §20.2/§20.4, решение по лимиту/render-worker.
- Временные каталоги (`RENDER_TMP_DIR`, копия бандла `remotion-serve`, медиа) должны
  очищаться при успехе и ошибке; частичный файл не `ready`. Логи — JSON, без секретов,
  полных текстов/ПД и `storage_key`.

### 20.7 Лицензии

- **Remotion** (`node_modules/remotion/LICENSE.md`): бесплатная лицензия для частного
  лица, некоммерческой организации и for-profit организации до 3 сотрудников;
  иное использование требует Company License. Текущий проект — до 3 человек/частное
  использование; при изменении юридического лица/размера команды — отдельное решение
  пользователя (не считать автоматически бесплатным). Исходники/лицензия — в
  `node_modules/remotion`; удалять/перепубликовать без соблюдения лицензии нельзя.
- **Chromium / Chrome Headless Shell**: Chromium — BSD-3-Clause и сторонние лицензии
  (third-party licenses/NOTICE в сборке); закреплённый в образе бинарник — сборка
  Remotion для тестирования, не Chrome для конечного пользователя. Не публиковать
  браузер/порт наружу; при распространении образа/исходников сохранять лицензии/
  уведомления. Полный юридический аудит не выполнялся.
- **Шрифты**: `DejaVu Sans` (DejaVu Fonts License, на основе Bitstream Vera; изменения
  DejaVu — public domain) и `Liberation Sans` (SIL Open Font License 1.1); ставятся
  из пакетов `fonts-dejavu-core`/`fonts-liberation` и вкладываются в бандл. Внешние/
  неизвестные шрифты не подключать; отсутствие глифов/шрифта — ошибка шаблона.
- Лицензии проверены чтением файлов пакетов/исходников, а не юридическим заключением;
  для коммерческого использования вне условий Remotion — отдельное решение
  пользователя до эксплуатации.

### 20.8 Что не проверено

- Сборка образа с Remotion/Chrome/fonts через Docker, `docker compose config/up`,
  работа Chromium в контейнере, проверка образа `--network none`, CI-шаги
  (verify/images), размер образа — в среде DevOps нет Docker/VPS; эти проверки
  подготовлены, но не выполнены.
- Замер 30-с ролика (wall-time/peak RSS/CPU/размер образа, сравнение с ffmpeg),
  поведение на VPS 4 vCPU/8 GB, OOM/рестарты, `shm_size`, sandbox в production —
  blocked (S35-19).
- Owner-данные 4 типов/медиа, реальные рендеры и приватный S3, demo — зона
  тестировщика/владельца; на 2026-12-18 не подтверждены.
- Лицензионный аудит Chromium/третьих лиц и окончательная правовая оценка Remotion —
  не выполнялись; вывод в §20.7 — техническая фиксация, а не юридическое заключение.

## 21. Media-RAG (ADR-025, storyboard.v3): деплой, env, seed/импорт и замер VPS

Основа: `learn/final-project/tz-media-rag.md`, `amendments/2026-12-20-media-rag-adr-025.md`,
`docs/architecture.md` §12/§24, `apps/api/src/config.ts`, `infra/.env.example`.
Дата: 2026-12-20. Статус: **инфраструктура подготовлена, пакет закоммичен; push в `main`
и деплой на VPS не выполнялись** (нужна прямая команда владельца). Пулы и медиа не
загружены, замеры на VPS не выполнены. `.env` не читался/не печатался; секреты — только
имена.

### 21.1 Миграция 0013 и bootstrap

- `apps/api/drizzle/0013_media_rag.sql` — аддитивная: nullable `jobs.storyboard_engine`,
  таблицы `media_assets`, `media_asset_texts`, `media_search_index`, CHECK/UNIQUE/индексы
  (включая GIN по `search_tsv`) и `embedding_e5 vector(768)`. Запись есть в
  `apps/api/drizzle/meta/_journal.json` (`idx: 13`), поэтому штатный Drizzle migrator
  применяет её автоматически.
- Deploy (`infra/scripts/deploy-vps.sh`, `migrate_and_seed`) выполняет `db:migrate`
  образом новой версии до переключения стека, затем идемпотентный `db:seed`. Bootstrap
  вызывает тот же deploy. Повторный deploy/seed идемпотентен; старые таблицы, job,
  снимки, `template_media`/`music_tracks` не переписываются; downgrade миграций не
  автоматический.
- CI `verify`: миграции и seed на чистой БД дважды; в тот же путь входит 0013.
- Проверка на VPS после деплоя (root, read-only; значения `.env` не печатать):

```bash
cd /opt/reels-factory
export IMAGE_TAG="$(cat state/current)"
docker compose --env-file .env exec -T postgres sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\dt media_*"'
docker compose --env-file .env exec -T postgres sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\d jobs"' | grep storyboard_engine
```

- Локально в этом заходе: `pnpm --filter @reels/api typecheck` — exit 0; unit —
  192/192; генерация contract/OpenAPI/api-client дважды дала одинаковые SHA-256
  (`packages/contracts/openapi.json`, `packages/api-client/src/types.gen.ts`).
  Integration 92/92 — по отчёту разработчика/тестировщика; DevOps полный integration
  в этом заходе не перезапускал (нет локальной тестовой БД/CI runner).

### 21.2 Env (только имена)

Новые имена из `apps/api/src/config.ts` (значения — только root-only VPS `.env`;
пороги — по golden set/замеру; значения по умолчанию — в коде, в `.env.example` не
дублируются):

```
S3_MEDIA_LIBRARY_PREFIX
MEDIA_IMPORT_MAX_FILE_BYTES
MEDIA_IMPORT_MAX_BATCH_FILES
MEDIA_IMPORT_ALLOWED_IMAGE_MIME
MEDIA_IMPORT_ALLOWED_VIDEO_MIME
MEDIA_IMPORT_ALLOWED_AUDIO_MIME
MEDIA_CANDIDATE_LIMIT
RRF_K
MEDIA_VECTOR_MIN_SCORE
MEDIA_LEXICAL_MIN_RANK
MEDIA_MUSIC_MIN_SCORE
MEDIA_SEARCH_TIMEOUT_MS
STORYBOARD_MAX_TOOL_CALLS
STORYBOARD_MAX_ROUNDS
STORYBOARD_TIMEOUT_MS
```

- `S3_MEDIA_LIBRARY_PREFIX` — отдельный приватный префикс медиа-пулов; не путать с
  `S3_PREFIX` (RAG) и `S3_MEDIA_PREFIX` (фиксированные медиа S3.5). Все три существуют
  одновременно.
- Переиспользуются существующие `EMBEDDING_*` (local e5-base/768), `S3_*`,
  `LLM_*/AI_*`, `AI_MAX_ATTEMPTS`, `AI_DAILY_BUDGET_USD`; `OPENAI_API_KEY` не требуется.
  Новых секретов/сервисов нет. Compose передаёт `.env` в `api`/`worker` через
  `env_file`; новые имена при необходимости задаются в том же `.env`.
- Секреты и значения не выводить в логи/отчёты; `.env` не читать и не печатать.

### 21.3 CI

- Новые unit/integration-тесты уже включены в `apps/api/tests/unit/all.test.ts` и
  `tests/integration/all.test.ts` (`media-rag`, `fix21-old-template-job`), поэтому
  штатные `pnpm test` / `pnpm test:worker-redelivery` в `verify` их подхватывают. CI
  использует fake LLM/embeddings и тестовый MinIO; production-ключи не нужны.
- `contract:check` сравнивает перегенерированные OpenAPI/api-client с коммитом; файлы
  перегенерированы и детерминированы; после коммита пакета проверка выполнена — exit 0.
  CI-прогон после push — обязательная проверка.
- `images` собирает API/worker-образ с миграцией `0013` и CLI `media:import`; в
  verify-шаг образа добавлены проверки `/app/apps/api/drizzle/0013_media_rag.sql` и
  `/app/apps/api/dist/scripts/import-media-library.js`. Новых сервисов/секретов нет.
- CI в этом заходе не запускался (push не выполнялся).

### 21.4 Seed 4 шаблонов `llm_tools`

- `db:seed` в deploy создаёт 4 активных Media-RAG-шаблона (по одному на тип из
  `SEED_MEDIA_RAG_TEMPLATE_IDS`) с `storyboard_mode="llm_tools"`, `design-code.v4`,
  версией v1; старые шаблоны/версии не переписываются. Повторный seed идемпотентен.
- Отдельный seed-шаг не нужен: deploy выполняет его до старта нового API. Проверка:
  owner-API `GET /v1/templates` (4 активных шаблона с `storyboard_mode=llm_tools`) или
  read-only SQL. После seed новые job идут только по `llm_tools`-версии; job по старым
  активным S3.5-шаблонам отклоняется на создании — это ожидаемое поведение ADR-025.
- При ручном повторном seed (root, текущий тег):

```bash
cd /opt/reels-factory
export IMAGE_TAG="$(cat state/current)"
docker compose --env-file .env run --rm --no-deps -T api \
  pnpm --filter ./apps/api db:seed
```

  Вывод не содержит секретов; `.env`/пароли не печатать.

### 21.5 Импорт медиа-пулов (owner, один раз на VPS)

Пулы не входят в образ и не загружены. API/worker не скачивают медиа из внешней сети:
файлы заранее кладёт owner на VPS, CLI читает их из смонтированного read-only каталога и
передаёт в тот же сервис импорта, что и owner-API.

1. Подготовить root-only каталог на VPS (вне git/образа), например
   `/opt/reels-factory/media-pools/`, с файлами и manifest. В manifest `file` — абсолютный
   путь внутри контейнера `/media/...`; `kind`/`source` — из допустимых значений
   Media-RAG; `metadata` — язык, тексты, `rights_confirmed`/`owner_risk` и basis,
   license/attribution и т.п. Права: без `rights_confirmed` или явного `owner_risk` ассет
   не станет активным/поисковым; для Telegram/300 mp3 использовать
   `owner_risk` с basis, не подделывать `rights_confirmed`.
2. Убедиться, что стек поднят, MinIO/PG healthy, owner-пользователь создан seed'ом
   (`SEED_OWNER_EMAIL`), на диске достаточно места под пул. Пулы можно разбить на
   несколько manifest (ориентир — лимит `MEDIA_IMPORT_MAX_BATCH_FILES`), чтобы ограничить
   время/память и получить промежуточный итог. Формат manifest:

```json
{
  "entries": [
    {
      "file": "/media/telegram-original/0001.mp4",
      "kind": "video_meme",
      "source": "telegram-original",
      "mime": "video/mp4",
      "metadata": { "language": "ru", "owner_risk": true, "owner_risk_basis": "..." }
    }
  ]
}
```

3. Запуск CLI от root на VPS (одноразовый контейнер API-образа; имя фиксируется для
   наблюдения за RAM, каталог пулов монтируется read-only):

```bash
cd /opt/reels-factory
export IMAGE_TAG="$(cat state/current)"
docker compose --env-file .env run --rm --no-deps -T \
  --name reels-media-import \
  -v /opt/reels-factory/media-pools:/media:ro \
  api pnpm --filter ./apps/api media:import /media/<pool>/manifest.json
```

4. CLI печатает JSON-сводку `created/duplicates/failed` и при ошибках завершается с
   кодом 1; повторы идемпотентны по `source+checksum` (дубли не создаются). Ошибки
   `MEDIA_IMPORT_FAILED`/`MEDIA_INDEX_FAILED` — ассет не активен; исправить причину и
   повторить. Пул не смешивать с `template_media`/`music_tracks`.
5. Проверить через owner-API `/v1/media-library/assets` (`status=active`, `kind`,
   `source`) и пробным tool-поиском/owner-диагностикой; убедиться, что `storage_key` и
   прямые URL наружу не отдаются, а файлы лежат в приватном
   `S3_MEDIA_LIBRARY_PREFIX` существующего bucket.
6. Копию/бэкап 12 ГБ медиа не делает `pg_dump`: автоматического объектного бэкапа нет.
   Либо настроить копирование S3-префикса/volume, либо принять повторный импорт; не
   удалять `minio_data`.

### 21.6 VPS 8 GB: RAM, CPU, диск и замер

- Решение владельца: VPS расширяется до **8 GB RAM**; GPU не нужен. Текущие лимиты
  Compose: postgres 1g, minio 512m, api 1536m, worker 2560m, caddy 256m,
  prometheus 512m, grafana 512m, observer 512m — сумма ≈ 7,25 GB. Media-RAG не добавляет
  сервис: поиск/индексация/ONNX e5 работают в API и worker (как в S3/S3.5), импорт — в
  одноразовом API-контейнере. Лимиты **не менялись** до VPS-замера.
- Диск: полный пул — около 7,4 тыс. ассетов (300 mp3 + Telegram до дедупа 1539 +
  Russian Meme 545 + COCO 5000); ориентир медиа — **~12 GB** (не измерено). Плюс
  индексы в PostgreSQL, образы, бэкапы, логи. Перед импортом проверить `df -h / /var/lib/docker /opt/reels-factory`;
  держать запас сверх 12 GB; не удалять volumes и не делать clean bootstrap без копии.
  Целевой диск контура — 120+ GB.
- План замера (после деплоя и до/во время/после импорта; цифры не выдавать за pass до
  выполнения):
  1. `nproc`, `free -m`, `df -h`, `docker compose ps` — зафиксировать конфигурацию.
  2. Idle после `readiness` (API/worker с загруженной e5): `docker stats --no-stream`
     для `reels-api`/`reels-worker`; записать RSS/CPU.
  3. Во время импорта (контейнер `reels-media-import`): периодически
     `docker stats --no-stream reels-media-import`, затем
     `docker inspect reels-media-import --format '{{.State.OOMKilled}} {{.RestartCount}}'`;
     зафиксировать пик RSS/CPU и время.
  4. Во время 4 tool-поисков и storyboard-этапа (реальный DeepSeek/e5): RSS/CPU
     `reels-api`/`reels-worker`, p95 поиска, отсутствие деградации `/health/ready`,
     OOM/рестартов. События/метрики — без `storage_key`/секретов.
  5. После импорта — `df -h`, `docker system df -v`, размер `minio_data`; запись в
     `learn/final-project/devops.md` и обновление лимитов/решения при необходимости.
- Условие пересмотра: OOM/пик выше лимита/деградация readiness или поиска — остановить
  импорт, уменьшить порцию, не отключать проверки/лимиты молча; менять `mem_limit` или
  вводить отдельный процесс — только явным решением после замера. Меньше 8 GB и
  `minio_data` без бэкапа — риск.

### 21.7 Деплой, откат и что не проверено

- План: владелец даёт прямую команду на push → CI `verify`/`images`/`deploy`; перед
  рискованным шагом — `sudo /usr/local/sbin/reels-backup`; deploy применяет 0013 и seed,
  затем health/smoke. После деплоя проверить миграцию/4 шаблона, затем импортировать
  пулы и выполнить замер. Push/деплой в этом заходе **не выполнялись**.
- Откат возвращает образы api/web; миграция 0013 аддитивная и остаётся (forward-only),
  `minio_data` сохраняется. Автоматический откат — по существующей процедуре
  `reels-deploy rollback`/workflow; несовместимая миграция — ручное восстановление БД.
- Не проверено на VPS: применение 0013, наличие 4 `llm_tools`-шаблонов, импорт пулов и
  права/`owner_risk`, приватный S3-префикс, реальный e5/DeepSeek tool-loop, p95/RAM/CPU/
  диск, OOM/рестарты, откат после 0013, CI после push. Всё это — `blocked` до прогона
  на VPS/CI; подготовка не считается pass.
- 2026-12-20 23:35: после push владельца deploy `2d7a455` дошёл до `db:migrate` +
  `db:seed` и упал на seed (MinIO HTTP 507); стек не переключён, production остался на
  `be616c7`. Причина — заполненный корневой диск; разбор и восстановление — §22.
  `db:migrate` выполнился (0013 применена, forward-only); seed-транзакция откатила
  БД-часть, поэтому 4 `llm_tools`-шаблона не подтверждены — проверить после retry.

## 22. Инцидент: MinIO HTTP 507 (insufficient storage) / заполненный корневой диск

Дата: 2026-12-20. Основание: провал deploy `2d7a455` на шаге `reels-deploy migrate and
seed` (`seed: failed S3/MinIO вернул HTTP 507`, stack was not switched). Диагностика
выполнена read-only через deploy-пользователя; `.env` не читался, секреты не выводились.
Root-команды не выполнялись: deploy-пользователь не входит в группу `docker`, а его sudo
разрешён только для `reels-deploy current|deploy|rollback`.

Факты на VPS (2026-12-20 23:35–23:55 MSK):

- `/dev/sda1` (63G ext4, `/`) — 61G used, 255M avail, **100%**.
- `/dev/sdb` (80G) присутствует, но не размечен и не смонтирован: `lsblk` без
  `FSTYPE`/`MOUNTPOINT`, `blkid`/`lsblk -f` пусты. Это тот самый второй диск; в работе он
  не участвует.
- Вне `/var/lib/docker` занято ~1,9 GB (`/usr` ~1,4 GB, `/var` ~0,4 GB, `/boot` 90 MB).
  `/var/lib/docker` лежит на корневом диске (root-only); ~59 GB разницы приходится на
  Docker. Точная разбивка — `docker system df -v` и `du -sh /var/lib/docker/*` (root).
- RAM: 5919 MB, 2 vCPU, swap 0 — это не 8 GB; лимиты Compose суммарно ~7,25 GB. Для
  импорта пулов ~12 GB и замера §21.6 это отдельный риск, не причина 507.
- Production не переключён: `reels-deploy current` = `be616c7…`; `/api/health/ready` —
  200, commit `be616c7…`, checks `config/database/migrations/queue/embeddings/s3 = ok`,
  worker online.

### 22.1 Механика 507 и связь с media-RAG

- Порядок deploy (`infra/scripts/deploy-vps.sh`): pull образов → `postgres`/`minio` +
  bucket → проверка e5 → `db:migrate` → `db:seed` → `compose up` → readiness. Провал на
  `db:seed` означает, что `db:migrate` выполнился; 0013 должна быть применена (forward-only),
  прямого SQL-подтверждения из deploy-сессии нет — проверить после root-доступа (§21.1).
- `db:seed` действительно пишет в MinIO, но не из-за media-RAG: `run-seed.ts` передаёт
  `S3ObjectStorage` и `S3_MEDIA_PREFIX`, а `seed.ts` вызывает `seedFix03dMedia` — это
  37 курируемых медиа S3.5/fix-03d (каталог 39 файлов, 2,9 MB) по стабильным ключам
  `templates/<profile>/<id>/source.*`. Загрузка появилась в `c25b6d6` (Sprint 3.5); в
  S2/S3 seed бинарники в MinIO не загружал.
- Media-RAG (`462b6bc`) в seed добавляет только 4 активных `llm_tools`-шаблона и их версии
  в БД (`SEED_MEDIA_RAG_TEMPLATES`); S3 не затрагивается. Миграция 0013 — аддитивная, только
  БД. Причина 507 — не 0013, не 4 шаблона и не seed-код.
- MinIO отвечает 507 (`XMinioStorageFull`) при нехватке свободного места на drive:
  255 MB из 63 GB (0,4%) — ниже порога. Квота бакета в `infra/` не задаётся; `minio-init`
  только создаёт приватный bucket и проверяет публичную политику. Пустой/неверный bucket
  дал бы другую ошибку (404/403), а не 507. Правка seed не требуется.
- Образы по SHA копятся: `deploy-vps.sh` и CI их не удаляют; по handoff известно не
  менее 13 production-тегов (`bef7569`…`be616c7`). Замер диагностического образа с
  quantized e5 — 1912 MiB (`infra/model/e5-base.lock`); production API-образ содержит
  дополнительно ffmpeg, Chrome, бандл и node_modules, его размер — по `docker image ls`/
  `docker system df -v`. Это основная гипотеза накопления; окончательно — по
  `docker system df -v`.
  Возможны также `minio_data`/логи/`prometheus_data`, но пулы не импортированы,
  seed-медиа 2,9 MB.

### 22.2 Диагностика (root, read-only)

Использовать root-консоль провайдера (root SSH после bootstrap закрыт). Готовый скрипт:
`infra/scripts/disk-report.sh` — только чтение, ничего не удаляет и не печатает значения
`.env`; запускать `bash disk-report.sh` от root. На VPS скрипт должен попасть с LF (как и
`prune-old-images.sh`): при архивировании из Windows использовать
`git -c core.autocrlf=false archive …`, CRLF-копию не запускать. Эквивалентные команды:

```bash
cd /opt/reels-factory
df -hT / /var/lib/docker /opt/reels-factory /tmp
df -i /
lsblk -o NAME,SIZE,TYPE,FSTYPE,LABEL,MOUNTPOINT
cat state/current; cat state/previous
docker system df -v
docker image ls --format '{{.Repository}}:{{.Tag}}\t{{.Size}}\t{{.CreatedAt}}'
docker volume ls
docker volume inspect reels-factory_minio_data --format '{{.Mountpoint}}' 2>/dev/null || true
docker inspect reels-minio --format '{{json .Mounts}}'
docker inspect reels-minio --format 'status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} restarts={{.RestartCount}} oom={{.State.OOMKilled}}'
docker logs --tail 300 reels-minio 2>&1 | grep -iE 'space|full|507|insufficient|quota|no space left|error' | tail -n 80
du -sh /var/lib/docker/* /var/lib/docker/volumes/* 2>/dev/null | sort -h
```

- MinIO drive: `docker inspect reels-minio` (mounts/restart/OOM), `docker volume inspect`
  и `du -sh` каталога volume, `docker logs reels-minio` (искать `Storage backend has
  reached its minimum free drive threshold`, `no space left on device`, `XMinioStorageFull`).
- MinIO quota: в репозитории квота не настраивается. Если `mc` есть в образе MinIO,
  `disk-report.sh` дополнительно выполнит `mc admin info`/`mc quota info` с root-учёткой
  внутри контейнера (значения не печатаются). Если `mc` нет — квоту проверить нечем, но
  при 100% корневого диска это не требуется для вывода.
- Удалённые, но открытые файлы: `lsof +L1` (root); скрипт выводит top-40, если `lsof` есть.
- `df` показывает 100%, а `du` не объясняет разницу: проверить `docker system df -v`,
  `lsof +L1`, журнал/логи (`journalctl --disk-usage`).

### 22.3 Немедленная очистка (root, без удаления данных)

**Не выполнять:** `docker volume prune`, `docker system prune --volumes`,
`docker compose down -v`, `rm -rf /var/lib/docker/volumes/*`, удаление `minio_data`,
`/opt/reels-factory/backups`, БД; не делать `docker rmi` текущих образов. Тома, БД и
объекты MinIO не трогать.

Скрипт `infra/scripts/prune-old-images.sh` (dry-run по умолчанию) удаляет только старые
40-hex теги `API_IMAGE`/`WEB_IMAGE`, сохраняя `state/current`, `state/previous` и
`--keep`; без `--force`, тома не затрагивает:

```bash
# на VPS от root, скрипт из infra/scripts/
bash prune-old-images.sh
bash prune-old-images.sh --keep 2d7a45536db68bc2e9d20909820a48b17747b639 --apply
df -h /
docker system df
```

Эквивалент без файла (root; значения `.env` не печатаются):

```bash
cd /opt/reels-factory
set -a; . ./.env; set +a
keep="$(cat state/current 2>/dev/null || true) $(cat state/previous 2>/dev/null || true) 2d7a45536db68bc2e9d20909820a48b17747b639"
docker image ls --format '{{.Repository}} {{.Tag}}' \
  | awk -v api="$API_IMAGE" -v web="$WEB_IMAGE" -v keep="$keep" '
      BEGIN { n=split(keep,k," "); for (i=1;i<=n;i++) keep_set[k[i]]=1 }
      ($1==api || $1==web) && length($2)==40 && $2 ~ /^[0-9a-f]+$/ && !($2 in keep_set) { print $1 ":" $2 }
    ' > /tmp/reels-old-images.txt
cat /tmp/reels-old-images.txt
while IFS= read -r image; do docker rmi "$image" || true; done < /tmp/reels-old-images.txt
docker image prune -f
df -h /
```

- Проверить список до `docker rmi`. После очистки убедиться, что `docker ps` показывает
  текущие контейнеры, а `curl -fsS https://<домен>/api/health/ready` — 200; удаление
  старых тегов не должно менять работающий стек.
- Цель — освободить заметный запас (ориентир: ≥5–10 GB и не менее 10% диска) до
  повторного deploy. Если освободилось мало, значит основной объём не в образах: смотреть
  `docker system df -v`; данные (`minio_data`, PostgreSQL, Prometheus) не удалять, а
  переносить на второй диск (§22.4).
- Если очистка образов не даёт места и/или `minio_data` неожиданно велик — не чистить
  тома, переходить к расширению/переносу (нужен root и окно обслуживания).

### 22.4 Второй диск 80G — постоянное решение (решение владельца)

Рекомендуется использовать пустой `/dev/sdb` 80G: он уже подключён, но не размечен.
Цель — перенести Docker data-root (образы + volumes, включая `minio_data`) на него,
оставив корневой диск для ОС. Это особенно важно до импорта пулов ~12 GB (§21.5) и
накопления новых образов. Альтернатива — увеличить корневой диск у провайдера
(например, до 120+ GB) и расширить ext4; выбор за владельцем, но текущий второй диск
уже оплачен/подключён.

Работы — в окно обслуживания, root-консоль. **Форматирование `/dev/sdb` уничтожает его
содержимое**; сначала убедиться, что это именно пустой 80G-диск:

```bash
lsblk -o NAME,SIZE,FSTYPE,MOUNTPOINT
blkid /dev/sdb   # должен быть пустым
```

Порядок (рекомендуемый; перед переносом сделать `reels-backup` и сохранить копию БД вне
корня, если возможно):

```bash
# 1. Остановить приложение и Docker; не перезагружать VPS во время копирования.
systemctl stop reels-factory.service reels-watchdog.timer reels-backup.timer
systemctl stop docker docker.socket containerd

# 2. Создать ext4 на пустом sdb (ТОЛЬКО после проверки lsblk/blkid!).
mkfs.ext4 -L reels-docker /dev/sdb

# 3. Убрать старый Docker-каталог в сторону на время копирования.
mv /var/lib/docker /var/lib/docker.old
mkdir /var/lib/docker

# 4. Смонтировать sdb как /var/lib/docker и скопировать данные.
mount /dev/sdb /var/lib/docker
cp -a /var/lib/docker.old/. /var/lib/docker/

# 5. Прописать mount в fstab по UUID; сначала проверить, что строка не дублируется.
uuid="$(blkid -s UUID -o value /dev/sdb)"
printf 'UUID=%s /var/lib/docker ext4 defaults,noatime 0 2\n' "$uuid" >> /etc/fstab
mount -a
findmnt /var/lib/docker
```

- После копирования сравнить размеры/ключевые каталоги (`du -sh /var/lib/docker.old
  /var/lib/docker`, `ls /var/lib/docker/volumes`), затем запустить `containerd`/`docker`,
  проверить `docker ps -a`, `docker volume ls`, стартовать `reels-factory.service` и
  проверить `/api/health/ready` и контейнеры. На время проверки старый каталог
  `/var/lib/docker.old` не удалять; удалить только после успешного deploy/проверки и
  (желательно) перезагрузки VPS, убедившись, что диск смонтирован до Docker.
- Проверить, что `docker volume inspect reels-factory_minio_data` (или фактическое имя
  volume) показывает путь внутри смонтированного sdb, а `minio_data` на месте. Не
  запускать `docker compose down -v`.
- До перезагрузки убедиться, что `fstab` верен: ошибка в строке может оставить `/var/lib/docker`
  пустым при старте. Держать `/var/lib/docker.old` до подтверждённого старта.
- Если перенос всего data-root на сетевой SSD нежелателен (latency для PostgreSQL),
  допустим вариант «Docker-образы и MinIO на sdb, PostgreSQL на локальном диске», но он
  требует отдельного изменения compose/volume и ревью; в этом заходе не реализуется.
- После переноса проверить свободное место уже на sdb (`df -h /var/lib/docker`) и
  заложить запас под 12 GB пулов/рендеры/бэкапы. Без переноса/расширения импорт пулов
  начинать нельзя: 507 повторится и во время импорта может упасть уже не seed, а API.

### 22.5 Повторный deploy 2d7a455 и smoke (после очистки)

1. Убедиться, что `df -h /` больше не 100% и есть запас; `docker ps` — текущий стек
   (be616c7) жив; `curl https://<домен>/api/health/ready` — 200 (можно проверить до retry).
2. Запустить deploy `2d7a45536db68bc2e9d20909820a48b17747b639`: в GitHub Actions →
   `ci-cd` → `Run workflow` (ветка `main`) с `deploy_sha=2d7a45536db68bc2e9d20909820a48b17747b639`
   (verify/images будут пропущены; deploy/smoke выполнятся), либо перезапустить упавший
   deploy-job того же run. Образы 2d7a455 уже собраны в GHCR; локальный кэш 2d7a455
   сохранён в `--keep`. Повторный `db:migrate` идемпотентен; 0013, если применена, повторно
   не сломает БД; `db:seed` должен пройти, если MinIO снова может писать.
3. Проверить после deploy: `reels-deploy current` = `2d7a455…`; readiness 200 с этим
   `commit`; checks ok; worker online; web 200; `/api/v1/me` без токена — 401;
   `/api/metrics` — 404 (как в §21.7/предыдущих smoke).
4. Проверить 0013 и 4 шаблона (root, значения `.env` не печатать; команды из §21.1/§21.4):

```bash
cd /opt/reels-factory
export IMAGE_TAG="$(cat state/current)"
docker compose --env-file .env exec -T postgres sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\dt media_*"'
docker compose --env-file .env exec -T postgres sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\d jobs"' | grep storyboard_engine
docker compose --env-file .env exec -T postgres sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
select id, title, version, schema->>'storyboard_mode' as mode, status
from templates
where schema->>'storyboard_mode' = 'llm_tools'
order by title;
SQL
```

- Если `seed` снова упал на S3: сразу смотреть `df -h`, `docker system df -v` и
  `docker logs --tail 300 reels-minio`; не менять seed и не удалять volumes. Если 507
  повторился после освобождения места — причина не в свободном месте, а в другом
  ограничении (квота/права/диск-политика), идти по §22.2.
- Предупреждение: 0013 остаётся применённой даже при неудачном deploy; откат образов
  не откатывает миграцию. Перед рискованными операциями — `sudo /usr/local/sbin/reels-backup`.

### 22.6 Профилактика (после восстановления, отдельным изменением)

- Добавить в `reels-deploy` (и/или CI) retention локальных образов: после успешного
  переключения оставлять `current` и `previous` (плюс, при необходимости, целевой тег),
  удалять остальные SHA-теги `API_IMAGE`/`WEB_IMAGE`; не трогать volumes.
- Добавить preflight-проверку свободного места (например, отказ с явным сообщением до
  `docker compose pull`/migrate, если доступно меньше заданного порога). Сейчас при
  заполненном диске ошибка всплывает как 507 на seed, что маскирует причину.
- Добавить disk-usage/mount-алерт (watchdog/observer) по `/` и `/var/lib/docker`; после
  переноса — по `/dev/sdb`. Проверять не только `df`, но и наличие смонтированного
  второго диска.
- Эти изменения требуют правки `infra/` и повторного root bootstrap; в этом заходе
  (диагностика) не применялись. `prune-old-images.sh`/`disk-report.sh` можно использовать
  вручную уже сейчас; автоматический запуск появится только после отдельного решения.

### 22.7 Что не проверено / границы

- Root-команды очистки/монтирования не выполнялись: deploy-пользователь не имеет root
  и docker; root SSH закрыт. Ожидается root-консоль владельца.
- Точная разбивка `docker system df -v` (образы vs volumes vs логи) не снята; причина 507
  (корневой диск 100%) подтверждена, доминирование образов — обоснованная гипотеза по
  числу известных production-тегов (не менее 13) и тому, что даже диагностический
  e5-образ — 1912 MiB; production API-образ содержит дополнительно ffmpeg/Chrome/бандл/
  node_modules, его размер — по `docker image ls`. После root-диагностики цифры
  зафиксировать.
- Повторный deploy 2d7a455 и smoke после очистки не выполнялись; импорт пулов и замер
  §21.6 — после диска/деплоя. `.env` не читался, секреты не выводились.

## 23. Sprint 4 (Day 34): роутинг моделей, кэш, лимиты, таймаут очереди

Краткий рабочий контур; полная версия — [infra/RUNBOOK.md](../infra/RUNBOOK.md) §19.
ТЗ — `learn/final-project/tz-day34.md`, сценарии — `scenarios-day34.md`.

Новые env (имена; значения — только VPS `.env`):

- `LLM_MODEL` (`deepseek-v4-pro`), `LLM_CHEAP_MODEL` (`deepseek-flash`; пусто — всё
  на `LLM_MODEL`), один ключ `LLM_API_KEY`, провайдер `deepseek`;
- `AI_INPUT_PRICE_PER_1M_USD`/`AI_OUTPUT_PRICE_PER_1M_USD` и
  `AI_CHEAP_INPUT_PRICE_PER_1M_USD`/`AI_CHEAP_OUTPUT_PRICE_PER_1M_USD` — цена окна
  замера (base: pro 0.66/1.98, flash 0.15/0.60; peak вдвое дороже); peak/off-peak
  автоматически не учитывается;
- `AI_CACHE_ENABLED` (`true` вне fake, `false` при fake), `AI_CACHE_TTL_SEC` (86400),
  `AI_CACHE_MAX_ENTRIES` (10000) — кэш `ai_response_cache` (миграция `0014`, без
  Redis), purge в worker sweep;
- `RATE_LIMIT_AI_PER_MIN` (20; `0` — off; in-process, один API-процесс),
  `AI_CONCURRENCY` (2; 0–16; `0` — off), `AI_QUEUE_WAIT_TIMEOUT_MS` (120000; `0` — off).

Поведение: 429 `RATE_LIMITED` + `Retry-After` на `/v1/jobs`, `/v1/assistant/chat`,
`/v1/style-profile/preview`, `/v1/knowledge/reindex` (+documents/:id/reindex,
revise/select-script); replay `Idempotency-Key` не расходует лимит; 429
`BUDGET_EXCEEDED` дневного бюджета — до создания job (`details{scope:"daily",
resets_at 00:00 UTC, retry_after_sec}`); `queued`-job дольше
`AI_QUEUE_WAIT_TIMEOUT_MS` → `failed` `AI_QUEUE_TIMEOUT` (события `job.failed`,
`ai.queue_timeout`); занятый семафор до дедлайна → `ASSISTANT_TIMEOUT`/`AI_TIMEOUT`
с `reason="ai_queue_busy"`. Коды/события аддитивны: `RATE_LIMITED`,
`AI_QUEUE_TIMEOUT`, `ai.cache.hit`, `ai.queue_timeout`.

Деплой: задать env, обычный deploy (применяет `0014`), рестарт API/worker;
проверка — `/health/ready` 200, контрольный job, `job_events` с фактической
`payload.model`, повторный идентичный job → `ai.cache.hit` cost 0, `/metrics` —
`reels_ai_cache_requests_total`, `reels_ai_queue_timeouts_total`,
`reels_rate_limit_rejected_total`, `reels_ai_semaphore_in_flight`.

Отключение модели (окно 5–10 мин, обратимо): временно `LLM_BASE_URL` на недоступный
адрес в VPS `.env` (несекретное), рестарт API/worker; ожидать job `failed`
`AI_PROVIDER_ERROR`/`AI_TIMEOUT` с `stage`/`attempt`/`trace_id`, assistant 502;
вернуть значение, рестарт, `/health/ready` 200, контрольный job. `LLM_API_KEY` не
печатать и не менять.

Нагрузка: `BASE_URL=... LOADTEST_USER_EMAIL=... LOADTEST_USER_PASSWORD=... NJOBS=30
NCHAT=20 node infra/scripts/day34-loadtest.mjs` (сводка JSON без секретов); при
`RATE_LIMIT_AI_PER_MIN=20` часть 429 ожидаема — для оценки очереди прогон с `0`/`>=N`.
Отчёт/замер — `learn/final-project/day34-report.md`. Не проверено (blocked):
production-прогон с реальным DeepSeek, нагрузка на VPS и отключение модели — нет
согласованного окна/владельца.
