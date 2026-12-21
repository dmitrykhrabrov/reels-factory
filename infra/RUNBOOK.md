# Runbook инфраструктуры Reels Factory — Sprint 1 (Day 31), Sprint 2 (Day 32), Sprint 3 (Day 33), Sprint 3.5 (Remotion) и Sprint 4 (Day 34)

Дата: 2026-12-15. Обновлено: 2026-12-17 (Sprint 2: MinIO/S3, RAG env, fake-режимы
CI, секрет-скан, backlog Day 31); 2026-12-18 (Sprint 3: Prometheus + Grafana +
отдельный observer, Telegram-отчёты/алерты, retention, намеренная поломка;
S2-amendment: локальная ONNX e5-base/768, ffmpeg/ffprobe и модель в API/worker-
образе; Sprint 3.5: Remotion-бандл 4 композиций, Chrome Headless Shell и шрифты с
кириллицей в worker-образе, ресурсы/замер и лицензии — §18); 2026-12-21 (Sprint 4/
Day 34: роутинг моделей pro/flash, цены фактической модели, кэш `ai_response_cache`
(0014), `RATE_LIMIT_AI_PER_MIN`/`AI_CONCURRENCY`/`AI_QUEUE_WAIT_TIMEOUT_MS`,
процедура отключения модели, нагрузочный скрипт — §19). Версия: 1.5.
Основа: `learn/final-project/tz.md` v1.2, `scenarios.md` v1.2,
`learn/final-project/tz-sprint-02.md` v1.0, `scenarios-sprint-02.md` v1.0,
`learn/final-project/tz-sprint-03.md` v1.0, `scenarios-sprint-03.md` v1.0,
`learn/final-project/tz-sprint-3.5.md` v1.1, `scenarios-sprint-3.5.md` v1.1,
`learn/final-project/amendments/2026-12-18-rag-e5-base.md`,
`docs/architecture.md` §21/§22 (ADR-023), `learn/roles/devops.md`.
Документ относится к `infra/` и `.github/workflows/`. Код приложения, контракт и
документы (`apps/`, `packages/`, `docs/`, `learn/`) вне зоны DevOps; S2-инфраструктура
не меняет S1-API/контракт и не содержит Redis.

Границы: `api`, `worker`, `postgres` (pgvector), `caddy`, `minio` (S2),
`prometheus`, `grafana`, `observer` (S3); web-статика в образе Caddy на том же
домене. MinIO/S3 хранит RAG-документы (S2) и приватные S3-медиа (S3), приватный
bucket, внутренняя сеть. S1/S2-контур сохранён; добавлены ffmpeg/ffprobe и
локальная ONNX-модель e5-base/768 в API/worker-образ, Prometheus/Grafana и
отдельный процесс observer; Redis, Alertmanager, ClickHouse, внешние SaaS, второй
профиль, автопубликация не добавляются. APK всегда собирается в CI как standalone
release; release-подпись — при наличии keystore, иначе подпись debug-keystore
(`debug-signed release`) с явной пометкой. Реальный деплой S3, сборка образа с
моделью, Prometheus/Grafana/observer live, Telegram и намеренная поломка в этом
заходе не выполнялись: deploy отложен до тестировщика и прямой команды
пользователя. Действующая S2-amendment 2026-12-18: production embeddings —
локальная ONNX e5-base/768, OpenAI embeddings не используются, `OPENAI_API_KEY`
для них не требуется (`learn/final-project/amendments/2026-12-18-rag-e5-base.md`).
S3-подробности — §17.

## 1. Состав инфраструктуры

| Сервис | Образ | Порты | Health | Примечание |
|---|---|---|---|---|
| `postgres` | `pgvector/pgvector:pg16` | не публикуется | `pg_isready` | volume `postgres_data`; init SQL создаёт расширение `vector` |
| `minio` | `${MINIO_IMAGE:-bitnamilegacy/minio:2025.7.23-debian-12-r5}` | не публикуется (только `backend`, port 9000) | `/minio/health/live` | S2: volume `minio_data` в `/bitnami/minio/data`; root-креды из `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY`; console выключен; Caddy не проксирует |
| `api` | `${API_IMAGE}:${IMAGE_TAG}` (образ из `infra/Dockerfile.api`) | 3000 только внутри сети | `GET /health/live` | non-root `node`; `/health/ready` проверяет деплой и S2-конфигурацию S3/embedding |
| `worker` | тот же образ, command `start:worker` | нет | heartbeat в `worker_heartbeats` | `WORKER_ID=reels-worker`; `mem_limit: 2560m`, `shm_size: 512mb`; S2 RAG-индексация; S3.5 Remotion-бандл/Chrome Headless Shell/шрифты (см. §18) |
| `caddy` | `${WEB_IMAGE}:${IMAGE_TAG}` (web-статика + Caddyfile) | 80→8080, 443→8443 TCP | admin endpoint Caddy | TLS, HSTS, `/api/*` → `api:3000`, `/monitoring/*` → Grafana, SPA fallback; HTTP/3 отключён; `request_body` 25MB для RAG-загрузок; Caddy отвечает 404 на `/metrics`, `/api/metrics`, `/api/v1/internal/*` |
| `prometheus` | `${PROMETHEUS_IMAGE:-prom/prometheus:v2.53.2}` | не публикуется (9090 только `backend`) | `/-/healthy` | S3: scrape `/metrics` API/worker/observer, TSDB 30 дней, volume `prometheus_data`; конфиг/entrypoint из `infra/monitoring/prometheus` |
| `grafana` | `${GRAFANA_IMAGE:-grafana/grafana:11.2.0}` | не публикуется (3000 только сети `backend`/`edge`, наружу через Caddy `/monitoring/`) | `/api/health` | S3: datasource/dashboard как код, owner-only вход, anonymous/sign-up off, volume `grafana_data` |
| `observer` | `${API_IMAGE}:${IMAGE_TAG}`, command `pnpm --filter ./apps/api start:observer` | нет | собственный healthcheck по `OBSERVER_HEALTH_PORT` (3003) | S3: отдельный сервис (не модуль worker), read-only monitoring API, audit через внутренний endpoint, pg-boss `reels-observer`, Telegram; не получает LLM/S3-секреты и бизнес-`DATABASE_URL` |

Публичные адреса: `https://<домен>/` — web; `https://<домен>/api` — API
(`/api/v1/...`, `/api/health/live`, `/api/health/ready`). Caddy снимает префикс `/api`.
API внутри контейнера слушает `/v1/...` и `/health/...`; `PORT=3000`.

S2 bucket: `minio-init` — one-shot сервис под profile `init`, обычным `compose up`
не запускается. Deploy-агент запускает
`docker compose --profile init run --rm --no-deps -T minio-init` после health MinIO.
Init идемпотентно создаёт `S3_BUCKET` (по умолчанию `reels-rag`) и отказывается
продолжать, если у bucket есть публичная политика (`"Principal":"*"`). Пароль/
access key не печатаются. MinIO-креды — те же `S3_*`, что у API/worker (один
root-пользователь на внутренний single-tenant bucket; вынос отдельного
app-пользователя — отдельное решение). Caddy не имеет маршрута к MinIO.

Образы GHCR: `ghcr.io/<owner>/<repo>-api` и `ghcr.io/<owner>/<repo>-web` (имена
нижним регистром). Теги: `<full-sha>` и `main`; деплой использует только `<full-sha>`.
Один backend-образ для API и worker. Web использует same-origin base `/api`:
`Dockerfile.web` принимает build-arg `VITE_API_BASE_URL` (по умолчанию `/api`), домен
в сборку web не зашивается.

Файлы инфраструктуры:

- `infra/docker-compose.yml` — production Compose; `infra/docker-compose.local.yml` —
  локальная сборка из исходников;
- `infra/Dockerfile.api`, `infra/Dockerfile.web`; `*.dockerignore` — Dockerfile-specific
  ignore (не корневой `.dockerignore`);
- `infra/Caddyfile`, `infra/postgres/init/00-extensions.sql`;
- `infra/.env.example` — только имена переменных (S1 + S2 + S3);
- `infra/monitoring/prometheus/` — конфиг-шаблон и entrypoint (рендер scrape
  interval/портов, retention); `infra/monitoring/grafana/` — provisioning
  datasource/dashboard (S3);
- `infra/model/` — lock-файл, скрипт загрузки модели на этапе сборки и README с
  процедурой пина (revision + SHA-256 файла модели); `infra/scripts/verify-embedding-model.sh` —
  проверка артефакта в образе;
- `infra/scripts/` — bootstrap, deploy/rollback, backup, watchdog, smoke,
  worker-healthcheck, observer-healthcheck, check-monitoring, Android release-signing,
  `install-gitleaks.sh`;
- `infra/gitleaks.toml` — правила secret-scan (default-правила + allowlist
  только для синтетических тестов/generated lockfile);
- `infra/systemd/` — unit и timers;
- `.github/workflows/ci-cd.yml`, `android-apk.yml`, `android-eas-fallback.yml`
  (S2: MinIO service в verify, fake-embedding env, secret-scan repo/web/APK).

## 2. Что должно быть готово со стороны пользователя

Секреты передаются только через GitHub Environments/VPS env или защищённый канал.
Не присылать значения в чат и не класть в репозиторий.

| Что | Куда | Зачем |
|---|---|---|
| VPS x86_64, Ubuntu 22.04/24.04 или Debian 12; S1 минимум 2 vCPU / 4 GB / 80 GB, S2 цель — 4 vCPU / 8 GB / 120+ GB; образы собираются под linux/amd64 | — | хост Docker Compose, MinIO и RAG-индексация |
| Root SSH на время bootstrap + доступ к консоли провайдера | — | bootstrap и восстановление доступа |
| Домен и DNS A на публичный IPv4 VPS; входящие 80/443 открыты и у провайдера | DNS/провайдер | TLS и публичный вход; AAAA не добавлять, пока не настроен IPv6 в Docker |
| Отдельная пара SSH-ключей для deploy-пользователя | публичный ключ — в bootstrap; приватный — в GitHub `production` | SSH-деплой |
| `known_hosts` VPS (проверить fingerprint) | GitHub `production` | защита от MITM |
| GitHub-репозиторий с веткой `main`, Actions и GHCR | GitHub | CI/CD |
| GitHub Environments `production` и `android`; права на packages | GitHub | разделение deploy/SSH/keystore |
| GHCR read-токен (если пакеты приватные) или публичные пакеты | VPS, root-only | `docker pull` на VPS |
| DeepSeek API key (`LLM_API_KEY`) | только `/opt/reels-factory/.env` на VPS | реальная AI-приёмка; в CI не нужен |
| Локальная ONNX-модель e5-base/768 (S2-amendment; история S2 — `OPENAI_API_KEY`) | в образе/детерминированном кэше с revision/checksum | реальная RAG-индексация/поиск на e5-base/768; `OPENAI_API_KEY` для эмбеддингов не требуется и не используется |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (S2) | только `/opt/reels-factory/.env` на VPS | MinIO root и доступ API/worker; production-креды не в CI/APK |
| Пины модели: `EMBEDDING_MODEL_REVISION` (40 hex) и `EMBEDDING_MODEL_SHA256` (64 hex = SHA-256 quantized `onnx/model_quantized.onnx`); те же значения в `infra/model/e5-base.lock` | lock — в git (публичные метаданные); `.env` — VPS root-only | сборка API/worker-образа с e5-base/768; проверка артефакта deploy/readiness |
| `GRAFANA_ADMIN_USER`, `GRAFANA_ADMIN_PASSWORD` (секрет), `GRAFANA_ROOT_URL=https://<домен>/monitoring/` | только VPS `.env` | owner-only вход Grafana через Caddy |
| `MONITORING_AGENT_TOKEN` (read-only), `OBSERVER_SERVICE_TOKEN` (только audit), `OBSERVER_DATABASE_URL` (отдельная роль pg-boss `reels-observer`) | только VPS `.env` | observer: чтение monitoring API, запись audit, своя очередь; токены разные |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (бот владельца, только исходящие) | только VPS `.env` | отчёты по расписанию и немедленные алерты; входящие не используются |
| 10–20 шаблонов с правами и 10–20 треков (S3, данные владельца) | загрузка owner через web/API | приёмка медиа-контура; без них blocked, не меньшее число молча |
| 2–3 RAG-документа PDF/DOCX/TXT с правами и без ПД; загрузка owner | данные пользователя | приёмка S2-09/S2-10; не seed |
| Подтверждение 152-ФЗ/трансграничной передачи фрагментов в DeepSeek (ответ); embeddings — локальная e5-base/768, в OpenAI не уходят (S2-amendment) | решение пользователя | до прод-эксплуатации; при запрете — смена провайдера/модели только решением |
| Пароли seed `owner`/`author`, `JWT_SECRET`, пароль PostgreSQL | только VPS `.env` | seed, auth, БД |
| Release keystore и пароли (для обычной release-подписи) | GitHub `android` environment secrets | без них CI собирает standalone release, подписанный debug-keystore и помеченный `debug-signed release` |
| Android-устройство/эмулятор | — | установка и проверка APK |
| (опционально) Expo-аккаунт и `EXPO_TOKEN` | GitHub `android` | только запасной путь EAS |
| (опционально) учётка seeded author для smoke | GitHub `production` secrets `SMOKE_USER_EMAIL`, `SMOKE_USER_PASSWORD` | авторизованный smoke без создания job |

## 3. GitHub Environments, Secrets, Variables

Repository variables (публичные значения, не секреты):

| Variable | Значение |
|---|---|
| `PRODUCTION_BASE_URL` | `https://<домен>` без `/` и без `/api` |
| `API_BASE_URL` | `https://<домен>/api` без завершающего `/` (для APK) |

Environment `production` (job `deploy`; verify/images не используют этот environment):

| Secret | Значение |
|---|---|
| `VPS_HOST` | IP или имя VPS |
| `VPS_PORT` | порт SSH (можно не задавать — 22) |
| `VPS_DEPLOY_USER` | имя deploy-пользователя (можно не задавать — `deploy`) |
| `VPS_SSH_PRIVATE_KEY` | приватный ключ deploy (многострочный) |
| `VPS_SSH_KNOWN_HOSTS` | строки `known_hosts` для VPS (для нестандартного порта — формат `[host]:port ...`) |
| `SMOKE_USER_EMAIL`, `SMOKE_USER_PASSWORD` | опционально: seeded author/owner для авторизованного smoke |

Environment `android`:

| Secret | Значение |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | release keystore в base64 одной строкой |
| `ANDROID_KEYSTORE_PASSWORD` | пароль keystore |
| `ANDROID_KEY_ALIAS` | alias ключа |
| `ANDROID_KEY_PASSWORD` | пароль ключа |
| `EXPO_TOKEN` | опционально, только для `android-eas-fallback.yml` |

Задать все четыре Android-секрета или ни одного. Если заданы не все — APK job падает
с понятной ошибкой. Если не задано ничего — primary APK всё равно собирается:
standalone release-вариант подписывается debug-keystore и маркируется
`debug-signed release`; обычная release-подпись появляется после передачи keystore.
Debug-вариант (`assembleDebug`) может собираться дополнительным артефактом, но требует
Metro/dev-сервер и не является основным APK.

Ограничения:

- `deploy` использует `GITHUB_TOKEN` только для скачивания репозитория; для push
  образов в GHCR job `images` запрашивает `packages: write`. В настройках репозитория
  не должно быть запрета на запись пакетов.
- Если в `production` включены required reviewers, деплой ждёт ручного одобрения.
  Для автоматического `push → deploy` проверки должны быть сняты/настроены так,
  чтобы job не блокировался. Это настройка пользователя, не workflow.
- `.env` и AI-ключи в CI не попадают. Ни `LLM_API_KEY`, ни production S3-креды,
  ни `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`, `MONITORING_AGENT_TOKEN`,
  `OBSERVER_SERVICE_TOKEN`, `OBSERVER_DATABASE_URL`, `GRAFANA_ADMIN_PASSWORD` не
  нужны ни для verify, ни для images, ни для APK, ни для deploy; `OPENAI_API_KEY` для
  эмбеддингов не требуется (S2-amendment: локальная e5-base/768) и в CI не задаётся.
  Для сборки API-образа нужны только публичные пины модели из git
  (`infra/model/e5-base.lock`); Hugging Face вызывается только на этапе build, не в
  тестах/рантайме.
- S2 CI: verify поднимает одноразовый MinIO (`bitnamilegacy/minio`), использует
  `LLM_PROVIDER=fake`, `EMBEDDING_PROVIDER=fake` или `local` (локальный e5-base/768 из
  закреплённого артефакта/кэша образа), fake tools/RAG и эфемерные MinIO-
  креды, производные от `github.run_id`/`run_attempt` (не production). Bucket
  создаётся шагом CI. Шаг проверяет, что `LLM_API_KEY`/`OPENAI_API_KEY` отсутствуют
  в job-окружении; сетевые вызовы HF/OpenAI в CI не выполняются.
- S2 secret-scan: gitleaks закреплённой версии (checksum проверяется) сканирует
  tracked-дерево и `apps/web/dist`; отчёт — артефакт `secret-scan-<sha>`. В APK
  workflow сканируются `assets`/`res` primary и debug APK, результат —
  `SECRET_SCAN.txt` в primary-артефакте. Production-секреты в CI-секреты не
  добавляются.

## 4. Подготовка ключей и секретов

1. Отдельный deploy-ключ (не личный ключ пользователя):

```bash
ssh-keygen -t ed25519 -C "reels-factory-deploy" -f reels-deploy -N ""
# публичный ключ reels-deploy.pub передать в bootstrap;
# приватный reels-deploy — в GitHub production secret VPS_SSH_PRIVATE_KEY.
```

2. `known_hosts`:

```bash
ssh-keyscan -p 22 <VPS_IP> > known_hosts
# Сверить fingerprint с консолью VPS/провайдером до использования.
# Содержимое known_hosts — в GitHub production secret VPS_SSH_KNOWN_HOSTS.
```

3. `/opt/reels-factory/.env` (root:root, 600): взять имена из `infra/.env.example`.
   Обязательные значения: `DOMAIN`, `API_IMAGE`, `WEB_IMAGE`, `POSTGRES_DB`,
   `POSTGRES_USER`, `POSTGRES_PASSWORD`, `DATABASE_URL`, `JWT_SECRET`,
   `SEED_OWNER_EMAIL`, `SEED_OWNER_PASSWORD`, `SEED_AUTHOR_EMAIL`,
   `SEED_AUTHOR_PASSWORD`, `LLM_PROVIDER=deepseek`, `LLM_API_KEY`.
   `JWT_SECRET` — не короче 32 символов. `DATABASE_URL` — URL вида
   `postgresql://<user>:<url-encoded-password>@postgres:5432/<db>`.
   Пароль PostgreSQL лучше генерировать URL-безопасным (`openssl rand -hex 24`),
   чтобы не возиться с percent-encoding. Значения с пробелами/`$`/`#` требуют
   корректного quoting в shell/env; проще использовать hex/base64url.
   Не оставлять обязательные ключи пустыми: приложение валидирует env, пустой
   `LLM_PROVIDER`/`LLM_BASE_URL`/`LLM_MODEL` не заменяется default.

   S2 добавляет обязательные значения: `S3_ENDPOINT=http://minio:9000`,
   `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`. Действующая S2-amendment 2026-12-18:
   embeddings — локальная ONNX `intfloat/multilingual-e5-base` 768;
   `EMBEDDING_PROVIDER` — local (production; не openai; ONNX — реализация провайдера;
   тесты/CI — `local` или `fake`), `EMBEDDING_MODEL`,
   `EMBEDDING_DIMENSIONS=768`, `EMBEDDING_MODEL_REVISION`, `EMBEDDING_MODEL_PATH`,
   `EMBEDDING_MODEL_SHA256`, `EMBEDDING_MAX_TOKENS=512`, `EMBEDDING_QUERY_PREFIX`/
   `EMBEDDING_PASSAGE_PREFIX`; `OPENAI_API_KEY` для эмбеддингов не требуется и не
   используется, OpenAI embeddings не вызываются. Модель — в образе/детерминированном
   кэше без скачивания с Hugging Face в рантайме; readiness проверяет загрузку/
   размерность/версию/checksum локальной модели. История S2 (не действующая
   конфигурация): `EMBEDDING_PROVIDER=openai`, `OPENAI_API_KEY`,
   `OPENAI_EMBEDDING_MODEL=text-embedding-3-large`, `OPENAI_EMBEDDING_DIMENSIONS=1536`;
   миграция `vector(1536)` → `vector(768)` и переиндексация — в S3. Удобные значения
   по умолчанию (можно не задавать, но если заданы — должны быть валидны):
   `S3_REGION=us-east-1`, `S3_BUCKET=reels-rag`, `S3_FORCE_PATH_STYLE=true`,
   `S3_PREFIX=rag/`. `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` — это одновременно
   MinIO root-креды и креды API/worker; использовать отдельные от seed/AI-ключей
   URL/hex-безопасные значения. Локальный артефакт e5 (revision/checksum) и production
   S3-ключи в `.env` не выводятся в логи, не передаются в CI/APK/web. Bootstrap
   проверяет наличие/формат S2/S3-переменных без печати значений; `S3_ENDPOINT`
   обязан быть внутренним адресом Compose. S3 добавляет обязательные
   `EMBEDDING_PROVIDER=local`, `EMBEDDING_MODEL=intfloat/multilingual-e5-base`,
   `EMBEDDING_MODEL_REVISION`, `EMBEDDING_MODEL_PATH=/app/models/multilingual-e5-base`,
   `EMBEDDING_MODEL_FILE=onnx/model_quantized.onnx`, `EMBEDDING_MODEL_SHA256`,
   `EMBEDDING_DIMENSIONS=768`, `EMBEDDING_MAX_TOKENS=512`,
   `GRAFANA_ADMIN_USER`, `GRAFANA_ADMIN_PASSWORD`, `GRAFANA_ROOT_URL`,
   `MONITORING_AGENT_TOKEN`, `OBSERVER_SERVICE_TOKEN`, `OBSERVER_DATABASE_URL`,
   `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (полный список — `infra/.env.example` и
   §17). `OPENAI_API_KEY` не требуется; readiness проверяет локальную модель, а не
   ключ (реализация S3).

   `LLM_PROVIDER=fake` и `EMBEDDING_PROVIDER=fake` в production запрещены:
   API/worker считают конфигурацию некорректной, readiness возвращает 503.
   Fake-режимы (`FAKE_*`) — только для тестов/локального стенда (S1-06, S1-11,
   TZ S2 §9/§11); в production `.env` их не задавать.

4. GHCR:

- Вариант A (проще): после первого push сделать пакеты
  `ghcr.io/<owner>/<repo>-api` и `-web` публичными; VPS тянет их без токена.
- Вариант B: создать GitHub PAT (classic) с правом `read:packages`, сохранить на
  VPS в root-only файл (например `/root/ghcr-read-token`, 600) и выполнить
  `docker login ghcr.io -u <github-user> --password-stdin < /root/ghcr-read-token`
  или передать файл в bootstrap через `--ghcr-user`/`--ghcr-token-file`.
  Токен не печатать. Root-скрипт деплоя использует root-конфиг Docker.
  При истечении/смене токена повторить `docker login` на VPS.

5. Android release keystore (для обычной release-подписи):

```bash
keytool -genkeypair -v -keystore release.keystore -alias upload \
  -keyalg RSA -keysize 2048 -validity 10000
# base64 одной строкой (Linux):
base64 -w0 release.keystore > release.keystore.b64
# содержимое release.keystore.b64 — в GitHub android secret ANDROID_KEYSTORE_BASE64.
```

Keystore, пароли, `.b64` не коммитить. Если release-keystore нет, CI всё равно собирает
standalone release-вариант: он подписывается standard debug-keystore (генерируется
Expo prebuild в gitignored `android/` или CI, если его нет) и маркируется
`debug-signed release`. Это не production signing identity; для обычного release
передать keystore. Debug-вариант — только дополнительный артефакт.

## 5. VPS bootstrap с нуля

Bootstrap рассчитан на чистый Ubuntu/Debian с root SSH. Он идемпотентен. Нужны
подготовленные `.env`, публичный deploy-ключ и уже собранные GHCR-образы (тег — SHA).
Исходники приложения на VPS не нужны: только каталог `infra/`.

1. Скопировать `infra/` на VPS и подготовить root-only файлы (по защищённому каналу):
   `/root/reels-infra`, `/root/reels.env`, `/root/reels-deploy.pub`,
   при необходимости `/root/ghcr-read-token`.

2. Выполнить на VPS (root):

```bash
sudo bash /root/reels-infra/scripts/bootstrap-vps.sh \
  --source-dir /root/reels-infra \
  --env-file /root/reels.env \
  --image-tag <40-char-sha> \
  --deploy-pubkey-file /root/reels-deploy.pub \
  --ghcr-user <github-user> --ghcr-token-file /root/ghcr-read-token \
  --ssh-root-login no
```

Что делает скрипт:

- ставит Docker Engine + Compose plugin (docker.com repo), UFW, fail2ban;
- создаёт пользователя `deploy` (не в группе `docker`), ставит его public key;
- настраивает SSH: пароли выключены, `AllowTcpForwarding no`, root login по
  умолчанию `no`, если установлен deploy-ключ, иначе `prohibit-password`;
- UFW: только SSH-порт, 80/tcp, 443/tcp; Postgres/MinIO/API/worker не публикуются;
- проверяет S1 и S2 env (наличие, внутренний `S3_ENDPOINT`, `EMBEDDING_PROVIDER`
  local (не openai; ONNX — реализация провайдера), наличие локального артефакта
  e5-base/768 с revision/checksum, минимальную длину S3-креда) без вывода значений;
  `OPENAI_API_KEY` для эмбеддингов не
  требуется (S2-amendment);
- каталог `/opt/reels-factory` (compose, env example, init SQL, runbook, `gitleaks.toml`),
  `monitoring/` (Prometheus config/entrypoint, Grafana provisioning/dashboard),
  helper-скрипты в `/usr/local/sbin` (включая `reels-install-gitleaks` для §15),
  sudoers только на `reels-deploy deploy/rollback/current`;
- при наличии `.env`: `docker login ghcr.io` (если передан токен), pull, подъём
  PostgreSQL/MinIO, создание/проверка приватного bucket, миграции, идемпотентный
  seed, запуск, ожидание health, включение systemd unit и timers.

Замечания:

- Без `--env-file` скрипт подготовит host и выйдет с кодом 2; затем нужно положить
  `.env` в `/opt/reels-factory/.env` (root 600) и повторить bootstrap.
- С `--host-only` скрипт не запускает приложение и не включает unit/timers.
- `--ssh-port` должен совпадать с реальным портом sshd (bootstrap не меняет
  `Port` в sshd); иначе UFW/fail2ban закроют доступ.
- Root login `no` — осознанное решение по умолчанию при наличии deploy-ключа.
  Не передавать `--ssh-root-login no` без проверенного deploy-ключа. Если root по
  SSH нужен, передать `--ssh-root-login prohibit-password` (всё равно только ключ,
  без пароля). При `no` управление секретами/инфраструктурой — через консоль
  провайдера или текущую root-сессию; deploy-пользователь не имеет произвольного
  root и не читает `.env`.
- Bootstrap перезаписывает compose/helper-скрипты/unit из переданного `infra/`, но
  не трогает существующий `.env`, если не передан `--env-file`.
- Он запускает deploy через `/usr/local/sbin/reels-deploy`; для этого нужен доступ
  VPS к GHCR (публичные пакеты или токен).
- S2: deploy-агент тянет pinned-образы MinIO и one-shot `minio-init` (AWS CLI),
  поднимает `postgres`/`minio`, создаёт приватный bucket и только затем запускает
  API/worker. `minio-init` — profile `init`, обычным `compose up` не стартует;
  его запуск идемпотентен, публичная политика bucket отклоняется. Креды не
  выводятся; `S3_BUCKET` по умолчанию `reels-rag`.
- S2 supply chain: официальные образы `minio/minio` и `minio/mc` удалены из Docker
  Hub (upstream перешёл на source-only); в Compose закреплён
  `bitnamilegacy/minio:2025.7.23-debian-12-r5` (legacy, без обновлений) и
  `amazon/aws-cli:2.44.2`. Образы не скачивались/не проверялись в этом заходе.
  Перед прод-эксплуатацией рекомендуется зеркалировать их в собственный registry
  или заменить по решению пользователя через `MINIO_IMAGE`/`MINIO_INIT_IMAGE`.

Сервис поднимается с нуля обёрткой bootstrap. Базовый путь для проверки:
`docker compose pull` + bucket init + миграции/seed + `docker compose up -d --wait`;
всё это выполняет `reels-deploy deploy <sha>`. Приложение и образы должны
существовать: если образы `-api` или `-web` не собраны (или не прошли CI),
bootstrap не сможет подтянуть нужный тег.

## 6. Первый деплой и обычный цикл

Первый запуск:

1. Push в `main` (делает пользователь/DevOps по команде пользователя) запускает
   `ci-cd`: verify → images (GHCR) → deploy; `android-apk` — отдельным workflow.
   До готовности VPS deploy job не сможет пройти (нет SSH-доступа/скрипта на VPS).
   Это ожидаемо на самом первом push; verify и images при этом должны быть зелёными.
2. Если первый deploy job упал/не выполнялся, после bootstrap выполнить
   `Actions → ci-cd → Run workflow` (ветка `main`), `deploy_sha` = SHA из успешного
   `images` job. Это штатный ручной redeploy существующего неизменяемого тега;
   verify/images пропускаются, deploy и smoke выполняются. На ветке не `main`
   deploy job не запускается.
3. Проверить `https://<домен>/api/health/ready`: `commit` равен тегу; открыть web;
   войти как author/owner.

`deploy_sha` можно использовать и для ручного отката: указать SHA предыдущего
успешного образа. Автоматический откат выполняется двумя механизмами:

- `reels-deploy deploy` при провале локального health/readiness сам возвращает
  предыдущий тег (если он был) и пишет `state/current`/`state/previous`;
- workflow, если внешний smoke после деплоя не прошёл, вызывает
  `reels-deploy rollback <previous-sha>` и повторяет smoke.

Откат — только образов. Миграции идут только вперёд и автоматически не откатываются.
Если новая миграция несовместима со старым образом, откат образов не поможет —
нужно восстановление БД из проверенного бэкапа (см. §8). Автоматического
pre-deploy backup нет: перед рискованными миграциями сделать
`sudo /usr/local/sbin/reels-backup` вручную и проверить архив. Откат образов не
откатывает данные MinIO (`minio_data`), RAG-строки БД и не откатывает миграции.

Обычный цикл: push/merge в `main` → verify (typecheck/lint/test/build, миграции и seed
на чистой БД, обязательный `test:worker-redelivery`, contract drift, проверка
monitoring-конфигов) → images (сборка API-образа с ffmpeg и pinned e5-base;
проверка образа) → deploy (SSH deploy-пользователем) → `compose up --wait postgres
minio` + bucket init → проверка артефакта модели в новом образе → migrations + seed
→ `compose up -d` (без `--wait` для всего стека: health Prometheus/Grafana/observer
не гейт API) → локальная проверка `/health/ready` API → внешний smoke и проверка
`commit`. S3 verify дополнительно проверяет Prometheus/Grafana provisioning/compose/
Caddy; поднимает одноразовый MinIO и использует `EMBEDDING_PROVIDER=fake` в
S1/S2-тестах; реальные `LLM_API_KEY`/`OPENAI_API_KEY`/Telegram/agent/observer/
Grafana-секреты в CI отсутствуют; модель e5-base/768 — локальный артефакт образа,
сеть HF/OpenAI в рантайме/тестах не используется. Ручные команды на VPS для обычного
деплоя не нужны. Деплой сериализуется с помощью `concurrency: deploy-production` и
`flock` в `reels-deploy`.

Изменения самого `infra/` (compose, systemd, helper-скрипты, Caddyfile) не
подхватываются простым pull образов: Caddyfile попадает в web-образ при сборке,
остальное устанавливается заново через bootstrap (root). После merge инфраструктурных
изменений нужно перезапустить bootstrap с новым `infra/` (и при необходимости с
`--image-tag`). Это ручной шаг эксплуатации, зафиксированный в рисках.

## 7. Health, smoke и логи

Публичные проверки:

```bash
curl -fsS https://<домен>/api/health/live
curl -fsS https://<домен>/api/health/ready     # JSON с commit = 40-char SHA
curl -fsS -o /dev/null -w '%{http_code}\n' https://<домен>/
curl -sS -o /dev/null -w '%{http_code}\n' https://<домен>/api/v1/me   # ожидается 401
```

`infra/scripts/smoke.sh` (запускается в deploy job) проверяет HTTPS/TLS, live,
ready, `commit == целевой SHA`, web 200, 401 без токена; если заданы
`SMOKE_USER_EMAIL`/`SMOKE_USER_PASSWORD` — login, `/api/v1/me`, `/api/v1/templates`.
API readiness по ТЗ проверяет БД/очередь/миграции и может включать heartbeat как
информацию; отдельная liveness worker проверяется Docker healthcheck
(`worker_heartbeats`, §14), а не блокирует `/health/ready`.
Токены/пароли не печатаются. Создание job через AI в автоматический smoke не входит:
это ручной шаг сценария S1-10/S1-12/приёмки.

Команды ниже требуют root на VPS: после bootstrap root SSH по умолчанию выключен
при установленном deploy-ключе. Выполнять их через консоль провайдера, текущую
root-сессию или (если bootstrap запускался с `--ssh-root-login prohibit-password`)
по root-ключу. Deploy-пользователь доступа к docker/systemd/`.env` не имеет.

На VPS (root):

```bash
sudo /usr/local/sbin/reels-deploy current
systemctl status reels-factory.service
systemctl list-timers 'reels-*'
journalctl -u reels-factory.service -u reels-watchdog.service -u reels-backup.service -n 200 --no-pager
docker logs --since 10m reels-api
docker logs --since 10m reels-worker
```

Compose-команды только от root (deploy-пользователь в группе docker не состоит,
`.env` не читает). Для ручного просмотра контейнеров:

```bash
cd /opt/reels-factory
export IMAGE_TAG="$(cat state/current)"
docker compose --env-file .env -f docker-compose.yml ps
docker compose --env-file .env -f docker-compose.yml logs --tail=200 api
```

Не запускать `docker compose config` с выводом секретов в общий лог. Просмотр
защищённых промптов/сырых ответов — только по документированной процедуре из ТЗ
(owner/DevOps, root-only SSH, read-only по `job_id`); в отчёты и CI их не выводить.

## 8. Бэкап и восстановление

В Sprint 1 файлов/S3 нет: бэкапится только PostgreSQL. `reels-backup.timer`
запускает `reels-backup` ежедневно в 03:15 UTC (Persistent). Скрипт делает
`pg_dump -Fc`, проверяет архив `pg_restore --list`, пишет SHA-256 и хранит
ежедневные дампы 14 дней в `/opt/reels-factory/backups` (каталог 700, файлы 600).
Внешняя/шифрованная копия, 7d/4w/3m и объектное хранилище — вне S1.

Ручной запуск и проверка:

```bash
sudo /usr/local/sbin/reels-backup
ls -l /opt/reels-factory/backups
# проверить архив:
cd /opt/reels-factory
export IMAGE_TAG="$(cat state/current)"
docker compose --env-file .env -f docker-compose.yml exec -T postgres \
  pg_restore --list < backups/reels-<stamp>.dump | head
```

Восстановление (деструктивно; делать осознанно, предварительно сняв текущий бэкап):

```bash
sudo systemctl stop reels-watchdog.timer reels-backup.timer reels-factory.service
cd /opt/reels-factory
export IMAGE_TAG="$(cat state/current)"
docker compose --env-file .env -f docker-compose.yml up -d --wait postgres
docker compose --env-file .env -f docker-compose.yml exec -T postgres sh -c \
  'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB" && pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges' \
  < backups/reels-<stamp>.dump
sudo systemctl start reels-factory.service
sudo systemctl start reels-watchdog.timer reels-backup.timer
curl -fsS https://<домен>/api/health/ready
```

После восстановления проверить вход, профиль, шаблоны, существующие jobs и health.
Бэкап на том же VPS не защищает от потери VPS; перед демо/приёмкой S1 сделать
внешнюю копию вручную, если это требуется. Восстановление отдельного тестового
стенда не входит в S1-обязательный объём, но проверка `pg_restore --list` и
репетиция на тестовой БД рекомендуются.

## 9. Перезагрузка VPS, systemd и watchdog

- `docker` включён в автозапуск; у контейнеров `restart: unless-stopped`.
- `reels-factory.service` (`Type=oneshot`, `RemainAfterExit=yes`) при старте
  вызывает `reels-deploy start` (compose up с текущим тегом, без миграций) и
  проверяет readiness. При остановке — `reels-deploy stop` (`compose down`, volume
  сохраняются).
- `reels-watchdog.timer` каждые ~2 минуты запускает `reels-healthcheck`:
  перезапускает unhealthy/missing контейнеры (S3: включая `reels-prometheus`,
  `reels-grafana`, `reels-observer`); API readiness проверяется с порогом двух
  последовательных ошибок. Watchdog и deploy используют один lock. Health
  monitoring-контейнеров не влияет на readiness API.
- `reels-backup.timer` — бэкап по расписанию.
- После reboot VPS не требуется ручной старт контейнеров. Job, бывший в `processing`,
  восстанавливается логикой worker (`WORKER_LEASE_MS`, `WORKER_SWEEP_INTERVAL_MS`,
  outbox/очередь); это зона приложения, инфраструктура обеспечивает автозапуск.
- Включение/проверка: `systemctl is-enabled reels-factory.service reels-backup.timer
  reels-watchdog.timer`.

## 10. APK в CI

Workflow `android-apk.yml` (push в `main` и ручной запуск):

- Node 20, pnpm 9.15.0 (из `packageManager`), Java 17, Android SDK на ubuntu-latest;
- `pnpm install --frozen-lockfile`, сборка workspace-зависимостей mobile,
  `expo prebuild --platform android --clean --no-install`;
- подпись: если заданы все четыре Android-секрета — release keystore; если не задано
  ни одного — standard debug-keystore (его создаёт prebuild в gitignored `android/`;
  при отсутствии CI генерирует его сам); если задана только часть — job падает;
- **всегда** собирается standalone release-вариант (`assembleRelease`): он содержит
  JS-бандл и работает без Metro/dev-сервера; CI проверяет `apps/mobile/metro.config.js`
  (резолв workspace-пакетов) и наличие `assets/index.android.bundle` в release APK;
- primary APK:
  - при release-keystore — `reels-release-<sha12>.apk`, `signing=release`;
  - без release-keystore — `reels-debug-signed-release-<sha12>.apk`,
    `signing=debug-signed release`, `keystore_source=prebuild-debug-keystore` или
    `generated-debug-keystore`. Debug-keystore не коммитится; это не production
    signing identity;
- primary-артефакт `android-apk-<full-sha>` содержит primary APK, `SHA256SUMS.txt`
  и `BUILD_INFO.txt` с полями `commit`, `build_type=release`, `standalone=true`,
  `signing`, `signing_mode`, `keystore_source`, `primary_apk`, `primary_sha256`,
  `release_apk`, API base URL и run id;
- debug-вариант (`assembleDebug`) собирается дополнительно и публикуется **отдельным**
  артефактом `android-debug-apk-<full-sha>` (файл `reels-debug-<sha12>.apk`) с
  `standalone=false`, `requires_metro=true`; он требует Metro/dev-сервер и никогда не
  является основным APK;
- production API base URL берётся из GitHub variable `API_BASE_URL` и передаётся как
  `EXPO_PUBLIC_API_BASE_URL`; дополнительно `EXPO_PUBLIC_GIT_SHA`. CI валидирует,
  что URL HTTPS, оканчивается на `/api` и не указывает на localhost.

Установка primary APK:

```bash
# скачать артефакт android-apk-<full-sha>
sha256sum -c SHA256SUMS.txt
adb install -r reels-release-<sha12>.apk
# или, в fallback без release-keystore:
adb install -r reels-debug-signed-release-<sha12>.apk
```

Primary APK не требует Metro/dev-сервера и не содержит AI-ключ: ключ не передаётся
в job. Версия/коммит фиксируются в имени файла/артефакта и `BUILD_INFO.txt`; для
отображения SHA в UI приложение может использовать `EXPO_PUBLIC_GIT_SHA`.

EAS — запасной путь (`android-eas-fallback.yml`, только ручной `workflow_dispatch`):
нужны `apps/mobile/eas.json`, Expo-проект/credentials и `EXPO_TOKEN` в environment
`android`. EAS-сборка идёт в облаке и не наследует env runner: `EXPO_PUBLIC_API_BASE_URL`
должен быть задан в профиле `eas.json`/EAS environment, иначе APK может смотреть не
на production API. Workflow скачивает последний завершённый APK и публикует
`android-apk-eas-<sha>`; это не основной путь S1.

## 11. Секреты и доступы

- `.env` — только `/opt/reels-factory/.env`, root:root 600; `.env.example` — только
  имена. `.env` не читать и не печатать; deploy-пользователь не в группе docker и
  не может его прочитать, sudo разрешён только на deploy/rollback/current.
- AI-ключ (`LLM_API_KEY`) — только в VPS `.env` (его читают контейнеры API/worker),
  не в GitHub/CI/образах/web/APK. Compose передаёт `.env` целиком только api и
  worker; observer получает только перечисленные monitoring/Telegram-переменные и
  `OBSERVER_DATABASE_URL` (не `.env` целиком); postgres получает только `POSTGRES_*`,
  Caddy — только `DOMAIN`.
- S3: `observer` получает только monitoring/Telegram-переменные и
  `OBSERVER_DATABASE_URL` (список environment в Compose); `LLM_API_KEY`,
  `OPENAI_API_KEY`, S3-креды и бизнес-`DATABASE_URL` ему не передаются. Токены
  `MONITORING_AGENT_TOKEN`/`OBSERVER_SERVICE_TOKEN` — разные секреты; agent token
  read-only, service token — только внутренний audit-endpoint. Grafana admin password
  и Telegram-токен — только VPS `.env`; в браузер/APK/логи не попадают.
- Seed-пароли — только VPS `.env`; в репозитории их нет. CI генерирует эфемерные
  тестовые значения через `openssl rand` и не использует prod-ключи.
- SSH-приватник, known_hosts, keystore — GitHub Environments (`production`/`android`).
  GHCR read-токен — root-only на VPS (или публичные пакеты).
- Root SSH: после установки deploy-ключа bootstrap по умолчанию выключает root
  login (только ключи, без паролей; `PermitRootLogin no`). При необходимости —
  `--ssh-root-login prohibit-password`; пароли отключены в любом случае.
- Контейнеры: API/worker — `USER node`, `cap_drop: ALL`, `no-new-privileges`;
  Caddy — non-root `web` (10001); PostgreSQL — штатный процесс образа `postgres`.
  Docker socket в контейнеры не пробрасывается.
- Наружу только 80/443 (и SSH для администрирования). PostgreSQL, API, worker
  портов на хосте не имеют. Docker публикует порты в обход UFW, поэтому публикуются
  только Caddy-порты; не добавлять `ports` для БД/API/worker.
- В логах API/worker не должно быть Authorization/JWT, паролей, AI-ключа, тел
  запросов и полных промптов; deploy-скрипт не выводит содержимое `.env` и подавляет
  stdout миграций/seed в CI. `smoke.sh` печатает только статусы и commit.

## 12. Локальная сборка (не production)

Compose можно собрать из исходников (нужны `apps/web` и все пакеты). S2 добавляет
тот же приватный MinIO; для локального стенда использовать только тестовые S3-креды и
fake-провайдеры, production-ключи в локальный `.env` не класть:

```bash
cp infra/.env.example infra/.env   # заполнить значения; не коммитить
cd infra
# для local override в .env можно указать:
#   API_IMAGE=reels-factory-api, WEB_IMAGE=reels-factory-web, IMAGE_TAG=local
#   LLM_PROVIDER=fake, EMBEDDING_PROVIDER=fake или local (только локально/тесты)
#   S3_ENDPOINT=http://minio:9000, S3_BUCKET=reels-rag-local,
#   S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY — отдельные локальные тестовые значения
IMAGE_TAG=local docker compose -f docker-compose.yml -f docker-compose.local.yml \
  --env-file .env up -d --build
# дождаться healthy MinIO и создать/проверить приватный bucket:
IMAGE_TAG=local docker compose -f docker-compose.yml -f docker-compose.local.yml \
  --env-file .env --profile init run --rm --no-deps -T minio-init
```

S3: локальная сборка по умолчанию идёт без ONNX-модели
(`INCLUDE_EMBEDDING_MODEL=0`, fake-режимы). Для локальной проверки e5-base/768
заполнить `infra/model/e5-base.lock`, собрать с `INCLUDE_EMBEDDING_MODEL=1` и задать
`EMBEDDING_PROVIDER=local`/`EMBEDDING_MODEL_PATH`; без сети HF в рантайме модель
берётся из образа. Monitoring-сервисы (`prometheus`, `grafana`, `observer`) можно
поднять локально тем же compose; observer требует заполненных monitoring/Telegram
переменных в локальном `.env` (только тестовые значения), а Grafana — отдельного
локального пароля. Не использовать production-токены локально.

Локальный TLS Caddy требует домен, указывающий на хост, и открытые 80/443; для
localhost используется внутренний CA Caddy. Production-деплой этот файл не
использует: VPS тянет неизменяемые GHCR-образы. Локальный Caddy с `DOMAIN=localhost`
и самоподписанным сертификатом — только для разработки; для проверки TLS нужен
реальный домен. Override переводит API/worker в `NODE_ENV=development`, поэтому для
локального тестового стенда можно задать `LLM_PROVIDER=fake`, `EMBEDDING_PROVIDER=fake`
или `local`, `FAKE_LLM_*`, `FAKE_EMBEDDING_*`, `FAKE_TOOL_*`, `FAKE_ASSISTANT_MODE`; в production
это запрещено. Сборка использует BuildKit (`docker/build-push-action` и Docker Compose
v2 по умолчанию): только BuildKit применяет Dockerfile-specific
`infra/Dockerfile.*.dockerignore`; без него контекст будет больше, но локальные
`.env` всё равно удаляются из образа в `Dockerfile`.

## 13. Проверено / не проверено

Проверено локально (без Docker/VPS):

- YAML workflow-файлов и Compose разбирается парсером; имена job/шагов согласованы с
  контрактом скриптов приложения (`build`, `start`, `start:worker`, `db:migrate`,
  `db:seed`, `test:worker-redelivery`, `contract:check`);
- `infra/gitleaks.toml` разбирается как TOML; версия gitleaks v8.30.1 и SHA-256
  `linux_x64` сверены с release checksums; теги публичных образов MinIO и AWS CLI
  существуют в реестрах (метаданные Docker Hub, сами образы не запускались);
- имена S2 env сверены с `apps/api/src/config.ts`; env-примеры содержат имена и
  публичные не-секретные quantized-пины модели, секреты пустые; S1-переменные
  сохранены; Redis в Compose/образах нет;
- Node-скрипты `android-release-signing.mjs`, `worker-healthcheck.mjs` и
  `observer-healthcheck.mjs` проходят `node --check`;
- сверены реальные `apps/api` package scripts/env schema и root scripts; CI ставит
  build до запуска compiled `db:migrate`;
- S3 статически: YAML/JSON provisioning и Compose разбираются; Prometheus-шаблон
  рендерится и проверяется promtool (`check-monitoring.sh`); Caddy-маршруты
  `/metrics`/`/api/metrics`/`/api/v1/internal/*`/`/monitoring/*` присутствуют;
  observer не получает LLM/S3-секреты в Compose; env-примеры содержат только имена и
  публичные quantized-пины; `infra/model` lock/скрипты проверены чтением и `bash -n`
  (где доступен bash); пины e5-base заполнены (quantized), но сборка API-образа с
  моделью/ONNX runtime в этом заходе не выполнялась.

Не проверено в этом заходе (нужны VPS/домен/GitHub/устройство или Docker):

- реальный `docker compose build/up`, TLS/ACME, сеть Caddy→API, healthchecks, MinIO
  healthcheck, `minio-init` (AWS CLI) и приватность bucket, readiness S3/embeddings;
- `bootstrap-vps.sh` на чистом Ubuntu/Debian; UFW/SSH/fail2ban;
- GitHub Actions: verify с тестовым MinIO, fake S2-тесты, gitleaks install/scan,
  GHCR push/pull, SSH deploy, smoke, откат, APK release / debug-signed release,
  secret-scan APK, debug как дополнительный артефакт, EAS fallback;
- release-подпись Expo/Gradle (обычная release и fallback debug-signed release) на
  реальном Android-проекте и установка APK;
- `worker-healthcheck` с реальным worker (таблица/частота heartbeat) — см. риск;
- S3: сборка API/worker-образа с ffmpeg и pinned ONNX e5-base, работа нативного
  ONNX runtime, Prometheus/Grafana/observer live, provisioning dashboard, Telegram-
  доставка, retention-очистка, намеренная поломка/восстановление, `/monitoring/`
  через Caddy — не проверялись;
- сам gitleaks-скан по репозиторию/web/APK и ручной скан CI-логов/VPS-журналов
  (§15) не запускались;
- shell-синтаксис скриптов через shellcheck/bash -n в этом окружении не запускался
  (нет Linux/Docker; MSYS bash в песочнице падает с Win32 error 5). Скрипты написаны
  под bash 5 и требуют `flock`, Docker Compose v2.17+ (`--wait`) и coreutils.

## 14. Риски и ограничения

- **Откат образов не откатывает БД.** Миграции только вперёд; автоматический
  откат при несовместимой схеме невозможен. Нужен ручной restore из бэкапа.
  Pre-deploy backup и offsite-бэкапы в S1 не автоматизированы (TZ S1).
- **Worker heartbeat как healthcheck.** Инфраструктура ожидает upsert
  `worker_heartbeats(worker_id, last_seen_at)` для `WORKER_ID=reels-worker` не реже
  `WORKER_HEARTBEAT_MS`. Если приложение не пишет heartbeat или изменит таблицу/id,
  worker станет unhealthy, `compose up --wait` и деплой упадут (и сработает откат).
  Это осознанная связка с FR-S1-18; при изменении контракта поправить
  `infra/scripts/worker-healthcheck.mjs`/compose.
- **Изменения infra требуют bootstrap.** Push main обновляет только образы
  (Dockerfile/Caddyfile при сборке). Compose/systemd/скрипты/UFW на VPS обновляются
  повторным bootstrap от root; автоматического применения infra-изменений нет.
- **Первый deploy.** До bootstrap VPS deploy job первого push не может пройти;
  нужен ручной `workflow_dispatch` c `deploy_sha` после bootstrap (или защищённый
  environment с одобрением). Это ожидаемый bootstrap-порядок, не сбой CI.
- **Пакеты GHCR.** Приватные пакеты требуют root-only токен на VPS и его ротации;
  без токена нужны публичные пакеты. Политики очистки GHCR нет — образы копятся.
- **Диск VPS и старые образы.** Локальные SHA-теги `API_IMAGE`/`WEB_IMAGE` в
  `reels-deploy`/CI не удаляются; корневой диск 63G (2026-12-20: 100%, 255M avail)
  заполнился, MinIO вернул 507 на seed. Второй диск `/dev/sdb` 80G был подключён, но
  не размечен. Диагностика/безопасная очистка/перенос Docker data-root — `docs/runbook.md`
  §22, `infra/scripts/disk-report.sh`, `prune-old-images.sh`; retention и preflight в
  deploy пока не реализованы. Фактическая RAM на 2026-12-20 — 5919 MB (2 vCPU), не 8 GB.
- **Caddy/TLS.** Caddy слушает 8080/8443 внутри и публикуется как 80/443; HTTP→HTTPS
  редирект задан явно на 443. Если перед VPS появится CDN/другой proxy или порты
  будут другими, Caddyfile/порты нужно менять. Сертификат Let's Encrypt требует
  корректного DNS и доступности 80/443 TCP. HTTP/3 отключён (Caddy слушает
  внутренний 8443; иначе Alt-Svc мог бы рекламировать непубличный порт). Без e-mail
  в ACME уведомления об истечении не настроены.
- **Root login.** При установленном deploy-ключе bootstrap выключает root SSH
  (`PermitRootLogin no`). Потеря deploy-ключа/ошибка в ключе означает доступ только
  через консоль провайдера. Deploy-пользователь ограничен узким sudo.
- **Нет zero-downtime/HA.** Короткий простой при деплое допустим по ТЗ; при
  обновлении Postgres/перезапуске контейнеров сервис кратковременно недоступен.
  Один VPS — единая точка отказа.
- **Бэкапы только локальные.** 14 дней на том же диске; потеря VPS теряет данные и
  бэкапы. Внешняя копия — вручную/в следующих спринтах. Объектов S3 в S1 нет.
- **Ограничения ресурсов.** mem_limit: postgres 1g, minio 512m, api 1536m, worker 2560m
  (S3.5: модель, ffmpeg и Remotion + Chrome Headless Shell; решение до замера — §18),
  caddy 256m, prometheus 512m, grafana 512m, observer 512m (порядка 7.25 GB суммарно);
  целевой VPS 4 vCPU/8 GB, нужен замер RAM/CPU/latency e5-base и 30-с Remotion-рендера.
  Watchdog/healthcheck создают фоновую нагрузку.
- **S3-мониторинг не гейт API.** Deploy проверяет только `/health/ready` API и
  артефакт модели; health Prometheus/Grafana/observer — диагностика. При этом
  отсутствие обязательных monitoring/*-переменных в `.env` — ошибка конфигурации:
  Compose/ bootstrap не поднимут стек, пока они не заданы. Это не health-гейт, а
  отсутствие конфигурации.
- **S3-модель e5-base.** Сборка API-образа требует заполненных пинов
  `infra/model/e5-base.lock` (revision + SHA-256 файла модели); без них images job
  падает осознанно. Модель добавляет 0,3–1,2 GB к образу и ~0,6–1 GB RAM на процесс;
  API-лимит 1536m, worker — 2560m (S3.5), окончательно — по замеру §18. HF вызывается
  только при сборке; runtime — нет.
- **S3.5 Remotion/Chromium.** Образ worker получает Chrome Headless Shell, бандл и
  шрифты (плюс ~сотни МБ к образу); 30-с рендер 1080×1920/30 fps и peak RSS/CPU на VPS
  ещё не измерены. До замера действует предварительное решение worker 2560m; при
  превышении/OOM — отдельный render-worker отдельным решением. Sandbox Chromium по
  умолчанию включён; `REMOTION_DISABLE_SANDBOX=true` — только с зафиксированным
  риском. Лицензия Remotion — до 3 сотрудников/частное использование; иное — отдельное
  решение пользователя. Подробно — §18.
- **S3-откат.** Rollback на pre-S3 (S2) API-образ оставит observer без
  `start:observer` (мониторинг деградирует); API/worker восстанавливаются, health
  наблюдателя не гейт. Откат не откатывает Prometheus/Grafana volumes, audit-таблицы
  и модель в образе.
- **S3-внешний uptime.** Монитор на том же VPS не заметит падение VPS; внешний
  uptime-монитор вне S3 и настраивается отдельно. Alertmanager не добавляется:
  алерты доставляет observer; правила/пороги — его логика.
- **S3-секреты.** `MONITORING_AGENT_TOKEN`, `OBSERVER_SERVICE_TOKEN`,
  `OBSERVER_DATABASE_URL`, `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`,
  `GRAFANA_ADMIN_PASSWORD` — только root-only VPS `.env`; в CI — заглушки. Agent
  token read-only и не проходит на audit-endpoint; service token — только audit.
  Значения не выводятся в отчёты/логи и не попадают в `.github`/APK/web.
- **APK.** Primary APK всегда standalone release. Без четырёх Android-секретов он
  подписывается debug-keystore и помечается `debug-signed release`: это не production
  signing identity, и для обычной release-подписи нужен keystore. Debug-вариант —
  только дополнительный артефакт, он требует Metro. CI патчит сгенерированный
  Gradle-шаблон, при нестандартной структуре/другом DSL сборка упадёт, а не подпишется
  неверно. Debug-keystore генерируется вне отслеживаемого репозитория (prebuild
  `android/` или CI); его стабильность между runner-запусками не гарантируется, если
  prebuild-шаблон меняет ключ. Android SDK/NDK-версии зависят от Expo/RN и окружения
  GitHub runner; сборка не проверена реально. EAS-облако не получает env runner — API
  URL должен быть в EAS profile env. Отдельный APK workflow не ждёт verify; смотреть
  оба workflow перед приёмкой.
- **Секреты в env.** Deploy-скрипт читает root-only `.env` через shell source;
  значения с пробелами/спецсимволами должны быть корректно экранированы. Пароль БД
  в `DATABASE_URL` должен совпадать с `POSTGRES_PASSWORD` и быть URL-encoded.
  `LLM_PROVIDER=fake` в production делает readiness/worker неготовыми.
- **APK/outputs.** Primary-артефакт `android-apk-<sha>` содержит один primary APK;
  debug-вариант при наличии выкладывается отдельным артефактом
  `android-debug-apk-<sha>`. При flavor/split-сборках берётся первый найденный APK;
  по умолчанию Expo-шаблон один APK. Debug-сборка может не собраться, не блокируя
  primary (continue-on-error).
- **Порядок деплоев.** Job concurrency и flock сериализуют deploy, но при
  одновременных push в main порядок применения может не совпасть с порядком push
  (GitHub не гарантирует FIFO для concurrency). Ручной `deploy_sha` — способ
  привести стенд к нужному тегу.
- **Права GitHub.** Если policy репозитория запрещает `packages: write` или
  environment secrets недоступны, workflow упадёт до деплоя; это конфигурация
  пользователя. AI-ключ в CI не нужен.

## 15. Ручной секрет-скан CI-логов и VPS-журналов (B31-7)

Автоматического скана собственных CI-логов и VPS-журналов в workflow нет: это
ручная процедура для завершённого CI run и текущего VPS. Выполняют DevOps/тестировщик
по защищённой процедуре. `.env`, сырые JWT/пароли/ключи и полный текст логов в отчёт
не переносятся; в отчёт пишутся версия gitleaks, run id/дата, scope, результат и
отсутствие значений секретов. Эфемерные тестовые значения, сознательно созданные
CI-шагом на этот run (JWT/seed-пароли/тестовые S3-креды), не являются production-
секретами, но их значения всё равно не выводятся и не копируются.

1. CI-логи (нужен `gh`, авторизованный с правом чтения Actions; только завершённый run):

```bash
install -d -m 700 /tmp/reels-ci-logs
umask 077
gh run view <run_id> --log > /tmp/reels-ci-logs/ci-<run_id>.log
bash infra/scripts/install-gitleaks.sh /tmp/reels-gitleaks
/tmp/reels-gitleaks/gitleaks detect --no-git \
  --source /tmp/reels-ci-logs \
  --config infra/gitleaks.toml --redact --no-banner --exit-code 1
rm -rf /tmp/reels-ci-logs /tmp/reels-gitleaks
```

2. VPS-журналы (root, через консоль провайдера или `su -`: deploy-пользователь
   журналы и `.env` не читает). `reels-install-gitleaks` и `gitleaks.toml` ставятся
   bootstrap-ом в `/usr/local/sbin` и `/opt/reels-factory`:

```bash
install -d -m 700 /root/reels-log-scan
umask 077
journalctl -u reels-factory.service -u reels-watchdog.service -u reels-backup.service \
  --since today > /root/reels-log-scan/journal.log
for c in reels-api reels-worker reels-minio; do
  docker logs --since 24h "$c" > "/root/reels-log-scan/$c.log" 2>&1
done
/usr/local/sbin/reels-install-gitleaks /usr/local/bin
gitleaks detect --no-git --source /root/reels-log-scan \
  --config /opt/reels-factory/gitleaks.toml --redact --no-banner --exit-code 1
rm -rf /root/reels-log-scan
```

Находка — блокер B31-7: разобрать шаг/правило, убрать попадание секрета в логи,
ротировать затронутый ключ; значения в отчёт и чат не выводить. Репозиторий/web/APK
сканируются автоматически в `ci-cd` и `android-apk`; их отчёты — артефакты
`secret-scan-<sha>`/`SECRET_SCAN.txt`.

## 16. Backlog Day 31: инфраструктурные проверки (B31-4…B31-7)

Процедуры готовы, но реальные проверки на VPS выполняются только после доступа и
прямой команды пользователя; подготовка не выдаётся за pass. Краткий чек-лист —
`docs/runbook.md` §11.

- **B31-4 Reboot VPS.** Создать job в `processing` (fake `slow`/согласованное окно),
  зафиксировать job_id/время, перезагрузить VPS. После reboot: `docker compose ps`,
  healthy `reels-postgres`/`reels-minio`/`reels-api`/`reels-worker`/`reels-caddy`,
  `/health/ready`, сохранность данных и RAG-документов, восстановление job через
  lease/timeout без дублей. След: job_id, время, статусы, события/lease. Механика
  автозапуска — §9.
- **B31-5 Clean bootstrap.** На чистом VPS (или отдельном тестовом) выполнить
  одну документированную команду bootstrap (§5) с S2-env; проверить миграции, seed,
  приватный bucket без публичной политики, health. Повторить bootstrap — без дублей
  и без пересоздания данных. След: логи, список миграций, результат повтора.
- **B31-6 Drift-PR.** В тестовой ветке изменить DTO/OpenAPI без перегенерации,
  открыть PR; job `verify` с `contract:check` обязан упасть; изменение откатить.
  След: ссылки на красный и зелёный CI run. S1-критерии не переоткрываются.
- **B31-7 Secret-scan APK/CI.** Автоматические отчёты: `secret-scan-<sha>` (repo +
  web) и `SECRET_SCAN.txt` (APK assets/res); ручной скан CI-логов/VPS-журналов — §15.
  В отчёт: версия gitleaks, SHA APK, scope, результат; значения секретов не
  приводятся. B31-1…B31-3 (APK на устройстве, реальный AI-job, браузерный UI/owner-
  метрики) — зона тестировщика/разработчика; DevOps предоставляет APK-артефакт и
  health-следы.

## 17. Sprint 3 (Day 33): мониторинг, observer, e5-base/768 и ffmpeg

### 17.1 Состав и контракт с приложением

- Compose: добавлены `prometheus` (9090 только `backend`), `grafana` (3000 только
  `backend`+`edge`, наружу через Caddy `/monitoring/`), `observer` (тот же
  `${API_IMAGE}:${IMAGE_TAG}`, command
  `pnpm --filter ./apps/api start:observer`, отдельных volume нет). `api`, `worker`,
  `postgres`, `minio`, `minio-init`, `caddy` сохранены. Redis/Alertmanager/ClickHouse/
  OTel/внешних SaaS нет.
- Ожидаемый контракт разработчика для observer (не менять S1/S2-контракты):
  скрипт `apps/api` `start:observer`; HTTP `/metrics` на `OBSERVER_METRICS_PORT`
  (9465) для Prometheus; health на `OBSERVER_HEALTH_PORT` (3003), который отвечает
  2xx на один из `/health`, `/health/live`, `/health/ready`, `/healthz`; отчёты/
  алерты по расписанию через pg-boss `reels-observer` с `OBSERVER_DATABASE_URL`;
  чтение метрик через `MONITORING_API_URL` + `MONITORING_AGENT_TOKEN`; audit через
  `OBSERVER_AUDIT_API_URL` + `OBSERVER_SERVICE_TOKEN`; Telegram Bot API через
  `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`. Observer не получает `LLM_API_KEY`,
  `OPENAI_API_KEY`, S3-креды, пользовательские JWT и бизнес-`DATABASE_URL`.
- API/worker: `/metrics` на 3000/`WORKER_METRICS_PORT`; readiness API **не** зависит
  от Prometheus/Grafana/observer и проверяет локальную модель (загрузка, 768,
  revision/checksum). `METRICS_ENABLED=true` в production.
- Prometheus-цели (конфиг `infra/monitoring/prometheus/prometheus.yml`, рендерится
  entrypoint'ом из `PROMETHEUS_SCRAPE_INTERVAL`, `WORKER_METRICS_PORT`,
  `OBSERVER_METRICS_PORT`): `api:3000/metrics`, `worker:<9464>/metrics`,
  `observer:<9465>/metrics`, self `prometheus:9090`. Retention
  `PROMETHEUS_RETENTION` (30d). Volume `prometheus_data`.
- Grafana provisioning: datasource `Prometheus` (uid `reels-prometheus`,
  `http://prometheus:9090`), dashboard `Reels Factory — S3 monitoring` (uid
  `reels-factory-s3`, 10 панелей: requests/errors/cost/latency/tokens/tools/queues/
  heartbeat/budget/observer). Ручная настройка не требуется; UI-редактирование
  отключено. Volume `grafana_data`.

### 17.2 Env на VPS (только имена; значения не печатать)

Обязательные S3-дополнения к `.env` (полный список — `infra/.env.example`):

- embeddings: `EMBEDDING_PROVIDER=local`, `EMBEDDING_MODEL=intfloat/multilingual-e5-base`,
  `EMBEDDING_MODEL_REVISION`, `EMBEDDING_MODEL_PATH=/app/models/multilingual-e5-base`,
  `EMBEDDING_MODEL_SHA256`, `EMBEDDING_DIMENSIONS=768`, `EMBEDDING_MAX_TOKENS=512`;
  `OPENAI_API_KEY` не нужен/не используется;
- monitoring/observer/Telegram: `GRAFANA_ADMIN_USER`, `GRAFANA_ADMIN_PASSWORD`,
  `GRAFANA_ROOT_URL=https://<домен>/monitoring/`, `MONITORING_AGENT_TOKEN`,
  `OBSERVER_SERVICE_TOKEN`, `OBSERVER_DATABASE_URL`, `TELEGRAM_BOT_TOKEN`,
  `TELEGRAM_CHAT_ID`;
- опционально с дефолтами: `METRICS_ENABLED`, `WORKER_METRICS_PORT`,
  `PROMETHEUS_IMAGE`, `GRAFANA_IMAGE`, `PROMETHEUS_RETENTION`,
  `PROMETHEUS_SCRAPE_INTERVAL`, `PROMETHEUS_URL` (default http://prometheus:9090),
  `MONITORING_API_URL`,
  `OBSERVER_AUDIT_API_URL`, `OBSERVER_SCHEDULE_CRON`, `OBSERVER_REPORT_PERIOD_HOURS`,
  `OBSERVER_QUEUE_NAME`, `OBSERVER_HEALTH_PORT`, `OBSERVER_METRICS_PORT`,
  `MONITORING_*` пороги/окна/cooldown/retention, `MONITORING_REPORT_CHANNEL`,
  `MONITORING_DELIVERY_TIMEOUT_MS`, `RENDER_*`, `FFMPEG_PATH`, `FFPROBE_PATH`,
  `S3_MEDIA_PREFIX`, `MUSIC_*`, `TEMPLATE_*`.

Bootstrap проверяет: `EMBEDDING_PROVIDER=local`, модель/размерность/512, форматы
revision (40 hex) и SHA-256 (64 hex), путь внутри `/app/models/`, внутренний
`S3_ENDPOINT`, длины S3/мониторинг-секретов, различие agent/service-токенов и
`OBSERVER_DATABASE_URL != DATABASE_URL`, `GRAFANA_ROOT_URL == https://<домен>/monitoring/`,
`MONITORING_REPORT_CHANNEL` пустой или `telegram`. Значения не выводятся. Модель
дополнительно проверяется deploy-агентом в новом образе и API readiness.

### 17.3 Модель e5-base/768 (пины и сборка)

1. `infra/model/e5-base.lock` заполнен по решению пользователя (quantized после
   замера VPS §17.8): `E5_ARTIFACT_REVISION=1ec9243030a27d1a115d5c340572074c125b58b2`,
   `E5_MODEL_FILE=onnx/model_quantized.onnx`,
   `E5_MODEL_SHA256=df7a9a29309e3ad491e1783adf8baee710262cc06079c7cbab63c630277fac94`,
   `E5_FILES="config.json tokenizer.json tokenizer_config.json special_tokens_map.json onnx/model_quantized.onnx"`.
   fp32 `onnx/model.onnx` (sha256 `84a4d426...6d7a77aa`) оставлен только историческим
   комментарием; полные значения — `infra/model/README.md`.
2. На VPS в `.env` задать те же `EMBEDDING_MODEL_REVISION`/`EMBEDDING_MODEL_SHA256`
   (плюс `EMBEDDING_MODEL_PATH=/app/models/multilingual-e5-base`). Bootstrap сверяет
   эти значения с закреплёнными quantized-пинами.
3. Сборка API/worker-образа (`infra/Dockerfile.api`): стадия `model` скачивает
   закреплённые файлы по revision, строит `SHA256SUMS`/`manifest.json`, сверяет
   SHA-256 файла модели с `E5_MODEL_SHA256` и падает при несовпадении; runtime-стадия получает
   `/app/models/multilingual-e5-base` и `ffmpeg`/`ffprobe`, `libgomp1`/`libstdc++6`
   для нативного ONNX runtime. Рантайм HF не вызывает. Сборка/CI задают
   `ONNXRUNTIME_NODE_INSTALL=skip`: это CPU-only ONNX Runtime, без postinstall-
   загрузки CUDA 12 EP; CI image-check проверяет отсутствие CUDA/TensorRT providers.
4. Деплой: `reels-deploy` до переключения запускает
   `infra/scripts/verify-embedding-model.sh` в новом образе (файлы + манифест); для
   pre-S3 образа скрипта нет — шаг пропускается (откат на S2-образ возможен).
   API readiness должен проверить загрузку/768/revision/checksum.
5. CI: verify проверяет monitoring-конфиги (без модели); images собирает API-образ с
   моделью и проверяет `ffmpeg`/`ffprobe`, наличие модели, загрузку ONNX runtime
   (`onnxruntime-node`/`@xenova/transformers`/`@huggingface/transformers`) и создание
   ONNX-сессии на `onnx/model_quantized.onnx`. Пины формата заполнены (quantized);
   verify/APK от них не зависят. Зависимость `onnxruntime-node` должна быть в
   `apps/api/package.json` и `pnpm-lock.yaml` (иначе `--frozen-lockfile`).

### 17.4 Health, deploy и откат

- Deploy-агент: pull `api/worker/caddy/minio/prometheus/grafana` (и pinned
  `minio-init`), поднять postgres/minio, bucket, проверить модель, миграции/seed,
  `compose up -d --remove-orphans` **без `--wait`**, затем ждать только
  `/health/ready` API (до 60 с) и записать диагностические статусы
  `reels-prometheus`/`reels-grafana`/`reels-observer`. Health мониторинга не гейт.
  Провал проверки модели/миграций происходит до переключения (стек не меняется);
  автоматический откат образов — только при провале API readiness после `up` и только
  на S3-совместимый предыдущий тег (pre-S3 определяется и пропускается с сообщением).
- `reels-factory.service` (reboot) вызывает `reels-deploy start`: то же без `--wait`;
  monitoring поднимается вместе со стеком; watchdog перезапускает unhealthy
  monitoring-контейнеры.
- Проверка: `curl -fsS https://<домен>/api/health/ready` (200; worker online —
  информационно), `docker compose ps` (root, актуальный `IMAGE_TAG`), Grafana
  `https://<домен>/monitoring/` (вход owner), Prometheus `/prometheus` не публичен;
  публичные `/metrics`, `/api/metrics`, `/api/v1/internal/*` → 404 (smoke проверяет
  два последних).
- Rollback: `reels-deploy rollback <prev-sha>` возвращает api/web (и observer на том
  же API-образе). Миграции не откатываются; Prometheus/Grafana volumes и audit-таблицы
  сохраняются. На pre-S3 образе observer не запустится (нет `start:observer`) —
  мониторинг деградирует; это не гейт. **Важно:** откат образа на pre-S3 (S2) тег при
  S3-`.env`/схеме (EMBEDDING_PROVIDER=local, миграция 1536→768) не является
  поддерживаемой конфигурацией: старый config не примет `local`, а миграция
  forward-only. Автоматический откат безопасен между S3-совместимыми тегами; для
  возврата к S2 нужны S2-env и восстановление БД из бэкапа по §8.

### 17.5 Отчёты, алерты, Telegram, retention

- Observer по расписанию (`OBSERVER_SCHEDULE_CRON`, период 24 ч UTC) формирует
  отчёт (расход/токены/запросы/топ дорогих и медленных/доля ошибок/retry/tools/
  бюджет), отправляет в Telegram-чат владельца (только исходящие) и пишет audit
  через внутренний endpoint. Ручной запуск — owner `POST /v1/monitoring/reports`;
  вопрос — `POST /v1/monitoring/ask`/web, не через бота.
- Алерты (ошибки/бюджет/деградация) оценивает observer; дедупликация/cooldown/
  resolved по правилам; при сбое доставки — `failed`, retry/backoff. Один путь
  уведомлений — Telegram; Alertmanager/Grafana alerting не дублируют.
- Retention: Prometheus 30 дней; события S1/S2/S3 30 дней; audit observer 90 дней
  (`MONITORING_AUDIT_RETENTION_DAYS`). Очистка по расписанию приложения/observer;
  ручных действий нет. Проверка — на тестовом стенде или явная проверка
  конфигурации/расписания (S3-10/S3-13/S3-14).
- Тестовое сообщение владельцу: инициировать по S3-13, зафиксировать report_id/
  trace_id/id сообщения и `delivered`; проверить отсутствие секретов/ПД/текстов.
  Значения токенов не выводить.

### 17.6 Проверка намеренной поломкой

- Окно согласуется; production-ключи и `.env` не менять; fake-режимы ошибок/бюджета
  — только тестовый стенд.
- Worker: `docker compose stop worker` 2–5 минут → observer жив (отдельный сервис)
  и присылает алерт/отчёт с числами; `up{job="worker"}=0`,
  `reels_worker_heartbeat_age_seconds` растёт, queue depth/oldest age растут,
  `/health/ready` 200 и `worker.online=false`; вернуть worker, проверить resolved/
  отсутствие дублей.
- Prometheus: остановить на 1–2 минуты → monitoring API/observer сообщает
  `degraded`/неполные данные, не нули; API readiness 200; вернуть и проверить
  восстановление данных.
- AI-ошибки/бюджет: только тестовый стенд с `FAKE_*`/временным лимитом; алерт
  немедленный, агент называет метрику/окно/значение; после восстановления —
  resolved, без утечек.
- След в протоколе: время, действие, метрики до/во время/после, ответ агента,
  alert_id, Telegram-сообщение (без секретов), восстановление.

### 17.7 Внешний uptime и ограничения

- Внешний uptime-монитор (проверка `https://<домен>/api/health/live` снаружи, не с
  этого VPS) в S3 не входит и не добавляется. Observer на том же VPS не заметит его
  падение; настроить отдельный монитор вне VPS — ответственность эксплуатации.
- В S3 не проверялись live: сборка образа с моделью, ONNX inference, ffmpeg-рендер,
  Prometheus/Grafana/observer, Telegram, retention, намеренная поломка, `/monitoring/`
  через Caddy. Verified statically: provisioning/Compose/entrypoint/promtool-совместимый
  шаблон, env-примеры (только имена), Caddy-маршруты, отсутствие LLM/S3-секретов у
  observer, `node --check` healthcheck-скриптов, `bash -n` скриптов (где bash доступен).
- `PROMETHEUS_IMAGE`/`GRAFANA_IMAGE` закреплены (`prom/prometheus:v2.53.2`,
  `grafana/grafana:11.2.0`); образы не скачивались/не запускались. При обновлении —
  решение/проверка, не «latest».
- Prometheus TSDB и объектный S3-бэкап не входят в S3; audit-таблицы — в обычном
  `pg_dump`. Prometheus retention 30 дней ограничивает историю метрик; Grafana
  хранит только настройки/дашборды.

### 17.8 Замер fp32 vs quantized на VPS (выполнен; выбран quantized)

Замер выполнен на VPS 2026-12-18; пользователь выбрал **quantized**
`onnx/model_quantized.onnx`. Артефакт `Xenova/multilingual-e5-base` и revision
`1ec9243030a27d1a115d5c340572074c125b58b2` подтверждены; SHA-256:
- `onnx/model_quantized.onnx` (выбран) —
  `df7a9a29309e3ad491e1783adf8baee710262cc06079c7cbab63c630277fac94`
  (278 647 662 байта);
- `onnx/model.onnx` (fp32, исторический) —
  `84a4d426f7e87a6bf5bf195f0bae2c4a7d15f675b23ca96f42fab8326d7a77aa`
  (1 110 059 084 байт);
- `tokenizer.json` — `62c24cdc13d4c9952d63718d6c9fa4c287974249e16b7ade6d5a85e7bbb75626`
  (17 082 660 байт).

Результаты VPS (переданы пользователем): fp32 — образ 3134 MiB, peak RSS 1982 MB,
passage p50 658 ms; quantized — образ 1912 MiB, peak RSS 642 MB, passage p50 305 ms;
quality sanity на одной паре: quantized relevant > unrelated; полноценная
quality-проверка не проводилась. `infra/model/e5-base.lock` заполнен quantized-
вариантом; fp32 — только исторический комментарий.

Подготовлено и использовано пользователем:
- `infra/Dockerfile.embedding-bench` — диагностический образ Node 20 +
  `onnxruntime-node@1.31.1` + один вариант модели; HF только на build, runtime
  `--network none`;
- `infra/scripts/embedding-benchmark.cjs` — внутри контейнера: cold load сессии,
  RSS/пик RSS (`/proc/self/status`), p50/p95 latency короткого `query:` и `passage:`
  512 токенов, CPU user/system/% от wall, потоки, размеры файлов, короткая
  sanity-проверка качества (релевантный passage выше нерелевантного);
- `infra/scripts/run-embedding-benchmark.sh` — обёртка: два отдельных тега
  `reels-factory-embed-bench:fp32|quantized`, по одному контейнеру `--rm`, без портов
  и volume, `--network none`, `--read-only` + tmpfs `/tmp`, `--memory=2048m`,
  `--cpus=2`, `--pids-limit=256`, `--cap-drop ALL`; печатает JSON и удаляет теги.
  Production-образы/контейнеры/volume/БД/MinIO/Caddy и `.env` не затрагиваются.

Процедура, выполненная пользователем (нужен был root/консоль VPS:
deploy-пользователь не в группе docker; CI не использовался):
1. Скопировать содержимое `infra/` на VPS в `/root/reels-bench` так, чтобы
   существовали `/root/reels-bench/Dockerfile.embedding-bench` и
   `/root/reels-bench/scripts/run-embedding-benchmark.sh` (LF, не CRLF).
2. В root-консоли: `cd /root/reels-bench && sudo bash scripts/run-embedding-benchmark.sh 2>&1 | tee /tmp/reels-embed-bench.log`
3. Отчёт: `/tmp/reels-embedding-bench.XXXXXX/` (без секретов).
   При необходимости `BENCH_MEMORY=2560m`, `BENCH_CPUS=2`, `BENCH_READONLY=0`,
   `BENCH_REPORT_DIR=/root/bench-report`.
Не запускать `docker compose up/down`, `reels-deploy`, `reels-backup` и не менять
`/opt/reels-factory/.env` во время замера.

Снимать: `*.image.txt` (размер диагностического образа, model_file/sha);
`model_file_bytes`, `model_dir_bytes`, `tokenizer_file_bytes`, `cold_session_load_ms`,
`rss_mb_after_load`, `peak_rss_mb_after_load`, `rss_mb_end`, `peak_rss_mb_end`,
`query/passage.{token_count,p50_ms,p95_ms,mean_ms}`, `cpu_ms_total`,
`cpu_percent_of_wall`, `threads_at_end`, `quality.relevant_ranks_higher`.
Ориентир на момент замера S3: production API/worker `mem_limit=1536m` каждый + observer `512m`; в S3.5 API остаётся 1536m, worker поднят до 2560m (см. §18.3); целевой
VPS 4 vCPU/8 GB. Бенчмарк — отдельный Node+ONNX процесс (тот же runtime), его RSS —
оценка добавки на процесс API/worker; фактический RSS API/worker замерить после
сборки финального S3-образа (`docker stats --no-stream reels-api reels-worker` или
временный контейнер, без секретов). По итогам выбран quantized: `infra/model/e5-base.lock`
заполнен (`E5_MODEL_FILE=onnx/model_quantized.onnx`, `E5_MODEL_SHA256=df7a...7fac94`,
`E5_FILES` с quantized-файлом), те же значения нужны в VPS `.env`; images job
собирает API-образ. Production deploy — только после тестировщика и прямой команды
пользователя.

Ограничение: замер выполнен пользователем на VPS, DevOps цифры не перепроверял;
бенчмарк не поднимает Nest/БД/очередь и не заменяет приёмочный S3-22; полноценная
quality-проверка не проводилась; фактический RSS API/worker после загрузки
quantized-модели проверить после сборки/деплоя S3-образа.

### 17.9 Telegram: сетевой обход DNS-блокировки на VPS

Симптом (live VPS): DNS отдаёт `api.telegram.org` → `149.154.166.110`, TCP 443 до
этого IP — timeout; IPv6-маршрута нет. Альтернативный публичный IP
`149.154.167.220` отвечает Telegram: 302 на `core.telegram.org/bots`, валидный TLS.
Токен ни при чём.

Решение в infra: `observer` получает
`extra_hosts: - "api.telegram.org:${TELEGRAM_API_IP:-149.154.167.220}"` (только
observer — API Telegram не отправляет; observer дополнительных секретов не
получает). `/etc/hosts` контейнера направляет имя на рабочий IP; TLS/SNI/Host
остаются `api.telegram.org`, `--insecure`/отключение проверки не используются.
`TELEGRAM_API_IP` — публичный не-секретный параметр в `infra/.env.example`,
переопределяется в VPS `.env` при смене IP; `TELEGRAM_API_BASE_URL` сохранён.

Проверка с VPS (root/консоль, сеть):
```bash
curl -sS -o /dev/null -w 'http=%{http_code} ip=%{remote_ip}\n' \
  --resolve api.telegram.org:443:149.154.167.220 https://api.telegram.org/bots
# ожидается http=302
```
После подъёма observer (root, актуальный `IMAGE_TAG`):
```bash
cd /opt/reels-factory
export IMAGE_TAG="$(cat state/current)"
docker compose --env-file .env -f docker-compose.yml exec -T observer cat /etc/hosts | grep telegram
docker compose --env-file .env -f docker-compose.yml exec -T observer \
  curl -sS -o /dev/null -w '%{http_code}\n' https://api.telegram.org/bots
# ожидается 302
```
Ограничение: IP может измениться; это обход DNS-блокировки, а не постоянное
решение. Замена — рабочий DNS VPS/прокси; при другом домене в
`TELEGRAM_API_BASE_URL` extra_hosts для `api.telegram.org` не поможет. Токен не
печатать; входящий бот/polling не используются (Q-S3-2).

## 18. Sprint 3.5 (Remotion/визуал): образ, Chromium, шрифты, ресурсы и лицензии

Основа: `learn/final-project/tz-sprint-3.5.md` v1.1 §5/§10/§11/§14/§15,
`scenarios-sprint-3.5.md` (S35-10/S35-18/S35-19), `docs/architecture.md` ADR-023/§22,
`packages/remotion/README.md`. На 2026-12-18 инфраструктура S3.5 подготовлена статически;
реальная сборка образа, CI, VPS-замер и деплой в этом заходе **не выполнялись**
(в среде DevOps нет Docker/VPS; `.env` не читался, секреты не выводились).

### 18.1 Что в образе и контракт с приложением

- API и worker — один образ (`infra/Dockerfile.api`), Node 20, ffmpeg/ffprobe,
  локальная ONNX-модель e5-base/768 (S3) сохранены. S3.5 добавляет:
  - собранный фиксированный бандл 4 композиций (`@reels/remotion`) в
    `/app/remotion-bundle` (`index.html`, `bundle-info.json`, `public/fonts`):
    `photo_slideshow`, `meme_caption`, `author_intro_memes`, `quote_card`;
    `bundle-info.json` фиксирует `design_code_version=design-code.v4` и поддержку
    `design_code_versions=[design-code.v1, design-code.v2, design-code.v3, design-code.v4]`;
    Remotion id — `photo-slideshow`, `meme-caption`, `author-intro-memes`,
    `quote-card` (без `_`, маппинг в пакете);
  - Chrome Headless Shell в `/opt/chrome-headless-shell/chrome-headless-shell`
    (симлинк на фактический бинарник; версия из закреплённого
    `@remotion/renderer` 4.0.550 — `158.0.8127.2-remotion-v3`);
  - шрифты с кириллицей `DejaVu Sans`/`Liberation Sans` (Regular/Bold) из
    `fonts-dejavu-core`/`fonts-liberation`, каталог `/usr/share/fonts/truetype`;
    они же вкопированы в `public/fonts` бандла.
  - системные библиотеки Chrome Headless Shell (libnss3/libnspr4/libgbm1/libxkbcommon0/
    libxcomposite1/libxdamage1/libxfixes3/libxrandr2/libpango-1.0-0/libcairo2/
    libasound2/libx11-6/libxcb1/libxext6/libexpat1/libfontconfig1/libdbus-1-3/
    libxshmfence1/libx11-xcb1/libxi6/libxtst6); GTK не ставится (headless).
- Env worker (Compose/образ): `REMOTION_BUNDLE_DIR=/app/remotion-bundle`,
  `REMOTION_CHROMIUM_PATH=/opt/chrome-headless-shell/chrome-headless-shell`,
  `REMOTION_FONTS_DIR=/usr/share/fonts/truetype`, `REMOTION_CONCURRENCY=1`,
  `REMOTION_DISABLE_SANDBOX=false`, `RENDER_CONCURRENCY=1`. `RENDER_CONCURRENCY`
  ограничен схемой приложения (`max(1)`), `REMOTION_CONCURRENCY` по умолчанию 1.
- Рантайм не скачивает бандл/браузер/шрифты: движок требует готовый бандл и
  `REMOTION_CHROMIUM_PATH`, `ensureBrowser` в нём не вызывается. Скачивание Chrome
  выполняется только на build образа (и в CI-тесте на runner).
- Приватный S3/MinIO для медиа шаблонов сохраняется (S3-контур, `S3_MEDIA_PREFIX`);
  публичных bucket/URL нет. `storage_key` наружу не отдаётся, `author` медиа не
  управляет.

### 18.2 Сборка образа и CI

1. В builder (`node:${NODE_VERSION}-bookworm`) ставятся `fonts-dejavu-core`/
   `fonts-liberation`, выполняется `pnpm install --frozen-lockfile`, сборка пакетов
   и `apps/api`. Затем:
   `REMOTION_BUNDLE_DIR=/repo/remotion-bundle REMOTION_FONTS_DIR=/usr/share/fonts/truetype pnpm --filter @reels/remotion run bundle`.
   Бандл собирается webpack’ом `@remotion/bundler`; `REMOTION_BUNDLER=rspack` —
   необязательный build-time переключатель для сред без внешнего esbuild.
2. Chrome Headless Shell ставится на build-этапе через
   `ensureBrowser({chromeMode:"headless-shell"})` из закреплённого `@remotion/renderer`;
   каталог с бинарником копируется в `/opt/chrome-headless-shell`, после чего кэш
   `node_modules/.remotion` удаляется (без дублирования в образе). Версия браузера
   определяется версией Remotion в `pnpm-lock.yaml`; менять её вручную нельзя без
   обновления lock/пересборки/проверки.
3. Runtime-стадия получает `/app/remotion-bundle`, `/opt/chrome-headless-shell`,
   шрифты/библиотеки и `REMOTION_*` env. Сборка образа требует сети (HF-модель и
   Chrome), рантайм — нет.
4. CI (`ci-cd.yml`):
   - `verify`: после `build` ставит шрифты и библиотеки Chrome на runner, собирает
     тот же бандл, скачивает закреплённый Chrome Headless Shell (только для теста),
     выполняет `CI=true pnpm --filter @reels/remotion run test:render` — реальный
     рендер 4 композиций 1080×1920/30 fps/H.264 без аудио и ffprobe-проверку. Без
     бандла/браузера/ffmpeg тест в CI падает (не skip), ffmpeg-подмены/макета нет.
   - `images` (api): дополнительно проверяет в образе `bundle-info.json` (schema
     `remotion-bundle.v1`, version `composition-bundle.v1`, Remotion `4.0.550`,
     `design_code_version=design-code.v4`, `design_code_versions` включает v1, v2, v3 и v4),
     `index.html`, `public/fonts` (4 файла), Chrome
     `--version` с `158.0.8127.2`, `REMOTION_*` env, non-root, отсутствие
     `/app/node_modules/.remotion`, всё — при `--network none`.
   - существующие verify/images/deploy/contract/APK-шаги сохранены; production-ключи
     не передаются; timeout verify увеличен до 45 мин (бандл + Chrome + render).
   - CI-прогон с этими шагами в этом заходе не выполнялся.
5. Локальная сборка (если есть Docker):
   ```bash
   docker build -f infra/Dockerfile.api --build-arg GIT_SHA=local -t reels-api:local .
   # fake-локально без ONNX-модели:
   docker build -f infra/Dockerfile.api --build-arg INCLUDE_EMBEDDING_MODEL=0 \
     --build-arg GIT_SHA=local -t reels-api:local .
   ```
   Внутри образа: `/app/models/multilingual-e5-base`, `/app/remotion-bundle`,
   `/opt/chrome-headless-shell/chrome-headless-shell`, `/usr/share/fonts/truetype`.

### 18.3 Compose, ресурсы и решение

- Compose worker: `REMOTION_*` (выше), `RENDER_CONCURRENCY: ${RENDER_CONCURRENCY:-1}`,
  `REMOTION_CONCURRENCY: ${REMOTION_CONCURRENCY:-1}`,
  `REMOTION_DISABLE_SANDBOX: ${REMOTION_DISABLE_SANDBOX:-false}`.
  `REMOTION_BUNDLE_DIR`/`REMOTION_CHROMIUM_PATH`/`REMOTION_FONTS_DIR` — фиксированные
  пути образа.
- Worker: `mem_limit: 2560m`, `shm_size: 512mb`. Решение 2026-12-18 (до обязательного
  замера): поднять 1536m → 2560m; отдельный render-worker не вводить, пока замер не
  покажет такую необходимость. Условия пересмотра: peak RSS (worker+Chrome) выше
  ~2,5 ГБ, OOM/рестарты, деградация `/health/ready`/S1–S3, либо нехватка RAM на VPS
  4 vCPU/8 GB → отдельный render-worker явным решением; скрыто отключать Remotion/
  уменьшать объём нельзя.
- Сумма лимитов: postgres 1g + minio 512m + api 1536m + worker 2560m + caddy 256m +
  prometheus 512m + grafana 512m + observer 512m ≈ 7,25 GB. Лимиты — потолки, не
  фактическое потребление; итог — по замеру.
- Проверка конфигурации: `infra/scripts/check-monitoring.sh` (verify) проверяет
  Compose через `docker compose config` с dummy-значениями, в т.ч. worker
  `REMOTION_*`/`RENDER_CONCURRENCY` и `mem_limit` 2560m, отсутствие публичных портов
  monitoring и т.д. `--no-sandbox` по умолчанию выключен.

### 18.4 Замер 30-с ролика (план; НЕ выполнен)

Цель S35-19: 30-с ролик 1080×1920/30 fps (Remotion) на целевом worker/VPS; записать
wall-time, peak RSS worker/Chromium, CPU, размер образа; сравнить с ffmpeg; проверить
`mem_limit`/VPS 4 vCPU/8 GB; зафиксировать решение. Предусловия: активный шаблон 4
типов на 30 с и фиксированные медиа с правами (данные владельца; на 2026-12-18 —
blocked), согласованное окно на VPS. В среде DevOps замера не было; **не выдавать
план за результат**.

Команды/замер (root/консоль VPS, без печати `.env`):
```bash
cd /opt/reels-factory
SIZE=$(docker image inspect "$(docker inspect reels-worker --format '{{.Config.Image}}')" --format '{{.Size}}')
echo "image_size_bytes=$SIZE"
# фоновая выборка статистики на время рендера (1 с)
( while sleep 1; do date +%s; docker stats --no-stream \
    --format '{{.Name}} {{.MemUsage}} {{.CPUPerc}}'; done ) > /tmp/reels-render-stats.log &
# ... запустить 30-с рендер через обычный API/job-путь ...
# после рендера:
docker inspect reels-worker --format 'OOM={{.State.OOMKilled}} restarts={{.RestartCount}}'
docker compose exec -T worker sh -c 'cat /sys/fs/cgroup/memory.peak 2>/dev/null || true'
curl -fsS https://<домен>/api/health/ready
```
- Wall-time — по событиям/логам `render.started`/`render.completed` (секунды).
- Peak RSS — максимум MEM USAGE из `docker stats` (агрегат контейнера, включая Chrome)
  и/или `memory.peak` cgroup v2; для отдельных процессов — `ps -eo pid,comm,rss` в
  момент пика (Chrome запускает несколько процессов).
- CPU — `CPUPerc` (100% = 1 ядро) или дельта `cpu.stat`; ffprobe итогового файла —
  1080×1920, 30 fps, H.264, 30 с, аудио только `with_music`/выбранный трек.
- Сравнение с ffmpeg: тем же образом/на том же VPS отрендерить эквивалентный 30-с
  1080×1920/30 fps H.264 ролик ffmpeg-путём (benchmark-only), замерить те же
  wall-time/RSS/CPU, сравнить качество кадров. Это сравнение, а не замена Remotion.
- Результат — числа, дата, SHA образа, конфиг/шаблон, условия; без секретов/ПД.
  Затем обновить решение по `mem_limit`/render-worker в этом runbook/Compose и
  зафиксировать в `learn/final-project/devops.md`/протоколе. До этого S35-19 blocked.

### 18.5 Добавление шаблона и медиа (owner, без ручных правок БД/S3)

- Медиа: owner через web/API `POST /v1/template-media` (multipart: `file`, `kind`,
  `rights`, `rights_basis`, `rights_confirmed`, `Idempotency-Key`) → приватный
  S3/MinIO под `S3_MEDIA_PREFIX`; в БД метаданные/checksum, `storage_key` наружу не
  отдаётся. Лимиты — `TEMPLATE_MEDIA_*` env (имена в `.env.example`): фото ≤10 MB,
  сторона ≤4096, jpeg/png/webp; видео ≤100 MB, 1–30 с, ≤3840×3840, mp4/webm.
  Видео всегда `mute=true`; `rights_confirmed` обязателен для использования.
- Шаблон: owner создаёт версию (`POST /v1/templates`, `POST /v1/templates/{id}/versions`)
  с `composition_type` из 4 типов и `composition` (сцены 3–6, сумма ≤30 с, слоты,
  медиа `asset_id`+checksum, палитра/шрифты, `design_code_version=design-code.v4` для
  активных seed-версий всех 4 типов; v1/v2/v3 остаются историей),
  активирует/архивирует через owner-API/UI. Экземпляр = конфиг; новый тип/композиция
  — только код + пересборка образа (AI-конвейер не реализуется, Q-B8).
- `author` видит только активные, управление — 403; archived не выбирается; новые
  job с archived отклоняются; старые версии/v1-манифесты читаемы. Медиа не удаляются
  (архив), замена — новый ассет/версия; уже зафиксированные версии не меняются.
- Не загружать медиа напрямую в bucket в обход API (нет проверки прав/checksum/MIME).

### 18.6 Запуск и отладка

- Проверка контейнера:
  ```bash
  docker compose exec -T worker sh -c 'cat /app/remotion-bundle/bundle-info.json; \
    /opt/chrome-headless-shell/chrome-headless-shell --version; \
    ls -l /usr/share/fonts/truetype/dejavu /usr/share/fonts/truetype/liberation'
  ```
- Перед выкладкой: `pnpm --filter @reels/remotion run test:unit`,
  `pnpm --filter @reels/remotion run test:render` (с `REMOTION_BUNDLE_DIR`/
  `REMOTION_CHROMIUM_PATH`), `pnpm --filter @reels/api typecheck`.
- Диагностика ошибок: `RENDER_FAILED` про бандл/`index.html`/`bundle-info.json` — env
  и содержимое `/app/remotion-bundle`; про `REMOTION_CHROMIUM_PATH` — путь/симлинк/
  исполняемость/`--version`; падение Chrome — non-root, `/dev/shm` (`shm_size`),
  логи worker, затем при необходимости `REMOTION_DISABLE_SANDBOX=true` только с
  зафиксированным риском; `TEXT_OVERFLOW`/`TEMPLATE_*`/`COMPOSITION_UNSUPPORTED` —
  контент/конфиг/медиа, не образ; `RENDER_TIMEOUT` — замер, не менять таймаут/движок
  молча; OOM/рестарты — §18.3/§18.4.
- Временные файлы (`RENDER_TMP_DIR`, `remotion-serve`, медиа) очищаются при успехе и
  ошибке; частичный файл не `ready`; логи JSON без секретов/текстов/ПД/`storage_key`.
- Перезапуск worker безопасен: lease/heartbeat/sweep S3 сохранены; один рендер
  одновременно (`RENDER_CONCURRENCY=1`).

### 18.7 Лицензии

- **Remotion** (`node_modules/remotion/LICENSE.md`): free license для частного лица,
  некоммерческой организации и for-profit до 3 сотрудников; иное — Company License
  (платно). Текущее использование — частное/до 3 человек; при изменении — отдельное
  решение пользователя до эксплуатации. Не перепродавать/не перелицензировать
  производные Remotion; сохранять лицензию.
- **Chromium/Chrome Headless Shell**: Chromium под BSD-3-Clause + third-party
  licenses; установленный бинарник — сборка Remotion для тестирования (не Chrome для
  пользователя). Сохранять лицензии/NOTICE, не публиковать браузер/порт наружу; при
  распространении образа — проверить условия. Полный юридический аудит не выполнялся.
- **Шрифты**: DejaVu Sans — DejaVu Fonts License (производная Bitstream Vera,
  изменения public domain); Liberation Sans — SIL Open Font License 1.1. Ставятся из
  `fonts-dejavu-core`/`fonts-liberation`, вкладываются в бандл; других шрифтов не
  добавлять без проверки лицензии/кириллицы.

### 18.8 Что не проверено (blocked)

- Сборка образа с Remotion/Chrome/fonts, `docker compose config/up` в Docker,
  работа Chromium в контейнере/non-root/sandbox, шаг `images` с проверкой при
  `--network none`, шаг `verify` с бандлом/Chrome/`test:render`, размер образа — не
  выполнялись (нет Docker/CI в среде DevOps). Подготовлены Dockerfile/Compose/CI-
  проверки; это не pass.
- Замер 30-с ролика (wall-time/peak RSS/CPU/размер образа, сравнение с ffmpeg),
  VPS 4 vCPU/8 GB, OOM/рестарты, `shm_size`, sandbox в production — не выполнялись
  (нет VPS/owner-данных). S35-19 blocked; числовых обещаний нет.
- Owner-данные 4 типов/медиа, реальные рендеры/приватный S3/demo — зона
  тестировщика/владельца; на 2026-12-18 не подтверждены.
- Юридический аудит лицензий Chromium/шрифтов/Remotion — не выполнялся; §18.7 —
  техническая фиксация, не юридическое заключение.

## 19. Sprint 4 (Day 34): роутинг моделей, кэш, лимиты и таймаут очереди

Источник: `learn/final-project/tz-day34.md` §2.8/§6, `scenarios-day34.md`
S34-06/S34-07/S34-12/S34-14/S34-16, `docs/architecture.md` §25. Миграция
`apps/api/drizzle/0014_ai_response_cache.sql` (таблица `ai_response_cache`,
аддитивно; применяется обычным `db:migrate` при деплое). Секретов в этом разделе
нет, значения `.env` не читались и не печатались.

### 19.1 Env на VPS (только имена; значения не печатать)

Новые/изменённые для Day 34 (полный список — `infra/.env.example`):

- маршрутизация моделей (один ключ `LLM_API_KEY`, один `LLM_BASE_URL`, провайдер
  `deepseek`; OpenRouter/дополнительные провайдеры не добавляются):
  `LLM_MODEL=<pro>` (в VPS env задать `deepseek-v4-pro` явно — дефолт кода
  остаётся историческим `deepseek-chat`), `LLM_CHEAP_MODEL=<flash>` (`deepseek-flash`;
  пусто — все вызовы идут на `LLM_MODEL`);
- цены фактической модели (USD за 1M токенов): `AI_INPUT_PRICE_PER_1M_USD`,
  `AI_OUTPUT_PRICE_PER_1M_USD` (основная), `AI_CHEAP_INPUT_PRICE_PER_1M_USD`,
  `AI_CHEAP_OUTPUT_PRICE_PER_1M_USD` (дешёвая; дефолт кода 0.15/0.60 = flash base).
  В VPS задать цену **окна замера**: base — pro 0.66/1.98, flash 0.15/0.60;
  peak — pro 1.32/3.96, flash 0.30/1.20 (peak 01:00–04:00 и 06:00–10:00 UTC пн–пт).
  Автоматического учёта peak/off-peak в коде нет; окно UTC и цена — в отчёте;
- кэш ответов LLM в PostgreSQL `ai_response_cache` (без Redis): `AI_CACHE_ENABLED`
  (`true`/`false`; дефолт — `true` вне fake, `false` при `LLM_PROVIDER=fake`),
  `AI_CACHE_TTL_SEC` (86400; `0` — без истечения), `AI_CACHE_MAX_ENTRIES` (10000;
  вытеснение старейших по `last_used_at`). Кэш не отдаётся через API/мониторинг;
  purge истёкших — в worker sweep (`WORKER_SWEEP_INTERVAL_MS`);
- лимит AI-запросов на пользователя: `RATE_LIMIT_AI_PER_MIN` (20; `0` — выключено;
  in-process, один процесс API — при нескольких инстансах не разделяется, Redis не
  вводится). Действует на `POST /v1/jobs`, `/v1/assistant/chat`,
  `/v1/style-profile/preview`, `/v1/knowledge/reindex`,
  `/v1/knowledge/documents/:id/reindex`, `jobs.revise`/`select-script`; 429
  `RATE_LIMITED` + `Retry-After` + `details{scope:"rate_limit", retry_after_sec,
  limit, window_sec}`; replay `Idempotency-Key` не расходует лимит и не отклоняется;
- семафор LLM-вызовов в API (assistant/style preview): `AI_CONCURRENCY` (2;
  диапазон 0–16; `0` — выключено; in-process; worker не ограничивает). Занят до
  дедлайна → `ASSISTANT_TIMEOUT`/`AI_TIMEOUT` с `details.reason="ai_queue_busy"`;
- таймаут ожидания job в очереди: `AI_QUEUE_WAIT_TIMEOUT_MS` (120000; `0` —
  выключено). `queued`-job дольше порога → `failed`, `error_code="AI_QUEUE_TIMEOUT"`,
  `error_details{stage, queue_wait_ms, timeout_ms}`, события `job.status_changed`,
  `job.failed`, `ai.queue_timeout`; терминальный (не переставляется в очередь);
  `awaiting_selection`/`awaiting_script` не затрагиваются;
- без изменения смысла: `AI_DAILY_BUDGET_USD`, `AI_JOB_BUDGET_USD`,
  `AI_MAX_ATTEMPTS`, `AI_RETRY_BASE_MS`, `AI_STAGE_TIMEOUT_MS`,
  `WORKER_CONCURRENCY`, `WORKER_*`, `ASSISTANT_*`, `STORYBOARD_*`.

Поведение сверх env: дневной бюджет проверяется **до создания job** в
`POST /v1/jobs` (и до каждого LLM-вызова, как прежде): 429 `BUDGET_EXCEEDED` с
`details{scope:"daily", resets_at (00:00 UTC ISO), retry_after_sec}` + `Retry-After`,
job/`job.created` не создаются. `RATE_LIMITED` и `BUDGET_EXCEEDED` различны; заголовок
`Retry-After` выставляется `AllExceptionsFilter` из `details.retry_after_sec` (429).

### 19.2 Выкатка Day 34

1. В VPS `.env`: задать `LLM_MODEL`, `LLM_CHEAP_MODEL` (при желании — пусто),
   цены pro/flash под окно замера, при необходимости `RATE_LIMIT_AI_PER_MIN`,
   `AI_CONCURRENCY`, `AI_QUEUE_WAIT_TIMEOUT_MS`, `AI_CACHE_*`. Значения не печатать.
2. Обычный deploy (`deploy-vps.sh` / CI): образы, `db:migrate` (применяет `0014`),
   рестарт API/worker. Миграция аддитивна; старые таблицы/данные не переписываются.
3. Проверка: `/health/ready` 200; контрольный job доходит до `awaiting_selection`;
   в `job_events` — `ai.response` с `payload.model` фактической модели (idea —
   `LLM_CHEAP_MODEL`, script/storyboard — `LLM_MODEL`), `jobs.model` —
   снимок основной модели (не переписывается); `/metrics` содержит
   `reels_ai_cache_requests_total`, `reels_ai_queue_timeouts_total`,
   `reels_rate_limit_rejected_total`, `reels_ai_semaphore_in_flight`,
   `reels_ai_requests_total{model="deepseek-v4-pro"|"deepseek-flash"}`.
4. Повторный идентичный job (та же тема/входы, новая `Idempotency-Key`) → в
   `job_events` `ai.cache.hit` (`cost_usd=0`, `payload.cached=true`, `cache_key`),
   `ai.response` нет; `jobs.cost_usd` не растёт.

### 19.3 Отключение модели (согласованное окно ~5–10 мин, обратимо)

Процедура — §6 ТЗ и сценарий S34-14. Безопасный обратимый способ: временно
изменить в VPS `.env` **несекретное** значение `LLM_BASE_URL` на заведомо
недоступный адрес (например, `http://127.0.0.1:9`), перезапустить API и worker.
`LLM_API_KEY` не печатать, не менять и не подменять на чужой.

1. До окна: `/health/ready` 200; контрольный job успешен; зафиксировать время UTC.
2. В окно: изменить `LLM_BASE_URL`, рестарт API/worker (по необходимости).
3. Наблюдать: job → `failed` `AI_PROVIDER_ERROR` (или `AI_TIMEOUT`), `trace_id`,
   `error_details{stage, attempt, provider, provider_code, provider_type,
   provider_status?, model}`; assistant → 502 `AI_PROVIDER_ERROR` с сообщением;
   `POST /v1/jobs` при живом бюджете/лимите создаёт job (202), который затем падает.
4. Вернуть `LLM_BASE_URL` в прежнее значение (diff не должен остаться), рестарт;
   `/health/ready` 200; контрольный job успешен; очереди пусты; бюджет не превышен.
5. Убедиться, что ключи/секреты не выведены в вывод инструментов и логи; окно,
   длительность, `trace_id` — в `day34-report.md`.

Альтернатива: временно перекрыть сетевой доступ API/worker к провайдеру (по
согласованию с владельцем); также обратимо и без печати ключей. Notification
observer/алерты S3 — не менять.

### 19.4 Нагрузочный прогон (S34-12, FR-D34-38)

Скрипт — `infra/scripts/day34-loadtest.mjs` (Node 20, без зависимостей).

```
BASE_URL=https://<домен> \
LOADTEST_USER_EMAIL=<seeded author> LOADTEST_USER_PASSWORD=<пароль> \
NJOBS=30 NCHAT=20 \
node infra/scripts/day34-loadtest.mjs
```

Скрипт печатает JSON-сводку: N, коды ответов (202/200/429 `RATE_LIMITED` |
`BUDGET_EXCEEDED`/5xx), latency p50/p95/max, `Retry-After`, финальные статусы job
(`awaiting_selection`/`failed`/…), `queue_wait_ms` p50/p95/max из событий. Токены,
пароли, тела ответов и промпты не печатаются; секреты только из env.
Варианты прогона по ТЗ §6: с `RATE_LIMIT_AI_PER_MIN=20` (фиксируем долю 429 —
ожидаемая часть) и с `RATE_LIMIT_AI_PER_MIN=0` или `>=N` (очередь, без отбраковки
лимитом). Нагрузка и окно — только по согласованию с владельцем; после прогона —
`/health/ready` 200 и нет «висящих» `queued`/`processing`. Результаты (N, окно
UTC, цены, пользователь, команда) — в `day34-report.md` (S34-11/S34-12).

### 19.5 Что не проверено (blocked)

- Нет production/VPS-прогона Day 34: реальный DeepSeek (`deepseek-v4-pro`/
  `deepseek-flash`), цены окна UTC, нагрузка N=20–50, отключение модели (S34-14),
  скриншоты `/metrics`/Grafana до/после — не выполнялись в этом заходе (нет
  согласованного окна/владельца). Локально/CI — fake: интеграционные тесты
  имитируют провайдера без сети.
- S34-03 (`ai.cache.hit` на production с реальной моделью) — не проверен; проверен
  в fake с `AI_CACHE_ENABLED=true` (S34-01/02, unit+integration).
- Кэш/лимит/семафор in-process не разделяются между несколькими инстансами API
  (один процесс API; Redis не вводится) — задокументировано как ограничение.
- Обновление `docs/architecture.md` §25 (код/контракт) — зона аналитика/разработчика;
  этот раздел фиксирует только инфраструктурную часть (env, деплой, процедура
  отключения, нагрузка).
