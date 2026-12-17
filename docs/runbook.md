# Runbook эксплуатации — Sprint 1 (Day 31) и Sprint 2 (Day 32)

Дата: 2026-12-15. Обновлено: 2026-12-17 (Sprint 2: MinIO/S3, OpenAI embeddings,
fake-режимы CI, секрет-скан, backlog Day 31). Статус: инфраструктура S2
подготовлена статически; **production-деплой и CI в этом заходе не выполнялись** —
deploy отложен до тестировщика и прямой команды пользователя; S2-значения в VPS `.env`
не проверялись и не печатались.

Полная версия с точными командами и разбором рисков:
[infra/RUNBOOK.md](../infra/RUNBOOK.md). Документ ниже — краткий рабочий контур.

Основа: `learn/final-project/tz.md` v1.2, `scenarios.md` v1.2,
`learn/final-project/tz-sprint-02.md` v1.0, `scenarios-sprint-02.md` v1.0,
`docs/architecture.md`, `learn/roles/devops.md`.

## 1. Контур

| Компонент | Назначение | Публичный доступ |
|---|---|---|
| `api` | NestJS/Fastify API, `/health/*`, assistant/RAG endpoints S2 | только через Caddy по `/api/*` |
| `worker` | pg-boss, AI-стадии, RAG-индексация, heartbeat | нет |
| `postgres` | PostgreSQL 16 + pgvector, очередь, события, RAG-таблицы | нет |
| `minio` | приватный S3/MinIO для RAG-файлов (S2) | нет; только внутренняя сеть |
| `caddy` | TLS, web-статика, `/api/*` → `api:3000` | 80/443 TCP |

- Sprint 1-контур `api`/`worker`/`postgres`/`caddy` сохранён. Redis, видео/ffmpeg,
  публичный объектный storage, второй профиль и автопубликация не добавляются.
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
| `OPENAI_API_KEY` (эмбеддинги, S2) | только VPS `/opt/reels-factory/.env`; не GitHub/CI/APK/web/git |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | только VPS `.env`; одновременно MinIO root и доступ API/worker |
| Seed-пароли owner/author, `JWT_SECRET` (≥32), пароль PostgreSQL | только VPS `.env` |
| 2–3 RAG-документа PDF/DOCX/TXT с подтверждёнными правами и без персональных данных; загружает owner | данные пользователя |
| Подтверждение допустимости передачи фрагментов в OpenAI/DeepSeek (152-ФЗ, трансграничная передача) | решение пользователя до прод-эксплуатации |
| Release keystore + пароли (для обычной release-подписи APK; без них — `debug-signed release`) | GitHub `android` |
| Android-устройство для установки APK | — |

GitHub environments: `production` (SSH/deploy) и `android` (keystore/EAS).
OpenAI-ключ и production S3-ключи **не добавляются** в GitHub Secrets, Variables,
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
`EMBEDDING_PROVIDER=openai`, `OPENAI_API_KEY`, `S3_ENDPOINT=http://minio:9000`,
`S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`. `LLM_PROVIDER=deepseek`,
`LLM_API_KEY` сохраняются. `FAKE_*` в production запрещены (API/worker/readiness
отклоняют fake-конфигурацию).

- `S3_REGION`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE`, `S3_PREFIX` имеют значения по
  умолчанию (`us-east-1`, `reels-rag`, `true`, `rag/`); при переопределении
  MinIO init и приложение используют одно значение.
- `OPENAI_EMBEDDING_MODEL=text-embedding-3-large`,
  `OPENAI_EMBEDDING_DIMENSIONS=1536` — смена только решением пользователя и полной
  переиндексацией. `OPENAI_API_KEY` нужен readiness при `EMBEDDING_PROVIDER=openai`.
- Bootstrap проверяет наличие S2-переменных, `EMBEDDING_PROVIDER=openai`,
  внутренний `S3_ENDPOINT` и минимальную длину S3-креда; значения не печатает.
- `.env` не читается и не печатается в отчётах/логах. Для генерации S3-креда
  использовать URL/hex-безопасные значения; не переиспользовать seed/AI-ключи.

## 4. Первый запуск

1. Push/merge в `main` (по команде пользователя) собирает образы в GHCR. До
   bootstrap VPS deploy job не сможет пройти — это ожидаемо; verify/images должны
   быть зелёными. Verify теперь поднимает тестовый MinIO, гоняет S2-тесты с
   `EMBEDDING_PROVIDER=fake` и secret-scan репозитория/web.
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
конфигурацию S3/embedding (при неверном `EMBEDDING_PROVIDER`/отсутствии
`OPENAI_API_KEY`/S3 readiness возвращает 503). MinIO healthcheck — внутренний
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
`EXPO_PUBLIC_API_BASE_URL`; localhost запрещён. AI-ключи, OpenAI-ключ и S3-креды в
APK не передаются и не должны попадать в бандл; это проверяет secret-scan.

EAS — только ручной запасной путь (`android-eas-fallback.yml`): нужны
`apps/mobile/eas.json`, `EXPO_TOKEN`; EAS-облако не наследует env runner, поэтому
`EXPO_PUBLIC_API_BASE_URL` должен быть задан в профиле `eas.json`/EAS environment.

## 10. Секреты, 152-ФЗ и скан

- `.env` — только `/opt/reels-factory/.env` (root, 600), не в git/CI/образах.
- AI-ключи (`LLM_API_KEY`, `OPENAI_API_KEY`) — только на VPS, не в GitHub/CI/web/
  APK/логах. Production S3-ключи — только на VPS. Deploy-пользователь их не читает.
- В CI: `LLM_PROVIDER=fake`, `EMBEDDING_PROVIDER=fake`, `FAKE_*`; тестовый MinIO
  поднимается на время job с эфемерными кредами, производные от run id, не
  production; `OPENAI_API_KEY`/`LLM_API_KEY` в job не задаются, шаг проверяет их
  отсутствие. Bucket тестового MinIO создаётся отдельным шагом и удаляется с runner.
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
  Фрагменты документов и поисковые запросы уходят в OpenAI (эмбеддинги), а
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
