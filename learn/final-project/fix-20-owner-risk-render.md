# F-20: рендер отклоняет owner_risk медиа

Статус: баг F-11, исправление без продуктовой развилки; дата 2026-12-20.
Основание: ручной тест владельца; job 37713617-8c01-441d-80d4-d5cebb5f7c9a,
draft 74e7186f-01f7-4573-a6fb-ccdc9099f681, trace
d4c47b85-2460-44b9-8df9-a9ddf75be95b.

## Симптом

Рендер `meme_caption` vv2 падает: `TEMPLATE_MEDIA_RIGHTS_REQUIRED`,
«Не подтверждены права на медиа: сцена 1, ассет
00000000-0000-4000-8000-000000000306».

## Причина

- Ассет 306 — Russian Meme Dataset, `rights_confirmed=false`,
  `owner_risk=true` (см. apps/api/seed-media/fix03d/manifest.json).
- F-11/v1.5: owner_risk — явное общее исключение из проверок прав;
  media-gate принимает `rights_confirmed` **или** `owner_risk`.
- `apps/api/src/media/composition.ts:619` это учитывает:
  `if (!asset.rightsConfirmed && asset.ownerRisk !== true)`.
- `apps/api/src/media/render.service.ts:784` проверяет только
  `if (!asset.rightsConfirmed)` и падает на owner_risk. Это неполное
  распространение F-11 на путь рендера, не проблема F-18/repair и не
  отсутствие медиа.
- F-18 repair/text-адаптация уже сработали (раунд 1); ошибка возникает позже,
  при подготовке рендера.

## Что исправить

В render-пути принимать `rights_confirmed || owner_risk` (как media-gate), не
выставляя `rights_confirmed=true`; сохранить аудит/основание/кто/когда
owner_risk; не ослаблять остальные проверки (наличие, active, kind, checksum,
mute, композиция). Добавить регрессионный тест: owner_risk-ассет проходит
render-проверку, rights_confirmed-ассет — тоже, ни один флаг — падает;
после рендера/деплоя повторить ручной сценарий.

## Не входит

Музыка/RAG/документы; изменение F-11-решения; F-19; F-15/F-18; дизайн/эталоны.
