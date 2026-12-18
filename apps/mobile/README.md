# apps/mobile — Reels Factory Android (Sprint 1 + Sprint 2 + Sprint 3)

Expo + React Native + TypeScript. Приложение использует тот же API и тот же
`@reels/api-client`, что и web: вход → профиль и шкалы → шаблон → промпт → job → идеи →
выбор идеи → сценарий и раскадровка. Sprint 2 добавляет AI-помощника с RAG внутри
него (Day 32). Sprint 3 добавляет выбор активного шаблона S3 и просмотр статуса/версий
черновика (Day 33); approve/review остаются в web.

## Что реализовано

- вход по email/паролю; регистрации и восстановления пароля нет;
- read-only профиль, активные версии промптов, шкалы с подписями и описаниями;
- список шаблонов и карточка выбранного шаблона (`GET /v1/templates/{id}`);
- форма промпта: `topic`, `audience`, `link`, `own_text`, шаблон, `settings`;
- создание job с `Idempotency-Key` (202) и polling до `awaiting_selection`/`succeeded`/`failed`;
- 1–3 идеи, выбор идеи с `Idempotency-Key`, затем сценарий и раскадровка;
- список job с фильтром по статусу, курсором и переходом в job;
- ошибки API и job показываются с `code` и `trace_id`; сырые ответы модели не выводятся.

### Sprint 2 (Day 32)

- «Помощник»: чат, история своего thread'а с сервера, вызовы инструментов со статусами и
  аргументами, RAG-цитаты внутри ответа помощника (документ/версия/страница/фрагмент/
  текст), уточнения, «не найдено», ошибки с `code`/`trace_id`, pending actions с
  раздельными Confirm/Cancel и строкой результата (`job_id`/статус/trace), переход в job;
- RAG в Android доступен только внутри помощника (через `knowledge.search` и цитаты в
  ответе). Отдельного мобильного RAG-чата и экранов управления RAG-библиотекой нет;
- тот же API, тот же сгенерированный `@reels/api-client`, та же структура запросов,
  ответов, tool calls, pending actions и citations, что в web; собственных DTO нет;
- все S1-экраны и переходы сохранены; навигация: «Генерация», «Мои job», «Помощник».

### Sprint 3 (Day 33)

- выбор шаблона: список активных шаблонов (`GET /v1/templates`) после активации
  owner-шаблонов S3 содержит и их; карточка шаблона — через тот же контракт;
- job: после `succeeded` загружается `GET /v1/jobs/{id}/drafts`; показываются
  черновик, версии, статусы (`pending/rendering/ready/failed/approved/rejected`),
  выбранный трек/«без музыки», наличие файлов без/с музыкой, размеры/fps/кодек/аудио,
  ошибка рендера, решение владельца; активные статусы опрашиваются;
- approve/reject/rework, экспорт, предпросмотр и скачивание файлов, управление
  шаблонами/музыкой на Android отсутствуют — это web/S4; на Android только статус и
  метаданные в объёме контракта;
- S1/S2-экраны, помощник с RAG и pending/confirm сохранены; используется тот же
  generated `@reels/api-client`, ручных DTO нет.

Вне Sprint 3 и намеренно отсутствуют: approve/reject/rework (S4), отдельный мобильный
RAG-чат, управление RAG/шаблонами/музыкой, мобильный экспорт, публикация, биллинг,
второй профиль, редактирование профиля/промптов, owner-мониторинг.

## Контракт и конфигурация

- DTO не дублируются: типы и запросы — из `@reels/api-client`, статусы — из `@reels/contracts`.
- `profile_id` в теле запроса не отправляется; PATCH профиля нет.
- Базовый URL API берётся из `EXPO_PUBLIC_API_BASE_URL`; захардкоженных localhost/прод-адресов
  нет. Если переменная не задана, приложение показывает ошибку конфигурации и не делает запросов.
  Ожидаемый формат production-адреса — `https://<домен>/api` (как в `android-apk.yml`).
- JWT хранится только в памяти процесса: на диск не пишется, после перезапуска приложения
  требуется войти снова. Refresh-токенов нет.
- Список thread'ов помощника загружается с сервера
  (`GET /v1/assistant/threads`); `thread_id` выбранного диалога хранится в памяти
  процесса, сообщения и вызовы инструментов всегда загружаются по id. Контракт S2
  сохранён.
- S3: Android не отправляет render-запросы и не использует preview/approve/review;
  мобильный экран показывает только статус и метаданные версий. Preview draft-версии и
  ревью выполняются в web; мобильный approve/review — S4.
- AI-ключи и другие секреты в приложение/APK не попадают. Приложение не вызывает AI-провайдера.
- JSON — snake_case. Публичный base URL не является секретом; пароли и JWT в логи не пишутся.
- Иконки/сплэш в `assets/` взяты из шаблона `expo-template-blank-typescript` (лицензия 0BSD).
- `metro.config.js` явно указывает Metro пути к linked workspace-пакетам `@reels/api-client`
  и `@reels/contracts`. Без этого в pnpm-монорепе (особенно на Windows с junction/symlink)
  Metro не находил пакеты при сборке JS-бандла.

## Запуск и проверки

Требования: Node.js ≥ 20.19.4 (Expo SDK 55 / React Native 0.83), pnpm 9.15.
Для нативной сборки Android: JDK 17 и Android SDK (в CI ставятся workflow `android-apk.yml`).
Primary APK в CI — standalone release; без release-keystore он подписывается debug-keystore
и маркируется `debug-signed release` (см. раздел «APK в CI и подпись»).

```bash
# из корня репозитория
pnpm install
pnpm --filter ./apps/mobile start           # Metro / Expo dev server
pnpm --filter ./apps/mobile typecheck
pnpm --filter ./apps/mobile lint
pnpm --filter ./apps/mobile prebuild:android
```

Для локального Android-запуска нужен `EXPO_PUBLIC_API_BASE_URL` и Android SDK/эмулятор
или устройство. Пример (PowerShell):

```powershell
$env:EXPO_PUBLIC_API_BASE_URL = 'https://<домен>/api'
pnpm --filter ./apps/mobile android
```

`pnpm --filter ./apps/mobile android` запускает `expo run:android`; при отсутствии
`android/` Expo сначала выполнит prebuild. `prebuild:android` создаёт/пересоздаёт
`apps/mobile/android` через `expo prebuild --clean --no-install` (в CI это делает
workflow до Gradle). Сгенерированный `android/` в репозитории не хранится.

### Release-сборка и dev-сервер

Release-вариант Expo не требует Metro/dev-сервера:

- сгенерированный `android/app/build.gradle` использует React Gradle plugin с
  `bundleCommand = "export:embed"` и не переопределяет `debuggableVariants`;
  по умолчанию не бандлятся только `debug`/`debugOptimized`, а release-вариант
  собирает JS-бандл и кладёт его в APK;
- `ExpoReactHostFactory` в release получает `useDevSupport = ReactBuildConfig.DEBUG = false`
  и загружает бандл из ресурсов; доступ к packager/dev-серверу в этом режиме выключен.

Проверить сам release-бандл без Android SDK можно так (результат пишется во временный
каталог, не в репозиторий):

```bash
cd apps/mobile
EXPO_PUBLIC_API_BASE_URL=https://<домен>/api \
  npx expo export:embed --platform android --dev false --entry-file index.ts \
  --bundle-output /tmp/index.android.bundle --assets-dest /tmp/assets
```

Это та же команда `export:embed`, которую использует release-сборка Gradle.
`EXPO_PUBLIC_API_BASE_URL` инлайнится в бандл на этапе сборки; без него приложение
показывает ошибку конфигурации.

Expo prebuild по умолчанию подписывает release debug-keystore. Для production нужен
собственный keystore; для сборки без него release-вариант с debug-подписью остаётся
работоспособным, но должен быть явно помечен. Workflow уже собирает standalone release
и маркирует debug-подпись (см. раздел «APK в CI и подпись»).

### EAS fallback

`eas.json` содержит профили `preview` и `production` с `android.buildType: "apk"` и
привязкой к EAS environment (`preview`/`production`). Это запасной путь для
`.github/workflows/android-eas-fallback.yml`; основной путь — `android-apk.yml`
(Expo prebuild + Gradle).

Для fallback нужны:

- инициализированный EAS-проект (обычно `eas init`, после чего появится projectId);
- `EXPO_PUBLIC_API_BASE_URL` в EAS environment (`preview`/`production` или в профиле);
  EAS cloud не наследует env GitHub-runner'а;
- `EXPO_TOKEN` в GitHub Environment `android` (см. workflow).

## APK в CI и подпись

- `android-apk.yml` **всегда** собирает standalone release-вариант (`assembleRelease`):
  он содержит JS-бандл и запускается без Metro/dev-сервера.
- Если в GitHub Environment `android` заданы все четыре секрета (`ANDROID_KEYSTORE_BASE64`,
  `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`), primary APK —
  обычный release-signed: `reels-release-<sha12>.apk`, `signing=release`.
- Если секретов нет, тот же standalone release собирается с подписью debug-keystore и
  явно маркируется **`debug-signed release`**: файл
  `reels-debug-signed-release-<sha12>.apk`. Debug-keystore — стандартный debug-ключ,
  который Expo prebuild создаёт в gitignored `android/` (вне отслеживаемого
  репозитория; если его нет, CI генерирует ключ заново). В git/историю он не
  попадает. Это не production signing identity: для обычной release-подписи нужен
  пользовательский release-keystore.
- Primary-артефакт остаётся `android-apk-<full-sha>`: внутри primary APK (release или
  debug-signed release), `SHA256SUMS.txt` и `BUILD_INFO.txt` с полями `primary_apk`,
  `primary_sha256`, `signing`, `signing_mode`, `keystore_source`, commit и API base URL.
- CI проверяет наличие `apps/mobile/metro.config.js` (резолв workspace-пакетов) и то,
  что release APK содержит встроенный JS-бандл `assets/index.android.bundle`; без
  этого primary APK не публикуется.
- Debug-вариант (`assembleDebug`) собирается дополнительно, но **не является
  основным APK** и требует Metro/dev-сервер. Он публикуется отдельным артефактом
  `android-debug-apk-<full-sha>` (файл `reels-debug-<sha12>.apk`) с пометкой
  `standalone=false`, `requires_metro=true`. Ошибка сборки debug-варианта не блокирует
  primary release.
- AI-ключ и другие секреты в APK не попадают.

## Проверено / не проверено

Проверено локально (Node 20.16, что ниже требуемых ≥ 20.19.4 для Expo/RN):

- `tsc --noEmit` — без ошибок;
- ESLint — без ошибок;
- `expo config --json` — конфиг читается (SDK 55), с предупреждением о версии Node;
- `expo prebuild --platform android --clean --no-install` — завершился успешно;
  сгенерированный `android/` после проверки удалён;
- release-конфигурация Expo: release-вариант не входит в `debuggableVariants`
  React Gradle plugin, а `useDevSupport` в release равен `false` — dev-сервер не нужен;
- Metro release-бандл (`expo export:embed --platform android --dev false`) — exit 0;
  тестовое значение `EXPO_PUBLIC_API_BASE_URL` инлайнилось в бандл только когда было задано;
- Sprint 3: `typecheck`/`lint` — pass; release JS-бандл после S3-изменений —
  `expo export:embed --platform android --dev false` exit 0. Живой API/эмулятор,
  Gradle/APK и установка на устройство не проверялись.

Не проверено локально:

- Gradle/APK-сборка, включая release fallback с debug-подписью, и установка на устройство
  (нужны JDK 17 + Android SDK; выполняется в CI);
- сквозной сценарий на живом API/эмуляторе (требуется API и публичный base URL);
- EAS fallback (нужен EAS-проект/токен и настроенные environment variables).

UI-тестов/Playwright в `apps/mobile` нет; проверки Sprint 2 — typecheck/lint, сборка
release-бандла в CI/локально по команде выше и ручной прогон на устройстве по сценариям
S2-13/S2-14. Секреты (AI-ключи, OpenAI/S3-ключи) в приложение и APK не добавлялись;
прямых вызовов LLM/OpenAI из мобильного клиента нет — только `@reels/api-client`.
