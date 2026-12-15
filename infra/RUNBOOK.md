# Runbook инфраструктуры Reels Factory — Sprint 1 (Day 31)

Дата: 2026-12-15. Обновлено: 2026-12-16 (APK fallback debug-signed release). Версия: 1.1.
Основа: `learn/final-project/tz.md` v1.2, `scenarios.md` v1.2,
`docs/architecture.md`, `learn/roles/devops.md`.
Документ относится к `infra/` и `.github/workflows/`. Код приложения, контракт и
документы (`apps/`, `packages/`, `docs/`, `learn/`) вне зоны DevOps.

Границы Sprint 1: `api`, `worker`, `postgres` (pgvector), `caddy`; web-статика в
образе Caddy на том же домене. Без Redis, MinIO/S3, RAG, tool calling, AI-помощника,
видеорендера, ревью, второго профиля. APK всегда собирается в CI как standalone
release; release-подпись — при наличии keystore, иначе подпись debug-keystore
(`debug-signed release`) с явной пометкой. Реальный деплой в этом заходе не
выполнялся: VPS, домена и SSH-доступа нет.

## 1. Состав инфраструктуры

| Сервис | Образ | Порты | Health | Примечание |
|---|---|---|---|---|
| `postgres` | `pgvector/pgvector:pg16` | не публикуется | `pg_isready` | volume `postgres_data`; init SQL создаёт расширение `vector` |
| `api` | `${API_IMAGE}:${IMAGE_TAG}` (образ из `infra/Dockerfile.api`) | 3000 только внутри сети | `GET /health/live` | non-root `node`; `/health/ready` проверяет деплой |
| `worker` | тот же образ, command `start:worker` | нет | heartbeat в `worker_heartbeats` | `WORKER_ID=reels-worker`; см. §14 |
| `caddy` | `${WEB_IMAGE}:${IMAGE_TAG}` (web-статика + Caddyfile) | 80→8080, 443→8443 TCP | admin endpoint Caddy | TLS, HSTS, `/api/*` → `api:3000`, SPA fallback; HTTP/3 отключён |

Публичные адреса: `https://<домен>/` — web; `https://<домен>/api` — API
(`/api/v1/...`, `/api/health/live`, `/api/health/ready`). Caddy снимает префикс `/api`.
API внутри контейнера слушает `/v1/...` и `/health/...`; `PORT=3000`.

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
- `infra/.env.example` — только имена переменных;
- `infra/scripts/` — bootstrap, deploy/rollback, backup, watchdog, smoke,
  worker-healthcheck, Android release-signing;
- `infra/systemd/` — unit и timers;
- `.github/workflows/ci-cd.yml`, `android-apk.yml`, `android-eas-fallback.yml`.

## 2. Что должно быть готово со стороны пользователя

Секреты передаются только через GitHub Environments/VPS env или защищённый канал.
Не присылать значения в чат и не класть в репозиторий.

| Что | Куда | Зачем |
|---|---|---|
| VPS x86_64, Ubuntu 22.04/24.04 или Debian 12, 2 vCPU / 4 GB / 80 GB для S1 (цель S2 — 4 vCPU / 8 GB); образы собираются под linux/amd64 | — | хост Docker Compose |
| Root SSH на время bootstrap + доступ к консоли провайдера | — | bootstrap и восстановление доступа |
| Домен и DNS A на публичный IPv4 VPS; входящие 80/443 открыты и у провайдера | DNS/провайдер | TLS и публичный вход; AAAA не добавлять, пока не настроен IPv6 в Docker |
| Отдельная пара SSH-ключей для deploy-пользователя | публичный ключ — в bootstrap; приватный — в GitHub `production` | SSH-деплой |
| `known_hosts` VPS (проверить fingerprint) | GitHub `production` | защита от MITM |
| GitHub-репозиторий с веткой `main`, Actions и GHCR | GitHub | CI/CD |
| GitHub Environments `production` и `android`; права на packages | GitHub | разделение deploy/SSH/keystore |
| GHCR read-токен (если пакеты приватные) или публичные пакеты | VPS, root-only | `docker pull` на VPS |
| DeepSeek API key | только `/opt/reels-factory/.env` на VPS | реальная AI-приёмка; в CI не нужен |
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
- `.env` и AI-ключ в CI не попадают. AI-ключ не нужен ни для verify, ни для images,
  ни для APK, ни для deploy.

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

   `LLM_PROVIDER=fake` в production запрещён: API/worker считают конфигурацию
   некорректной, readiness возвращает 503. Fake-режимы — только для тестов/локального
   стенда (S1-06, S1-11).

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
- UFW: только SSH-порт, 80/tcp, 443/tcp; Postgres/API/worker не публикуются;
- каталог `/opt/reels-factory` (compose, env example, init SQL, runbook),
  helper-скрипты в `/usr/local/sbin`, sudoers только на `reels-deploy deploy/rollback/current`;
- при наличии `.env`: `docker login ghcr.io` (если передан токен), pull, миграции,
  идемпотентный seed, запуск, ожидание health, включение systemd unit и timers.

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

Сервис поднимается с нуля обёрткой bootstrap. Базовый путь для проверки:
`docker compose pull` + миграции/seed + `docker compose up -d --wait`; всё это
выполняет `reels-deploy deploy <sha>`. Приложение и образы должны существовать:
если образы `-api` или `-web` не собраны (или не прошли CI), bootstrap не сможет
подтянуть нужный тег.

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
нужно восстановление БД из проверенного бэкапа (см. §8). Перед рискованными
миграциями в S1 нет автоматического pre-deploy backup: сделать
`sudo /usr/local/sbin/reels-backup` вручную и проверить архив.

Обычный цикл: push/merge в `main` → verify (typecheck/lint/test/build, миграции и seed
на чистой БД, обязательный `test:worker-redelivery`, contract drift) → images →
deploy (SSH deploy-пользователем) → migrations + seed → `compose up -d --wait` →
локальная проверка `/health/ready` → внешний smoke и проверка `commit`. Ручные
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

Compose можно собрать из исходников (нужны `apps/web` и все пакеты):

```bash
cp infra/.env.example infra/.env   # заполнить значения; не коммитить
cd infra
# для local override в .env можно указать:
#   API_IMAGE=reels-factory-api, WEB_IMAGE=reels-factory-web, IMAGE_TAG=local
IMAGE_TAG=local docker compose -f docker-compose.yml -f docker-compose.local.yml \
  --env-file .env up -d --build
```

Локальный TLS Caddy требует домен, указывающий на хост, и открытые 80/443; для
localhost используется внутренний CA Caddy. Production-деплой этот файл не
использует: VPS тянет неизменяемые GHCR-образы. Локальный Caddy с `DOMAIN=localhost`
и самоподписанным сертификатом — только для разработки; для проверки TLS нужен
реальный домен. Override переводит API/worker в `NODE_ENV=development`, поэтому для
локального тестового стенда можно задать `LLM_PROVIDER=fake` и `FAKE_LLM_*`; в
production это запрещено. Сборка использует BuildKit (`docker/build-push-action` и
Docker Compose v2 по умолчанию): только BuildKit применяет Dockerfile-specific
`infra/Dockerfile.*.dockerignore`; без него контекст будет больше, но локальные
`.env` всё равно удаляются из образа в `Dockerfile`.

## 13. Проверено / не проверено

Проверено локально (без Docker/VPS):

- YAML workflow-файлов разбирается парсером; имена job/шагов согласованы с контрактом
  скриптов приложения (`build`, `start`, `start:worker`, `db:migrate`, `db:seed`,
  `test:worker-redelivery`, `contract:check`);
- Node-скрипты `android-release-signing.mjs` и `worker-healthcheck.mjs` проходят
  `node --check`;
- сверены реальные `apps/api` package scripts/env schema и root scripts; CI ставит
  build до запуска compiled `db:migrate`.

Не проверено в этом заходе (нужны VPS/домен/GitHub/устройство или Docker):

- реальный `docker compose build/up`, TLS/ACME, сеть Caddy→API, healthchecks;
- `bootstrap-vps.sh` на чистом Ubuntu/Debian; UFW/SSH/fail2ban;
- GitHub Actions: verify, GHCR push/pull, SSH deploy, smoke, откат, APK release /
  debug-signed release, debug как дополнительный артефакт, EAS fallback;
- release-подпись Expo/Gradle (обычная release и fallback debug-signed release) на
  реальном Android-проекте и установка APK;
- `worker-healthcheck` с реальным worker (таблица/частота heartbeat) — см. риск;
- shell-синтаксис скриптов через shellcheck/bash -n в этом окружении не запускался
  (нет Linux/Docker; MSYS bash в песочнице недоступен). Скрипты написаны под bash 5
  и требуют `flock`, Docker Compose v2.17+ (`--wait`) и coreutils.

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
