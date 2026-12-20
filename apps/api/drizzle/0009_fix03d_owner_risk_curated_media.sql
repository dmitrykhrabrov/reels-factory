-- fix-03d (F-10/F-11/F-01 C, 2026-12-20): аддитивные поля кураторских медиа
-- и owner_risk (общее исключение из проверок прав, не rights_confirmed), плюс
-- аудит изменений прав/метаданных. Существующие строки/версии не переписываются.
ALTER TABLE "template_media" ADD COLUMN IF NOT EXISTS "owner_risk" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "template_media" ADD COLUMN IF NOT EXISTS "owner_risk_basis" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "template_media" ADD COLUMN IF NOT EXISTS "owner_risk_by" uuid;
--> statement-breakpoint
ALTER TABLE "template_media" ADD COLUMN IF NOT EXISTS "owner_risk_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "template_media" ADD COLUMN IF NOT EXISTS "description" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "template_media" ADD COLUMN IF NOT EXISTS "source" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "template_media" ADD COLUMN IF NOT EXISTS "attribution" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "template_media" ADD COLUMN IF NOT EXISTS "mood" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "template_media" ADD COLUMN IF NOT EXISTS "language" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "template_media" ADD COLUMN IF NOT EXISTS "cultural_ref" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "template_media" ADD COLUMN IF NOT EXISTS "toxicity" text DEFAULT 'none' NOT NULL;
--> statement-breakpoint
ALTER TABLE "template_media" ADD COLUMN IF NOT EXISTS "screened" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "template_media" ADD COLUMN IF NOT EXISTS "screening_notes" text DEFAULT '' NOT NULL;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'template_media_owner_risk_by_users_id_fk'
  ) THEN
    ALTER TABLE "template_media"
      ADD CONSTRAINT "template_media_owner_risk_by_users_id_fk"
      FOREIGN KEY ("owner_risk_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "template_media_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"action" text NOT NULL,
	"actor_id" uuid NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "template_media_audit_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "template_media_audit_media_id_template_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "template_media"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "template_media_audit_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "template_media_audit_media_created_idx"
  ON "template_media_audit" USING btree ("media_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "template_media_audit_profile_created_idx"
  ON "template_media_audit" USING btree ("profile_id", "created_at");
