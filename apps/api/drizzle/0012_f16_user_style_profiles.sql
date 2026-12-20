-- Sprint 3.5 / F-16: 4 шкалы + per-user стилевой профиль (анкета/варианты/версии).
-- Аддитивная миграция: создаёт таблицы и jobs.style_snapshot; строки
-- user_style_profiles не создаёт, варианты не выдумывает, jobs не переписывает.
-- Существующий tone_settings (7 шкал) нормализуется до 4 шкал.
CREATE TABLE IF NOT EXISTS "user_style_profiles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "profile_id" uuid NOT NULL REFERENCES "profiles"("id"),
  "active_version_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_style_profiles_user_uq" ON "user_style_profiles" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_style_profiles_profile_idx" ON "user_style_profiles" ("profile_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_style_profile_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_style_profile_id" uuid NOT NULL REFERENCES "user_style_profiles"("id") ON DELETE cascade,
  "version" integer NOT NULL,
  "answers" jsonb NOT NULL,
  "variants" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "style_prompt" text,
  "status" text NOT NULL,
  "generated_by" text,
  "reviewed_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "user_style_profile_versions_status_chk" CHECK ("status" IN ('draft', 'active', 'archived')),
  CONSTRAINT "user_style_profile_versions_generated_by_chk" CHECK ("generated_by" IS NULL OR "generated_by" IN ('llm', 'user'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_style_profile_versions_profile_version_uq"
  ON "user_style_profile_versions" ("user_style_profile_id", "version");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_style_profile_versions_one_active_uq"
  ON "user_style_profile_versions" ("user_style_profile_id") WHERE "status" = 'active';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_style_profile_versions_one_draft_uq"
  ON "user_style_profile_versions" ("user_style_profile_id") WHERE "status" = 'draft';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_style_profile_versions_profile_idx"
  ON "user_style_profile_versions" ("user_style_profile_id");
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'user_style_profiles_active_version_fk'
  ) THEN
    ALTER TABLE "user_style_profiles"
      ADD CONSTRAINT "user_style_profiles_active_version_fk"
      FOREIGN KEY ("active_version_id") REFERENCES "user_style_profile_versions"("id") ON DELETE SET NULL;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "style_snapshot" jsonb;
--> statement-breakpoint
-- F-16: снимок стиля job неизменяем наравне с остальным снимком job; старые
-- job (style_snapshot = null) не переписываются.
CREATE OR REPLACE FUNCTION "jobs_snapshot_immutable"() RETURNS trigger AS $$
BEGIN
	IF NEW.profile_id IS DISTINCT FROM OLD.profile_id
		OR NEW.template_id IS DISTINCT FROM OLD.template_id
		OR NEW.template_version IS DISTINCT FROM OLD.template_version
		OR NEW.created_by IS DISTINCT FROM OLD.created_by
		OR NEW.trace_id IS DISTINCT FROM OLD.trace_id
		OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
		OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
		OR NEW.input IS DISTINCT FROM OLD.input
		OR NEW.settings IS DISTINCT FROM OLD.settings
		OR NEW.style_snapshot IS DISTINCT FROM OLD.style_snapshot
		OR NEW.prompt_versions IS DISTINCT FROM OLD.prompt_versions
		OR NEW.model IS DISTINCT FROM OLD.model
		OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
		RAISE EXCEPTION 'job snapshot is immutable' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- tone_settings.defaults: 7 шкал → 4; humor/harshness 0–5 → 1 (0–1), 2 (2–3), 3 (4–5).
UPDATE "tone_settings"
SET "defaults" = jsonb_build_object(
  'temperature', LEAST(1, GREATEST(0, COALESCE(("defaults"->>'temperature')::numeric, 0.7))),
  'humor', CASE
    WHEN COALESCE(("defaults"->>'humor')::int, 2) <= 1 THEN 1
    WHEN COALESCE(("defaults"->>'humor')::int, 2) <= 3 THEN 2
    ELSE 3
  END,
  'harshness', CASE
    WHEN COALESCE(("defaults"->>'harshness')::int, 2) <= 1 THEN 1
    WHEN COALESCE(("defaults"->>'harshness')::int, 2) <= 3 THEN 2
    ELSE 3
  END,
  'formality', LEAST(3, GREATEST(1, COALESCE(("defaults"->>'formality')::int, 2)))
)
WHERE "defaults" ? 'tone' OR "defaults" ? 'seriousness' OR "defaults" ? 'length';
--> statement-breakpoint
-- tone_settings.limits: 4 шкалы в диапазонах 0..1 и 1..3.
UPDATE "tone_settings"
SET "limits" = jsonb_build_object(
  'temperature', jsonb_build_object('min', 0, 'max', 1),
  'humor', jsonb_build_object('min', 1, 'max', 3),
  'harshness', jsonb_build_object('min', 1, 'max', 3),
  'formality', jsonb_build_object('min', 1, 'max', 3)
)
WHERE "limits" ? 'tone' OR "limits" ? 'seriousness' OR "limits" ? 'length';
--> statement-breakpoint
-- tone_settings.scales: 4 шкалы с подписями/уровнями.
UPDATE "tone_settings"
SET "scales" = '[
  {"key":"temperature","label":"Температура","description":"Вариативность ответа модели. Передаётся параметром вызова, а не текстом промпта.","min":0,"max":1,"step":0.1,"default":0.7,"minLabel":"Строго и предсказуемо","midLabel":"Баланс","maxLabel":"Творчески и разнообразно"},
  {"key":"humor","label":"Юмор","description":"Уровень юмора; без насмешек и обесценивания.","min":1,"max":3,"step":1,"default":2,"minLabel":"Лёгкий","midLabel":"Средний","maxLabel":"Сильный","options":[{"value":1,"label":"Лёгкий"},{"value":2,"label":"Средний"},{"value":3,"label":"Сильный"}]},
  {"key":"harshness","label":"Жёсткость","description":"Прямота формулировок; без грубости и обвинений.","min":1,"max":3,"step":1,"default":2,"minLabel":"Мягко","midLabel":"Умеренно жёстко","maxLabel":"Жёстко","options":[{"value":1,"label":"Мягко"},{"value":2,"label":"Умеренно жёстко"},{"value":3,"label":"Жёстко"}]},
  {"key":"formality","label":"Формальность","description":"Степень официальности речи.","min":1,"max":3,"step":1,"default":2,"minLabel":"Разговорно","midLabel":"Нейтрально","maxLabel":"Официально","options":[{"value":1,"label":"Разговорно"},{"value":2,"label":"Нейтрально"},{"value":3,"label":"Официально"}]}
]'::jsonb
WHERE EXISTS (
  SELECT 1 FROM jsonb_array_elements("scales") AS s
  WHERE s->>'key' IN ('tone', 'seriousness', 'length')
);
