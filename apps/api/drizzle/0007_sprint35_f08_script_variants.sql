-- Sprint 3.5 / fix-03b (F-08): script-first slot generation.
-- jobs.status получает awaiting_script (text + обновлённый CHECK jobs_status_check);
-- jobs хранит выбранный вариант и число ревизий. Новая таблица job_script_variants —
-- slot-ready-варианты сценария и история ревизий. Старые снимки job не
-- переписываются; ранее применённые миграции не редактируются.
ALTER TABLE "jobs" DROP CONSTRAINT IF EXISTS "jobs_status_check";
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_status_check"
  CHECK ("status" IN ('queued', 'processing', 'awaiting_selection', 'awaiting_script', 'succeeded', 'failed'));
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "selected_script_variant_id" uuid;
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "revision_count" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "job_script_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"ordinal" integer NOT NULL,
	"parent_id" uuid,
	"source" text NOT NULL,
	"prompt" text,
	"content" jsonb NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"selected_by" uuid,
	"selected_at" timestamp with time zone,
	"idempotency_key" text,
	"request_hash" text,
	CONSTRAINT "job_script_variants_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "job_script_variants_parent_id_job_script_variants_id_fk" FOREIGN KEY ("parent_id") REFERENCES "job_script_variants"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "job_script_variants_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "job_script_variants_selected_by_users_id_fk" FOREIGN KEY ("selected_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "job_script_variants_job_ordinal_version_uq"
  ON "job_script_variants" USING btree ("job_id", "ordinal", "version");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "job_script_variants_job_idempotency_uq"
  ON "job_script_variants" USING btree ("job_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_script_variants_job_status_idx"
  ON "job_script_variants" USING btree ("job_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_script_variants_parent_idx"
  ON "job_script_variants" USING btree ("parent_id");
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'jobs_selected_script_variant_id_fk'
  ) THEN
    ALTER TABLE "jobs"
      ADD CONSTRAINT "jobs_selected_script_variant_id_fk"
      FOREIGN KEY ("selected_script_variant_id") REFERENCES "job_script_variants"("id")
      ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
