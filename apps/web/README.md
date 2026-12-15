# apps/web — Reels Factory (Sprint 1)

React + Vite + TypeScript SPA для сценария Sprint 1: вход → профиль и шкалы →
шаблон → промпт → job → идеи → выбор идеи → сценарий и раскадровка.

## Что реализовано

- вход по email/паролю (`POST /v1/auth/login`), без регистрации и восстановления пароля;
- read-only профиль, активные версии промптов, шкалы с подписями и описаниями краёв/середины
  (`GET /v1/profile`);
- список шаблонов (`GET /v1/templates`) и карточка выбранного шаблона
  (`GET /v1/templates/{id}`);
- форма промпта: `topic`, `audience`, `link`, `own_text`, шаблон, `settings`;
- создание job с `Idempotency-Key` (`POST /v1/jobs`, 202) и polling `GET /v1/jobs/{id}`
  с остановкой на `awaiting_selection`/`succeeded`/`failed`;
- 1–3 идеи, выбор идеи с `Idempotency-Key` (`POST /v1/jobs/{id}/select-idea`);
- сценарий и раскадровка, статусы `queued`/`processing`/`awaiting_selection`/`succeeded`/`failed`;
- список job с фильтром по статусу, курсором и переходом в job;
- ошибки API и job показываются с `code` и `trace_id`; сырые ответы модели не выводятся.

Вне Sprint 1 и намеренно отсутствуют: RAG, approve/reject, tools/AI-помощник, видео,
второй профиль, редактирование профиля/промптов/шаблонов, admin-метрики в UI.

## Контракт и запреты

- DTO не дублируются: типы и запросы берутся из `@reels/api-client`, статусы и константы —
  из `@reels/contracts`.
- `profile_id` в теле запроса не отправляется; PATCH профиля нет.
- AI-ключи и иные секреты в веб не попадают. Веб не вызывает AI-провайдера напрямую.
- JSON — snake_case; `Idempotency-Key` генерируется на логическое действие и переиспользуется
  при повторе того же действия (create/select).
- JWT хранится только в памяти и `sessionStorage` вкладки, не в `localStorage`; в логи и URL
  не пишется. После закрытия вкладки требуется повторный вход.

## Запуск и проверки

Требования: Node.js ≥ 20.19 (Vite 7), pnpm 9.15 (версия из корневого `packageManager`).
Зависимости устанавливаются из корня монорепы.

```bash
# из корня репозитория
pnpm install
pnpm --filter ./apps/web dev          # http://localhost:5173
pnpm --filter ./apps/web typecheck
pnpm --filter ./apps/web lint
pnpm --filter ./apps/web build        # результат: apps/web/dist
```

`apps/web/dist` — output Vite; в репозиторий не коммитится (корневой `.gitignore`).

### Переменные окружения

| Переменная | Значение |
|---|---|
| `VITE_API_BASE_URL` | Базовый URL API. Если не задан или пуст — `/api` (same-origin за Caddy). |

Для локальной разработки можно задать, например, `VITE_API_BASE_URL=http://localhost:3000`
(API должен разрешать origin Vite в `CORS_ORIGINS`). В production-образе
`infra/Dockerfile.web` по умолчанию передаёт `/api`. Значение — публичный адрес, не секрет.

## Известные ограничения Sprint 1

- Нет admin-экрана метрик и событий job: owner-only API остаётся доступен только через API.
- Нет управления жизненным циклом job (отмена/повтор), редактирования job и профиля.
- Polling идёт на экране job; список job обновляется кнопкой «Обновить».
- Токен не переживает закрытие вкладки (осознанный минимум; refresh-токенов в Sprint 1 нет).
