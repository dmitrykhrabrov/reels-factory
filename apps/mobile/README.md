# apps/mobile — Reels Factory Android (Sprint 1)

Expo + React Native + TypeScript. Приложение использует тот же API и тот же
`@reels/api-client`, что и web: вход → профиль и шкалы → шаблон → промпт → job → идеи →
выбор идеи → сценарий и раскадровка.

## Что реализовано

- вход по email/паролю; регистрации и восстановления пароля нет;
- read-only профиль, активные версии промптов, шкалы с подписями и описаниями;
- список шаблонов и карточка выбранного шаблона (`GET /v1/templates/{id}`);
- форма промпта: `topic`, `audience`, `link`, `own_text`, шаблон, `settings`;
- создание job с `Idempotency-Key` (202) и polling до `awaiting_selection`/`succeeded`/`failed`;
- 1–3 идеи, выбор идеи с `Idempotency-Key`, затем сценарий и раскадровка;
- список job с фильтром по статусу, курсором и переходом в job;
- ошибки API и job показываются с `code` и `trace_id`; сырые ответы модели не выводятся.

Вне Sprint 1 и намеренно отсутствуют: approve/reject, RAG, AI-помощник/tools, видео,
второй профиль, редактирование профиля/промптов/шаблонов.

## Контракт и конфигурация

- DTO не дублируются: типы и запросы — из `@reels/api-client`, статусы — из `@reels/contracts`.
- `profile_id` в теле запроса не отправляется; PATCH профиля нет.
- Базовый URL API берётся из `EXPO_PUBLIC_API_BASE_URL`; захардкоженных localhost/прод-адресов
  нет. Если переменная не задана, приложение показывает ошибку конфигурации и не делает запросов.
  Ожидаемый формат production-адреса — `https://<домен>/api` (как в `android-apk.yml`).
- JWT хранится только в памяти процесса: на диск не пишется, после перезапуска приложения
  требуется войти снова. Refresh-токенов в Sprint 1 нет.
- AI-ключи и другие секреты в приложение/APK не попадают. Приложение не вызывает AI-провайдера.
- JSON — snake_case. Публичный base URL не является секретом; пароли и JWT в логи не пишутся.
- Иконки/сплэш в `assets/` взяты из шаблона `expo-template-blank-typescript` (лицензия 0BSD).

## Запуск и проверки

Требования: Node.js ≥ 20.19.4 (Expo SDK 55 / React Native 0.83), pnpm 9.15.
Для нативной сборки Android: JDK 17 и Android SDK (в CI ставятся workflow `android-apk.yml`).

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

## Проверено / не проверено

Проверено локально (Node 20.16, что ниже требуемых ≥ 20.19.4 для Expo/RN):

- `tsc --noEmit` — без ошибок;
- ESLint — без ошибок;
- `expo config --json` — конфиг читается (SDK 55), с предупреждением о версии Node;
- `expo prebuild --platform android --clean --no-install` — завершился успешно;
  сгенерированный `android/` после проверки удалён.

Не проверено локально:

- Gradle/APK-сборка и установка на устройство (нужны JDK 17 + Android SDK; выполняется в CI);
- сквозной сценарий на живом API/эмуляторе (требуется API и публичный base URL);
- EAS fallback (нужен EAS-проект/токен и настроенные environment variables).

Важно: `android-apk.yml` по умолчанию собирает debug APK, если нет release-keystore.
Debug-вариант React Native обычно требует Metro/dev-сервер; для APK, работающего без
dev-сервера, нужен release-keystore (либо отдельное решение DevOps). Это вне зоны UI.
