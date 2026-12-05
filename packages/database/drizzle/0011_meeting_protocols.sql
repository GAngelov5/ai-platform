ALTER TABLE "meeting_captures" ADD COLUMN "details" jsonb;--> statement-breakpoint
ALTER TABLE "meeting_captures" ADD COLUMN "speaker_names" jsonb;--> statement-breakpoint
ALTER TABLE "meeting_captures" ADD COLUMN "protocol" jsonb;--> statement-breakpoint
ALTER TABLE "meeting_captures" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "meeting_captures" ADD COLUMN "approved_by" text;--> statement-breakpoint
ALTER TABLE "meeting_captures" ADD COLUMN "recording_file" text;--> statement-breakpoint
ALTER TABLE "meeting_captures" ADD COLUMN "duration_seconds" double precision;--> statement-breakpoint
UPDATE "meeting_captures" SET "summary_status" = 'none', "summary_error" = NULL WHERE "protocol" IS NULL AND "summary_status" <> 'pending';
