# DevOps — итоги Sprint 1 (Day 31) и Sprint 2 (Day 32)

## Sprint 2 (Day 32) — отчёт (повторный запуск, 2026-12-17)

Повторный запуск после падения первого DevOps-субагента: частичные изменения
`infra/`, `.github/workflows/`, env-примеров и runbook проверены и завершены, не
откатывались. Код приложения, контракты и тесты не менялись; `.env` не читался;
Redis не включался; commit/push и production-деплой не выполнялись.

```
ИТОГ: S2-инфраструктура подготовлена статически: приватный MinIO и minio-init в
      Compose, S2 env-примеры, тестовый MinIO/fake-режимы и secret-scan в CI,
      secret-scan APK, bootstrap/deploy/reboot/watchdog под MinIO, runbook и
      разбор backlog Day 31. Реальный деплой, CI и APK не запускались.
СТАТУС: devops
ФАЙЛЫ: infra/docker-compose.yml, infra/Caddyfile, infra/.env.example,
       infra/scripts/bootstrap-vps.sh, infra/scripts/deploy-vps.sh,
       infra/scripts/watchdog.sh, infra/gitleaks.toml,
       infra/scripts/install-gitleaks.sh, infra/systemd/reels-factory.service,
       .github/workflows/ci-cd.yml, .github/workflows/android-apk.yml,
       .env.example, docs/runbook.md, infra/RUNBOOK.md,
       learn/final-project/devops.md
ВОПРОС: для S2-деплоя нужны OPENAI_API_KEY и S3-креды только в VPS .env (не в
       GitHub/CI/APK), подтверждение 152-ФЗ/трансграничной передачи и прямая
       команда на push/деплой после тестировщика.
БЛОК: production-деплой, CI, APK и live-проверки MinIO/OpenAI не выполнялись;
       deploy отложен до тестировщика и прямой команды пользователя.
```

### Что подготовлено

- Compose: добавлен `minio` — только внутренняя сеть `backend`, без `ports`,
  `expose: 9000` (наружу не публикуется), named volume `minio_data`,
  healthcheck `/minio/health/live`, `restart: unless-stopped`; Caddy к MinIO не
  проксирует. `minio-init` — one-shot под profile `init`: создаёт bucket, если его
  нет, и отклоняет публичную политику (`"Principal":"*"` и варианты
  `{"AWS":"*"}`/`{"AWS":["*"]}`); креды только из env. API/worker ждут `minio`
  healthy. S1-сервисы `api/worker/postgres/caddy`, их порты и TLS-контур сохранены;
  Redis и лишних наружных портов нет.
- Env: `infra/.env.example` и `.env.example` — только имена/пустые значения/
  комментарии; S1-переменные сохранены, S2-имена добавлены. `OPENAI_API_KEY` и
  production S3-креды не попадают в GitHub/CI/APK/web; fake-режимы только
  тесты/локально.
- CI (`ci-cd.yml`): verify поднимает одноразовый MinIO с эфемерными тестовыми
  кредами, задаёт `EMBEDDING_PROVIDER=fake`, fake tools/RAG и проверяет отсутствие
  `OPENAI_API_KEY`/`LLM_API_KEY`; secret-scan gitleaks v8.30.1 (checksum) по
  tracked-дереву и `apps/web/dist`, отчёт-артефакт. Существующие jobs
  verify/images/deploy не перестроены.
- APK (`android-apk.yml`): secret-scan `assets`/`res` primary и debug APK,
  `SECRET_SCAN.txt` в primary-артефакте; публикация APK только при успешном скане.
  S1-логика release/debug APK сохранена.
- Скрипты: bootstrap проверяет S2 env без вывода значений (провайдеры, внутренний
  `S3_ENDPOINT`, длины S3-креда, bucket) и ставит `gitleaks.toml`/installer;
  deploy поднимает postgres+minio и создаёт bucket до миграций/API; start после
  reboot делает то же; watchdog включает `reels-minio`.
- Runbook: S2 env/VPS, приватный MinIO/bucket, 152-ФЗ (ПД не загружать; фрагменты
  и запросы идут в OpenAI/DeepSeek), secret-scan repo/web/APK и ручной скан
  CI-логов/VPS-журналов (§15 infra/RUNBOOK), процедуры B31-4/5/6/7.

### Что проверено статически

- YAML workflows/Compose разбирается парсером; `infra/gitleaks.toml` — TOML;
  gitleaks v8.30.1 и checksum сверены с release; теги образов MinIO/AWS CLI
  существуют в Docker Hub (метаданные; образы не запускались).
- Имена S2 env сверены с `apps/api/src/config.ts`; S1-переменные в примерах
  сохранены; в примерах нет значений; Redis в Compose нет.
- `node --check` для `android-release-signing.mjs`/`worker-healthcheck.mjs`;
  Compose/скрипты проверены чтением и разбором (без Docker/bash).
- `.env` не открывался; секреты в отчёт не выводились.

### Что не проверено

- `docker compose config/up`, MinIO/bucket init, readiness S3/embedding, pull
  образов — нет Docker в окружении.
- GitHub Actions с тестовым MinIO, fake S2-тестами, gitleaks, сборкой/сканом APK —
  не запускались; реальный gitleaks-скан не выполнялся.
- VPS bootstrap/deploy/reboot, TLS, watchdog, MinIO live — не выполнялись;
  production-деплой и push не делались.
- Ручной скан CI-логов/VPS-журналов не выполнялся; автоматического скана логов нет.
- Shell-синтаксис (`bash -n`/shellcheck) не проверен: в окружении нет Linux/Docker,
  MSYS bash падает с Win32 error 5.

## Sprint 1 (Day 31) — отчёт (история)

Дата: 2026-12-15. Обновлено: 2026-12-16 (APK fallback debug-signed release).
Основа: `learn/final-project/tz.md` v1.2, `scenarios.md` v1.2,
`sprint-01-day31.md`, `docs/architecture.md`, `learn/roles/devops.md`.

```
ИТОГ: инфраструктура VPS, Docker Compose, CI/CD, GHCR, SSH-деплой, smoke,
      автоматический откат образов и APK-сборка подготовлены в infra/ и
      .github/workflows/; runbook — docs/runbook.md (полная версия —
      infra/RUNBOOK.md). Реальный деплой не выполнялся.
СТАТУС: await_user
ФАЙЛЫ: infra/*, .github/workflows/ci-cd.yml, android-apk.yml,
       android-eas-fallback.yml, docs/runbook.md, learn/final-project/devops.md
ВОПРОС: нужны VPS/SSH/домен/AI-ключ/GitHub Environments; keystore — для обычной
       release-подписи APK (без него собирается debug-signed release).
БЛОК: —
```

## Что сделано

- Compose: `api`, `worker`, `postgres` (pgvector/pg16), `caddy`. Web-статика
  собирается в образ Caddy. Redis, MinIO/S3, RAG, tools, видео и второй профиль
  отсутствуют. Наружу — только 80/443 TCP; PostgreSQL/API/worker не публикуются.
  Сети edge/backend разделены, healthchecks у всех сервисов, named volumes,
  restart policy, non-root/cap_drop, лимиты памяти, ротация логов.
- Образы: Node 20, multi-stage, pnpm 9.15.0; API и worker — один образ с разными
  entrypoint; `Dockerfile.web` — Vite build + Caddy. `.env` не попадает в образы.
- CI/CD: PR verify — миграции и seed дважды на чистой БД, typecheck, lint, test,
  обязательный `test:worker-redelivery`, build, contract drift. Образы → GHCR с
  SHA-тегом. Deploy только из main после verify/images, SSH под deploy-пользователем,
  миграции/seed образом новой версии, health/readiness, внешний smoke. Ручной
  `workflow_dispatch` с `deploy_sha`. Автоматический откат образа при провале
  локального health или внешнего smoke.
- VPS bootstrap: Docker Engine/Compose, deploy-пользователь (не в docker-группе;
  sudo только на `reels-deploy deploy/rollback/current`), UFW/fail2ban, SSH
  hardening, каталоги `/opt/reels-factory`, systemd unit/timers, миграции, seed,
  health. Root SSH при установленном deploy-ключе по умолчанию выключается.
- Backup: ежедневный `pg_dump -Fc`, проверка архива, SHA-256, 14 дней локально.
  Restore и ручной откат описаны в runbook. Watchdog перезапускает unhealthy
  контейнеры и проверяет readiness.
- APK: Expo prebuild + Gradle; всегда собирается standalone release (`assembleRelease`)
  без зависимости от Metro. CI проверяет `apps/mobile/metro.config.js` и наличие
  `assets/index.android.bundle` в release APK. При четырёх Android-секретах — обычная release-подпись
  (`reels-release-<sha12>.apk`, `signing=release`); без секретов — release-сборка с
  подписью debug-keystore, маркированная `debug-signed release`
  (`reels-debug-signed-release-<sha12>.apk`, keystore генерируется prebuild/CI и не
  коммитится). Primary-артефакт `android-apk-<full-sha>` содержит primary APK,
  `SHA256SUMS.txt`, `BUILD_INFO.txt` с `primary_apk`/`primary_sha256`/`signing`/
  `keystore_source`. Debug-вариант — отдельный дополнительный артефакт
  `android-debug-apk-<full-sha>`, требует Metro и не является основным. EAS — ручной
  запасной workflow.
- Секреты: AI-ключ только в VPS `.env`, не в CI/образах/web/APK. SSH/keystore — в
  GitHub Environments; GHCR read-токен — root-only на VPS или публичные пакеты.
- Согласованный с разработчиком контракт: scripts `build`, `start`,
  `start:worker`, `db:migrate`, `db:seed`; root `typecheck`, `lint`, `test`,
  `build`, `contract:check`; health commit = `APP_COMMIT_SHA`; web base `/api`
  (`VITE_API_BASE_URL`); APK `EXPO_PUBLIC_API_BASE_URL`; worker heartbeat
  `worker_heartbeats` с `WORKER_ID=reels-worker`.

## Файлы

- Compose/образы: `infra/docker-compose.yml`, `infra/docker-compose.local.yml`,
  `infra/Dockerfile.api`, `infra/Dockerfile.web`,
  `infra/Dockerfile.api.dockerignore`, `infra/Dockerfile.web.dockerignore`,
  `infra/Caddyfile`, `infra/postgres/init/00-extensions.sql`,
  `infra/.env.example`, `infra/.gitignore`.
- Эксплуатация: `infra/scripts/bootstrap-vps.sh`, `deploy-vps.sh`,
  `backup-db.sh`, `watchdog.sh`, `smoke.sh`, `worker-healthcheck.mjs`,
  `android-release-signing.mjs`; systemd units/timers в `infra/systemd/`.
- CI/CD: `.github/workflows/ci-cd.yml`, `android-apk.yml`,
  `android-eas-fallback.yml`.
- Документы: `docs/runbook.md`, `infra/RUNBOOK.md`, этот файл.

## Что нужно от пользователя

- VPS x86_64 (Ubuntu 22.04/24.04 или Debian 12; S1 — 2 vCPU / 4 GB / 80 GB;
  S2 — 4 vCPU / 8 GB), root SSH для bootstrap и консоль провайдера; открытые
  SSH/80/443 у провайдера.
- Домен и DNS A на IPv4 VPS; AAAA не добавлять без IPv6 в Docker.
- Deploy SSH-ключ и `known_hosts` с проверенным fingerprint.
- GitHub: ветка `main`, Actions/GHCR, environments `production` и `android`,
  variables `API_BASE_URL=https://<домен>/api` и
  `PRODUCTION_BASE_URL=https://<домен>`.
- `production` secrets: `VPS_HOST`, `VPS_PORT`, `VPS_DEPLOY_USER`,
  `VPS_SSH_PRIVATE_KEY`, `VPS_SSH_KNOWN_HOSTS`; опционально
  `SMOKE_USER_EMAIL`/`SMOKE_USER_PASSWORD`.
- GHCR read-токен на VPS, если пакеты приватные.
- AI-ключ, `LLM_PROVIDER=deepseek`, `LLM_API_KEY` — только в VPS `.env`.
- VPS `.env`: `DOMAIN`, `API_IMAGE`, `WEB_IMAGE`, `POSTGRES_*`, `DATABASE_URL`,
  `JWT_SECRET` (≥32), seed email/пароли owner и author.
- `android` secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` (все четыре или ни одного);
  `EXPO_TOKEN` и `apps/mobile/eas.json` — только для EAS.
- Android-устройство/эмулятор; release-keystore — для обычной release-подписи (без
  него доступен fallback `debug-signed release`).

## Что не проверено

- Реальный VPS, `docker compose build/up`, Caddy TLS/ACME, bootstrap на чистом
  Ubuntu/Debian, UFW/sshd, GHCR push/pull, SSH-деплой, smoke и откат — не
  запускались: нет VPS/домена/Docker и доступов.
- GitHub Actions, APK release (release-signed и debug-signed release), debug-артефакт
  и EAS не запускались. Подпись проверена только на образце сгенерированного
  `build.gradle`; Gradle/APK реально не собирался.
- `bash -n`/shellcheck скриптов не запускались (в окружении нет Linux/Docker).
  YAML пяти файлов разбирается, оба `.mjs` проходят `node --check`.
- Caddyfile не проверялся live-валидатором.
- Web/mobile готовы фронтендом, но CI image job (web) и APK job ещё не выполнялись;
  live-проверка приложения на API не проводилась.
- Live-приёмка AC-S1-11…14 и реальная AI-часть заблокированы отсутствием доступов.

## Риски

- Откат образов не откатывает БД; миграции только вперёд. Pre-deploy и
  offsite-бэкапы в S1 не автоматизированы.
- Первый push до bootstrap не задеплоится; нужен bootstrap и ручной `deploy_sha`,
  затем push в main деплоит автоматически.
- Изменения compose/systemd/helper-скриптов требуют повторного root bootstrap;
  push обновляет только образы (Caddyfile — в web-образе).
- Root SSH по умолчанию выключается при наличии deploy-ключа; восстановление
  только через консоль. Deploy-пользователь секретов не читает.
- Worker healthcheck связан с `worker_heartbeats` и `WORKER_ID=reels-worker`; при
  изменении контракта healthcheck/деплой упадут.
- GHCR-токен нужно ротировать; политики очистки образов нет. HTTP/3 отключён
  из-за внутреннего порта 8443.
- Нет HA/zero-downtime; один VPS. Лимиты памяти около 2,8 GB; для S2 (RAG,
  embeddings) нужен замер и, вероятно, 4 vCPU / 8 GB.
- Primary APK всегда standalone release; без release-keystore он подписан debug-ключом
  (`debug-signed release`) и не является production signing identity. Debug-keystore
  не коммитится, генерируется prebuild/CI; его стабильность между запусками не
  гарантируется при смене prebuild-шаблона. CI патчит сгенерированный Expo Gradle;
  debug-сборка дополнительна и требует Metro. EAS не наследует env runner, API URL
  должен быть в EAS profile env.
- APK workflow не ждёт verify; порядок одновременных деплоев не гарантирован,
  ручной `deploy_sha` приводит стенд к нужному тегу.
- Caddy TLS/ACME требует корректного DNS и 80/443 TCP; без ACME e-mail уведомления
  об истечении не настроены.

## Ссылки

- `docs/runbook.md` — краткий runbook эксплуатации.
- `infra/RUNBOOK.md` — полные команды, env, bootstrap, backup/restore, риски.
- `docs/architecture.md` — архитектура и границы.
