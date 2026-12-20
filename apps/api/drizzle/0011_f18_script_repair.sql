-- Sprint 3.5 / F-18/A: видимый адресный repair стадии script.
-- job_script_variants.repair — nullable JSONB-пометка (rounds/slots/issues),
-- модель поле не задаёт; ai_exchanges получает purpose/repair_round, чтобы
-- каждый repair-вызов учитывался в стоимости/событиях/мониторинге.
-- Аддитивная миграция; история вариантов/старые строки не переписываются.
ALTER TABLE "job_script_variants" ADD COLUMN IF NOT EXISTS "repair" jsonb;
--> statement-breakpoint
ALTER TABLE "ai_exchanges" ADD COLUMN IF NOT EXISTS "purpose" text;
--> statement-breakpoint
ALTER TABLE "ai_exchanges" ADD COLUMN IF NOT EXISTS "repair_round" integer;
