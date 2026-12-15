CREATE TABLE "profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"language" text DEFAULT 'ru' NOT NULL,
	"audience" text DEFAULT '' NOT NULL,
	"themes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"taboos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cta" text DEFAULT '' NOT NULL,
	"disclaimer" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text NOT NULL,
	"profile_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "tone_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"defaults" jsonb NOT NULL,
	"limits" jsonb NOT NULL,
	"scales" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tone_settings_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prompts_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "prompt_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prompt_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prompt_versions_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "prompts"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"category" text NOT NULL,
	"style" text NOT NULL,
	"duration_sec" integer NOT NULL,
	"scene_count" integer NOT NULL,
	"aspect_ratio" text DEFAULT '9:16' NOT NULL,
	"resolution" text DEFAULT '1080x1920' NOT NULL,
	"fps" integer DEFAULT 30 NOT NULL,
	"slots" jsonb NOT NULL,
	"schema" jsonb NOT NULL,
	"rights" text NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "templates_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"template_version" text NOT NULL,
	"created_by" uuid NOT NULL,
	"trace_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"input" jsonb NOT NULL,
	"settings" jsonb NOT NULL,
	"prompt_versions" jsonb NOT NULL,
	"model" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"error_code" text,
	"error_message" text,
	"error_details" jsonb,
	"prompt_tokens" integer DEFAULT 0 NOT NULL,
	"completion_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"awaiting_selection_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "jobs_template_id_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "jobs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "job_ideas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"title" text NOT NULL,
	"hook" text NOT NULL,
	"angle" text NOT NULL,
	"summary" text NOT NULL,
	"source_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_ideas_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "job_selections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"idea_id" uuid NOT NULL,
	"selected_by" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"trace_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_selections_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "job_selections_idea_id_job_ideas_id_fk" FOREIGN KEY ("idea_id") REFERENCES "job_ideas"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "job_selections_selected_by_users_id_fk" FOREIGN KEY ("selected_by") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "job_artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"schema_version" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_artifacts_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "job_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"job_id" uuid,
	"trace_id" uuid NOT NULL,
	"event" text NOT NULL,
	"stage" text,
	"attempt" integer,
	"status" text,
	"error_code" text,
	"model" text,
	"prompt_tokens" integer,
	"completion_tokens" integer,
	"cost_usd" double precision,
	"latency_ms" integer,
	"queue_wait_ms" integer,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_events_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "ai_exchanges" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"job_id" uuid NOT NULL,
	"trace_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"attempt" integer NOT NULL,
	"model" text NOT NULL,
	"prompt" text NOT NULL,
	"raw_response" text,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_exchanges_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "queue_outbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"job_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"trace_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dispatched_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "queue_outbox_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "worker_heartbeats" (
	"worker_id" text PRIMARY KEY NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree ("email");
--> statement-breakpoint
CREATE INDEX "users_profile_idx" ON "users" USING btree ("profile_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "tone_settings_profile_uq" ON "tone_settings" USING btree ("profile_id");
--> statement-breakpoint
CREATE INDEX "prompts_profile_kind_idx" ON "prompts" USING btree ("profile_id","kind");
--> statement-breakpoint
CREATE UNIQUE INDEX "prompt_versions_prompt_version_uq" ON "prompt_versions" USING btree ("prompt_id","version");
--> statement-breakpoint
CREATE INDEX "templates_profile_status_idx" ON "templates" USING btree ("profile_id","status");
--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_created_by_idempotency_uq" ON "jobs" USING btree ("created_by","idempotency_key");
--> statement-breakpoint
CREATE INDEX "jobs_profile_created_idx" ON "jobs" USING btree ("profile_id","created_at");
--> statement-breakpoint
CREATE INDEX "jobs_status_idx" ON "jobs" USING btree ("status");
--> statement-breakpoint
CREATE UNIQUE INDEX "job_ideas_job_ordinal_uq" ON "job_ideas" USING btree ("job_id","ordinal");
--> statement-breakpoint
CREATE INDEX "job_ideas_job_idx" ON "job_ideas" USING btree ("job_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "job_selections_job_uq" ON "job_selections" USING btree ("job_id");
--> statement-breakpoint
CREATE INDEX "job_selections_idea_idx" ON "job_selections" USING btree ("idea_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "job_artifacts_job_stage_uq" ON "job_artifacts" USING btree ("job_id","stage");
--> statement-breakpoint
CREATE INDEX "job_events_job_idx" ON "job_events" USING btree ("job_id");
--> statement-breakpoint
CREATE INDEX "job_events_trace_idx" ON "job_events" USING btree ("trace_id");
--> statement-breakpoint
CREATE INDEX "job_events_created_idx" ON "job_events" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX "job_events_event_idx" ON "job_events" USING btree ("event");
--> statement-breakpoint
CREATE INDEX "ai_exchanges_job_idx" ON "ai_exchanges" USING btree ("job_id");
--> statement-breakpoint
CREATE INDEX "queue_outbox_pending_idx" ON "queue_outbox" USING btree ("dispatched_at");
--> statement-breakpoint

-- Статусы job строго из TZ.
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_status_check" CHECK ("status" IN ('queued', 'processing', 'awaiting_selection', 'succeeded', 'failed'));
--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_role_check" CHECK ("role" IN ('owner', 'author'));
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_trace_id_uuid" UNIQUE ("id", "trace_id");
--> statement-breakpoint

-- Снимок конфигурации job неизменяем (TZ FR-S1-10/FR-S1-09). Производные поля
-- (status, error_*, usage, timing-поля) обновлять можно.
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
		OR NEW.prompt_versions IS DISTINCT FROM OLD.prompt_versions
		OR NEW.model IS DISTINCT FROM OLD.model
		OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
		RAISE EXCEPTION 'job snapshot is immutable' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "jobs_snapshot_immutable_trigger" BEFORE UPDATE ON "jobs" FOR EACH ROW EXECUTE FUNCTION "jobs_snapshot_immutable"();
--> statement-breakpoint

-- JOB_SELECTION append-only: запись выбора не обновляется и не удаляется.
CREATE OR REPLACE FUNCTION "job_selections_append_only"() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'job_selections is append-only' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "job_selections_append_only_trigger" BEFORE UPDATE OR DELETE ON "job_selections" FOR EACH ROW EXECUTE FUNCTION "job_selections_append_only"();
--> statement-breakpoint

-- Версии промптов неизменяемы (TZ §7).
CREATE OR REPLACE FUNCTION "prompt_versions_immutable"() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'prompt_versions are immutable' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "prompt_versions_immutable_trigger" BEFORE UPDATE OR DELETE ON "prompt_versions" FOR EACH ROW EXECUTE FUNCTION "prompt_versions_immutable"();
