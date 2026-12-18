-- Sprint 3 (Day 33): аддитивные таблицы/колонки/индексы медиа-контура и
-- мониторинга/observer. S1/S2-таблицы, поля, статусы и события не переписываются.
-- S2-amendment 2026-12-18 (e5-base/768): новая nullable-колонка embedding_e5 и
-- HNSW-индекс; старая embedding vector(1536) остаётся до отдельной миграции
-- 0004 после переиндексации. chunk_id/тексты/страницы/позиции не меняются.
CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint

ALTER TABLE "rag_chunks" ADD COLUMN IF NOT EXISTS "embedding_e5" vector(768);
--> statement-breakpoint
ALTER TABLE "rag_chunks" ALTER COLUMN "embedding" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "rag_chunks" ADD COLUMN IF NOT EXISTS "embedding_dimensions" integer;
--> statement-breakpoint
ALTER TABLE "rag_chunks" ADD COLUMN IF NOT EXISTS "embedding_truncated" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rag_chunks_embedding_e5_hnsw" ON "rag_chunks" USING hnsw ("embedding_e5" vector_cosine_ops);
--> statement-breakpoint

-- ---------------------------------------------------------------- templates
CREATE TABLE IF NOT EXISTS "template_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_id" uuid NOT NULL,
	"version" text NOT NULL,
	"spec" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "template_versions_template_id_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "template_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "template_versions_template_version_uq" ON "template_versions" USING btree ("template_id","version");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "template_versions_template_idx" ON "template_versions" USING btree ("template_id");
--> statement-breakpoint

-- Backfill неизменяемых снимков TemplateSpec для существующих S1/S2-шаблонов.
INSERT INTO "template_versions" ("id", "template_id", "version", "spec", "created_by", "created_at")
SELECT gen_random_uuid(), t.id, t.version,
       jsonb_build_object(
         'id', t.id,
         'version', t.version,
         'title', t.title,
         'description', t.description,
         'category', CASE WHEN t.category IN ('quote','listicle','meme','author_face','myth_fact','before_after','news','tutorial') THEN t.category ELSE 'quote' END,
         'language', 'ru',
         'durationSec', LEAST(30, GREATEST(1, t.duration_sec)),
         'sceneCount', LEAST(6, GREATEST(3, t.scene_count)),
         'aspectRatio', '9:16',
         'resolution', '1080x1920',
         'fps', 30,
         'tags', '[]'::jsonb,
         'slots', COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'id', s->>'id',
             'kind', 'text',
             'required', COALESCE((s->>'required')::boolean, false),
             'maxChars', COALESCE((s->>'maxChars')::int, 500),
             'description', COALESCE(s->>'description', '')
           ))
           FROM jsonb_array_elements(t.slots) s
         ), '[]'::jsonb),
         'visualStyle', t.style,
         'textStyle', 'bold',
         'colorPalette', jsonb_build_array('#111111', '#ffffff', '#ffb703'),
         'fonts', jsonb_build_array('DejaVu Sans'),
         'rights', t.rights,
         'source', t.source,
         'examples', '[]'::jsonb,
         'status', CASE WHEN t.status IN ('draft','active','archived') THEN t.status ELSE 'active' END
       ),
       NULL, t.created_at
  FROM "templates" t
 WHERE NOT EXISTS (
   SELECT 1 FROM "template_versions" v WHERE v.template_id = t.id AND v.version = t.version
 );
--> statement-breakpoint

-- ---------------------------------------------------------------- music
CREATE TABLE IF NOT EXISTS "music_tracks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"title" text NOT NULL,
	"artist" text,
	"mood" text,
	"duration_sec" integer,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"checksum" text NOT NULL,
	"storage_key" text NOT NULL,
	"rights" text DEFAULT '' NOT NULL,
	"rights_basis" text DEFAULT '' NOT NULL,
	"rights_confirmed" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"idempotency_key" text,
	"request_hash" text,
	CONSTRAINT "music_tracks_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "music_tracks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "music_tracks_profile_status_idx" ON "music_tracks" USING btree ("profile_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "music_tracks_profile_created_idx" ON "music_tracks" USING btree ("profile_id","created_at");
--> statement-breakpoint

-- ---------------------------------------------------------------- drafts
CREATE TABLE IF NOT EXISTS "drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"template_version" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"idempotency_key" text,
	"request_hash" text,
	CONSTRAINT "drafts_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "drafts_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "drafts_template_id_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "drafts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "drafts_job_uq" ON "drafts" USING btree ("job_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "drafts_profile_created_idx" ON "drafts" USING btree ("profile_id","created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "draft_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"draft_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"parent_version_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"manifest" jsonb NOT NULL,
	"music_track_id" uuid,
	"template_version" text NOT NULL,
	"with_music_storage_key" text,
	"without_music_storage_key" text,
	"checksums" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"duration_sec" integer,
	"width" integer,
	"height" integer,
	"fps" integer,
	"codec" text,
	"audio" boolean,
	"ffprobe" jsonb,
	"error_code" text,
	"error_message" text,
	"trace_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"idempotency_key" text,
	"request_hash" text,
	CONSTRAINT "draft_versions_draft_id_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "drafts"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "draft_versions_parent_version_id_draft_versions_id_fk" FOREIGN KEY ("parent_version_id") REFERENCES "draft_versions"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "draft_versions_music_track_id_music_tracks_id_fk" FOREIGN KEY ("music_track_id") REFERENCES "music_tracks"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "draft_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "draft_versions_draft_version_uq" ON "draft_versions" USING btree ("draft_id","version");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "draft_versions_draft_idx" ON "draft_versions" USING btree ("draft_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "draft_versions_status_idx" ON "draft_versions" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "draft_versions_created_idx" ON "draft_versions" USING btree ("created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "render_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"draft_version_id" uuid NOT NULL,
	"trace_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"worker_id" text,
	"lease_expires_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"error_code" text,
	"error_message" text,
	"output_prefix" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "render_runs_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "render_runs_draft_version_id_draft_versions_id_fk" FOREIGN KEY ("draft_version_id") REFERENCES "draft_versions"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "render_runs_draft_version_idx" ON "render_runs" USING btree ("draft_version_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "render_runs_status_idx" ON "render_runs" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "render_runs_lease_idx" ON "render_runs" USING btree ("lease_expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "render_runs_created_idx" ON "render_runs" USING btree ("created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"draft_version_id" uuid NOT NULL,
	"decided_by" uuid NOT NULL,
	"decision" text NOT NULL,
	"reason" text,
	"trace_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviews_draft_version_id_draft_versions_id_fk" FOREIGN KEY ("draft_version_id") REFERENCES "draft_versions"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "reviews_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "reviews_draft_version_uq" ON "reviews" USING btree ("draft_version_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reviews_decision_idx" ON "reviews" USING btree ("decision","created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "exports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"draft_version_id" uuid NOT NULL,
	"variant" text NOT NULL,
	"storage_key" text NOT NULL,
	"checksum" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"trace_id" uuid NOT NULL,
	"idempotency_key" text,
	"request_hash" text,
	CONSTRAINT "exports_draft_version_id_draft_versions_id_fk" FOREIGN KEY ("draft_version_id") REFERENCES "draft_versions"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "exports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "exports_draft_version_variant_uq" ON "exports" USING btree ("draft_version_id","variant");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "exports_created_by_idx" ON "exports" USING btree ("created_by");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "exports_created_idx" ON "exports" USING btree ("created_at");
--> statement-breakpoint

-- ---------------------------------------------------------------- monitoring audit
CREATE TABLE IF NOT EXISTS "monitoring_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"report_type" text NOT NULL,
	"period_from" timestamp with time zone NOT NULL,
	"period_to" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'generated' NOT NULL,
	"delivery_channel" text DEFAULT 'telegram' NOT NULL,
	"delivery_status" text DEFAULT 'pending' NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"idempotency_key" text NOT NULL,
	"generated_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"error_code" text,
	"trace_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monitoring_reports_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "monitoring_reports_idempotency_uq" ON "monitoring_reports" USING btree ("idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "monitoring_reports_profile_created_idx" ON "monitoring_reports" USING btree ("profile_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "monitoring_reports_status_idx" ON "monitoring_reports" USING btree ("status","delivery_status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "monitoring_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"rule" text NOT NULL,
	"severity" text DEFAULT 'warning' NOT NULL,
	"window_sec" integer NOT NULL,
	"threshold" double precision NOT NULL,
	"observed_value" double precision NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"dedup_key" text NOT NULL,
	"first_fired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_notified_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"trace_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monitoring_alerts_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "monitoring_alerts_dedup_uq" ON "monitoring_alerts" USING btree ("dedup_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "monitoring_alerts_profile_status_idx" ON "monitoring_alerts" USING btree ("profile_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "monitoring_alerts_rule_created_idx" ON "monitoring_alerts" USING btree ("rule","created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "monitoring_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report_id" uuid,
	"alert_id" uuid,
	"channel" text DEFAULT 'telegram' NOT NULL,
	"status" text NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"error_code" text,
	"trace_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monitoring_deliveries_report_id_monitoring_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "monitoring_reports"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "monitoring_deliveries_alert_id_monitoring_alerts_id_fk" FOREIGN KEY ("alert_id") REFERENCES "monitoring_alerts"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "monitoring_deliveries_report_idx" ON "monitoring_deliveries" USING btree ("report_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "monitoring_deliveries_alert_idx" ON "monitoring_deliveries" USING btree ("alert_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "monitoring_deliveries_created_idx" ON "monitoring_deliveries" USING btree ("created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "monitoring_observer_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trace_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'running' NOT NULL,
	"period_from" timestamp with time zone,
	"period_to" timestamp with time zone,
	"error_code" text,
	"report_id" uuid,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monitoring_observer_runs_report_id_monitoring_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "monitoring_reports"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "monitoring_observer_runs_created_idx" ON "monitoring_observer_runs" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "monitoring_observer_runs_status_idx" ON "monitoring_observer_runs" USING btree ("status");
--> statement-breakpoint
