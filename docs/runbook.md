# Runbook эксплуатации — Sprint 1 (Day 31)

Дата: 2026-12-15. Обновлено: 2026-12-16 (APK fallback debug-signed release). Статус:
инфраструктура подготовлена, **реальный деплой не выполнялся** (нет VPS/домена/SSH/
AI-ключа/GitHub/keystore).

Полная версия с точными командами и разбором рисков:
[infra/RUNBOOK.md](../infra/RUNBOOK.md). Документ ниже — краткий рабочий контур.

Основа: `learn/final-project/tz.md` v1.2, `scenarios.md` v1.2,
`docs/architecture.md`, `learn/roles/devops.md`.

## 1. Контур

| Компонент | Назначение | Публичный доступ |
|---|---|---|
| `api` | NestJS/Fastify API и `/health/*` | только через Caddy по `/api/*` |
| `worker` | pg-boss, AI-стадии, heartbeat | нет |
| `postgres` | PostgreSQL 16 + pgvector, очередь, события | нет |
| `caddy` | TLS, web-статика, `/api/*` → `api:3000` | 80/443 TCP |

- Redis, MinIO/S3, RAG, tools, AI-помощник, видео, второй профиль в Sprint 1 не
  разворачиваются.
- Web использует same-origin base `/api`; для сборки `Dockerfile.web` принимает
  `VITE_API_BASE_URL` (по умолчанию `/api`).
- Образы GHCR: `ghcr.io/<owner>/<repo>-api` и `-web`, теги `<full-sha>` и `main`;
  деплой — только по `<full-sha>`.
- Compose, Dockerfile, Caddyfile, bootstrap/deploy/backup/watchdog, systemd и
  workflows лежат в `infra/` и `.github/workflows/`.

## 2. Что нужно до деплоя

| Что | Куда |
|---|---|
| VPS x86_64 (Ubuntu 22.04/24.04 или Debian 12), root SSH на время bootstrap + консоль провайдера | — |
| Домен, DNS A на IPv4 VPS, открытые у провайдера SSH/80/443 | DNS/провайдер |
| Deploy SSH-ключ: публичный — в bootstrap, приватный — в GitHub | GitHub `production` |
| `known_hosts` с проверенным fingerprint | GitHub `production` |
| GHCR read-токен (если пакеты приватные) | VPS, root-only |
| AI-ключ DeepSeek | только VPS `/opt/reels-factory/.env` |
| Пароли seed owner/author, JWT_SECRET (≥32 символов), пароль PostgreSQL | только VPS `.env` |
| Release keystore + пароли (для обычной release-подписи; без них — `debug-signed release`) | GitHub `android` |
| Android-устройство для установки APK | — |

GitHub environments: `production` (SSH/deploy) и `android` (keystore/EAS).

Repository variables: `PRODUCTION_BASE_URL=https://<домен>` и
`API_BASE_URL=https://<домен>/api`.

Environment `production` secrets: `VPS_HOST`, `VPS_PORT` (опционально),
`VPS_DEPLOY_USER` (опционально), `VPS_SSH_PRIVATE_KEY`,
`VPS_SSH_KNOWN_HOSTS`; опционально `SMOKE_USER_EMAIL`/`SMOKE_USER_PASSWORD` для
авторизованного smoke. AI-ключ в CI не хранится.

Environment `android` secrets: `ANDROID_KEYSTORE_BASE64`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` — все
четыре или ни одного; для EAS-фолбэка дополнительно `EXPO_TOKEN`.

## 3. Первый запуск

1. Push/merge в `main` (по команде пользователя) собирает образы в GHCR. До
   bootstrap VPS deploy job не сможет пройти — это ожидаемо; verify/images должны
   быть зелёными.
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
UFW/fail2ban/SSH, каталоги, unit/timers, миграции, seed, health. Root SSH при
установленном deploy-ключе по умолчанию выключается; root-команды далее — через
консоль провайдера или с явным `--ssh-root-login prohibit-password`.

4. Если первый deploy job не прошёл, выполнить `Actions → ci-cd → Run workflow`
   (ветка `main`), `deploy_sha` = SHA успешного images job.

## 4. Обычный деплой и откат

Push в `main` → verify (migrations/seed на чистой БД, typecheck, lint, test,
`test:worker-redelivery`, build, contract drift) → images → deploy:

- SSH под deploy-пользователем через `sudo -n /usr/local/sbin/reels-deploy`;
- pull точного SHA, миграции и идемпотентный seed образом новой версии;
- `docker compose up -d --wait`, локальная проверка `/health/ready`;
- внешний smoke: TLS, `/api/health/live`, `/api/health/ready`,
  `commit == SHA`, web 200, 401 без токена; при заданных smoke-секретах —
  login, `/api/v1/me`, `/api/v1/templates`.

Автоматический откат:

- `reels-deploy` возвращает предыдущий тег, если новая версия не прошла локальный
  health;
- workflow вызывает `reels-deploy rollback <previous-sha>`, если не прошёл внешний
  smoke.

Откат возвращает только образы. Миграции только вперёд; несовместимая миграция
требует ручного восстановления БД. Перед рискованной миграцией в S1 сделать
`sudo /usr/local/sbin/reels-backup` вручную.

Ручные операции: `Actions → ci-cd → Run workflow` с `deploy_sha` (redeploy
существующего тега) или на VPS `sudo /usr/local/sbin/reels-deploy rollback <sha>`.

## 5. Health, smoke, логи

```bash
curl -fsS https://<домен>/api/health/live
curl -fsS https://<домен>/api/health/ready
sudo /usr/local/sbin/reels-deploy current
systemctl status reels-factory.service
journalctl -u reels-factory.service -u reels-watchdog.service -u reels-backup.service -n 200 --no-pager
```

Проверка `worker` — Docker healthcheck по `worker_heartbeats` с
`WORKER_ID=reels-worker`; API readiness по ТЗ проверяет БД/очередь/миграции.
`reels-watchdog.timer` перезапускает unhealthy-контейнеры.

Compose-команды на VPS выполнять только от root и с актуальным тегом:

```bash
cd /opt/reels-factory
export IMAGE_TAG="$(cat state/current)"
docker compose --env-file .env -f docker-compose.yml ps
```

`.env` не читать и не печатать; deploy-пользователь доступа к docker/systemd и
секретам не имеет.

## 6. Бэкап и восстановление

`reels-backup.timer` ежедневно в 03:15 UTC запускает
`/usr/local/sbin/reels-backup`: `pg_dump -Fc`, проверка `pg_restore --list`,
SHA-256, хранение 14 дней в `/opt/reels-factory/backups`. Файлов/S3 в S1 нет.

Ручной запуск: `sudo /usr/local/sbin/reels-backup`.

Восстановление (деструктивно, от root): остановить timers и
`reels-factory.service`, поднять только postgres, пересоздать БД и выполнить
`pg_restore`, затем запустить unit и timers, проверить `/health/ready`. Точные
команды — в `infra/RUNBOOK.md` §8. Внешняя копия бэкапа в S1 не автоматизирована.

## 7. Перезагрузка VPS

- Docker включён в автозапуск; контейнеры с `restart: unless-stopped`.
- `reels-factory.service` при старте выполняет `compose up` с текущим тегом и
  проверяет readiness.
- `reels-watchdog.timer` и `reels-backup.timer` включаются bootstrap-ом.
- После reboot: проверить health, вход, существующие jobs и обработку нового job;
  job в `processing` восстанавливается логикой worker (lease/timeout).

## 8. APK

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
- Primary-артефакт `android-apk-<full-sha>` содержит primary APK, `SHA256SUMS.txt` и
  `BUILD_INFO.txt` (`primary_apk`, `primary_sha256`, `signing`, `signing_mode`,
  `keystore_source`, commit, API base URL).
- Debug-вариант (`assembleDebug`) может собираться дополнительно и выкладывается
  отдельным артефактом `android-debug-apk-<full-sha>`; он требует Metro/dev-сервер,
  помечен `standalone=false`/`requires_metro=true` и не является основным APK. Ошибка
  debug-сборки не блокирует primary release.

API base для APK — `API_BASE_URL` (repo variable), передаётся как
`EXPO_PUBLIC_API_BASE_URL`; localhost запрещён. AI-ключ в APK не попадает.

EAS — только ручной запасной путь (`android-eas-fallback.yml`): нужны
`apps/mobile/eas.json`, `EXPO_TOKEN`; EAS-облако не наследует env runner, поэтому
`EXPO_PUBLIC_API_BASE_URL` должен быть задан в профиле `eas.json`/EAS environment.

## 9. Секреты

- `.env` — только `/opt/reels-factory/.env` (root, 600), не в git/CI/образах.
- AI-ключ — только на VPS, не в GitHub/CI/web/APK.
- SSH/GHCR/keystore — GitHub Environments и root-only VPS.
- deploy-пользователь не в docker-группе; `.env` не читает.
- Не выводить секреты, JWT, пароли, полные промпты в логи/отчёты. 

## 10. Не проверено и ограничения

- Реальный деплой, TLS/ACME, bootstrap, GHCR, SSH, smoke и откат не выполнялись.
- GitHub Actions и APK/EAS не запускались; release-подпись проверена только на
  образце `build.gradle`.
- Caddyfile не проверялся live-валидатором; HTTP/3 отключён.
- Нет HA/zero-downtime; один VPS. Pre-deploy и offsite-бэкапы не автоматизированы.
- Изменения compose/systemd/helper-скриптов требуют повторного root bootstrap;
  push обновляет только образы (Caddyfile входит в web-образ).
- Первый deploy требует bootstrap VPS и ручного `deploy_sha`; после этого push в
  `main` деплоит автоматически.
