# Runbook инфраструктуры Reels Factory — Sprint 1 (Day 31) и Sprint 2 (Day 32)

Дата: 2026-12-15. Обновлено: 2026-12-17 (Sprint 2: MinIO/S3, RAG env, fake-режимы
CI, секрет-скан, backlog Day 31). Версия: 1.2.
Основа: `learn/final-project/tz.md` v1.2, `scenarios.md` v1.2,
`learn/final-project/tz-sprint-02.md` v1.0, `scenarios-sprint-02.md` v1.0,
`docs/architecture.md`, `learn/roles/devops.md`.
Документ относится к `infra/` и `.github/workflows/`. Код приложения, контракт и
документы (`apps/`, `packages/`, `docs/`, `learn/`) вне зоны DevOps; S2-инфраструктура
не меняет S1-API/контракт и не содержит Redis.

Границы: `api`, `worker`, `postgres` (pgvector), `caddy`, `minio` (S2); web-статика
в образе Caddy на том же домене. MinIO/S3 хранит только RAG-документы, приватный
bucket, внутренняя сеть. S1-контур сохранён; Redis, видео/ffmpeg, ревью, второй
профиль, автопубликация не добавляются. APK всегда собирается в CI как standalone
release; release-подпись — при наличии keystore, иначе подпись debug-keystore
(`debug-signed release`) с явной пометкой. Реальный деплой, MinIO, bucket init,
CI и секрет-сканы в этом заходе не выполнялись: deploy отложен до тестировщика и
прямой команды пользователя. VPS/домен/GitHub-доступы получены в S1; S2-значения
(OpenAI/S3) в VPS `.env` в этом заходе не проверялись.

## 1. Состав инфраструктуры

| Сервис | Образ | Порты | Health | Примечание |
|---|---|---|---|---|
| `postgres` | `pgvector/pgvector:pg16` | не публикуется | `pg_isready` | volume `postgres_data`; init SQL создаёт расширение `vector` |
| `minio` | `${MINIO_IMAGE:-bitnamilegacy/minio:2025.7.23-debian-12-r5}` | не публикуется (только `backend`, port 9000) | `/minio/health/live` | S2: volume `minio_data` в `/bitnami/minio/data`; root-креды из `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY`; console выключен; Caddy не проксирует |
| `api` | `${API_IMAGE}:${IMAGE_TAG}` (образ из `infra/Dockerfile.api`) | 3000 только внутри сети | `GET /health/live` | non-root `node`; `/health/ready` проверяет деплой и S2-конфигурацию S3/embedding |
| `worker` | тот же образ, command `start:worker` | нет | heartbeat в `worker_heartbeats` | `WORKER_ID=reels-worker`; см. §14; S2 RAG-индексация |
| `caddy` | `${WEB_IMAGE}:${IMAGE_TAG}` (web-статика + Caddyfile) | 80→8080, 443→8443 TCP | admin endpoint Caddy | TLS, HSTS, `/api/*` → `api:3000`, SPA fallback; HTTP/3 отключён; `request_body` 25MB для RAG-загрузок |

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
- `infra/.env.example` — только имена переменных (S1 + S2);
- `infra/scripts/` — bootstrap, deploy/rollback, backup, watchdog, smoke,
  worker-healthcheck, Android release-signing, `install-gitleaks.sh`;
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
| `OPENAI_API_KEY` (S2 embeddings) | только `/opt/reels-factory/.env` на VPS | реальная RAG-индексация/поиск; в CI/APK/GitHub не нужен и запрещён |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (S2) | только `/opt/reels-factory/.env` на VPS | MinIO root и доступ API/worker; production-креды не в CI/APK |
| 2–3 RAG-документа PDF/DOCX/TXT с правами и без ПД; загрузка owner | данные пользователя | приёмка S2-09/S2-10; не seed |
| Подтверждение 152-ФЗ/трансграничной передачи фрагментов в OpenAI (эмбеддинги) и DeepSeek (ответ) | решение пользователя | до прод-эксплуатации; при запрете — смена провайдера/модели только решением |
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
- `.env` и AI-ключи в CI не попадают. Ни `OPENAI_API_KEY`, ни `LLM_API_KEY`, ни
  production S3-креды не нужны ни для verify, ни для images, ни для APK, ни для deploy.
- S2 CI: verify поднимает одноразовый MinIO (`bitnamilegacy/minio`), использует
  `LLM_PROVIDER=fake`, `EMBEDDING_PROVIDER=fake`, fake tools/RAG и эфемерные MinIO-
  креды, производные от `github.run_id`/`run_attempt` (не production). Bucket
  создаётся шагом CI. Шаг проверяет, что `OPENAI_API_KEY`/`LLM_API_KEY` отсутствуют
  в job-окружении.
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

   S2 добавляет обязательные значения: `EMBEDDING_PROVIDER=openai`,
   `OPENAI_API_KEY`, `S3_ENDPOINT=http://minio:9000`, `S3_ACCESS_KEY_ID`,
   `S3_SECRET_ACCESS_KEY`. Удобные значения по умолчанию (можно не задавать, но
   если заданы — должны быть валидны): `S3_REGION=us-east-1`,
   `S3_BUCKET=reels-rag`, `S3_FORCE_PATH_STYLE=true`, `S3_PREFIX=rag/`.
   `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` — это одновременно MinIO root-креды и
   креды API/worker; использовать отдельные от seed/AI-ключей URL/hex-безопасные
   значения. `OPENAI_API_KEY` и production S3-ключи в `.env` не выводятся в логи,
   не передаются в CI/APK/web. Bootstrap проверяет наличие/формат S2-переменных без
   печати значений; `S3_ENDPOINT` обязан быть внутренним адресом Compose.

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
- проверяет S1 и S2 env (наличие, внутренний `S3_ENDPOINT`, `EMBEDDING_PROVIDER=openai`,
  минимальную длину S3-креда) без вывода значений;
- каталог `/opt/reels-factory` (compose, env example, init SQL, runbook, `gitleaks.toml`),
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
на чистой БД, обязательный `test:worker-redelivery`, contract drift) → images →
deploy (SSH deploy-пользователем) → `compose up --wait postgres minio` + bucket
init → migrations + seed → `compose up -d --wait` → локальная проверка
`/health/ready` → внешний smoke и проверка `commit`. S2 verify дополнительно
поднимает одноразовый MinIO, использует `EMBEDDING_PROVIDER=fake`/fake tools и
выполняет secret-scan repo/web; реальный `OPENAI_API_KEY` в CI отсутствует. Ручные
команды на VPS для обычного деплоя не нужны. Деплой сериализуется с помощью
`concurrency: deploy-production` и `flock` в `reels-deploy`.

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
  перезапускает unhealthy/missing контейнеры; API readiness проверяется с
  порогом двух последовательных ошибок. Watchdog и deploy используют один lock.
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
  не в GitHub/CI/образах/web/APK. Compose передаёт `.env` только api и worker;
  postgres получает только `POSTGRES_*`, Caddy — только `DOMAIN`.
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
#   LLM_PROVIDER=fake, EMBEDDING_PROVIDER=fake (только локально/тесты)
#   S3_ENDPOINT=http://minio:9000, S3_BUCKET=reels-rag-local,
#   S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY — отдельные локальные тестовые значения
IMAGE_TAG=local docker compose -f docker-compose.yml -f docker-compose.local.yml \
  --env-file .env up -d --build
# дождаться healthy MinIO и создать/проверить приватный bucket:
IMAGE_TAG=local docker compose -f docker-compose.yml -f docker-compose.local.yml \
  --env-file .env --profile init run --rm --no-deps -T minio-init
```

Локальный TLS Caddy требует домен, указывающий на хост, и открытые 80/443; для
localhost используется внутренний CA Caddy. Production-деплой этот файл не
использует: VPS тянет неизменяемые GHCR-образы. Локальный Caddy с `DOMAIN=localhost`
и самоподписанным сертификатом — только для разработки; для проверки TLS нужен
реальный домен. Override переводит API/worker в `NODE_ENV=development`, поэтому для
локального тестового стенда можно задать `LLM_PROVIDER=fake`, `EMBEDDING_PROVIDER=fake`,
`FAKE_LLM_*`, `FAKE_EMBEDDING_*`, `FAKE_TOOL_*`, `FAKE_ASSISTANT_MODE`; в production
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
- имена S2 env сверены с `apps/api/src/config.ts`; оба env-примера содержат только
  имена/пустые значения; S1-переменные сохранены; Redis в Compose/образах нет;
- Node-скрипты `android-release-signing.mjs` и `worker-healthcheck.mjs` проходят
  `node --check`;
- сверены реальные `apps/api` package scripts/env schema и root scripts; CI ставит
  build до запуска compiled `db:migrate`.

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
- **Ограничения ресурсов.** mem_limit: postgres 1g, api/worker по 768m, caddy 256m
  (около 2.8 GB); для S1 2 vCPU/4 GB достаточно с оговорками, S2 (RAG/embedding)
  требует 4 vCPU/8 GB и замера. Watchdog/healthcheck создают фоновую нагрузку.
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
