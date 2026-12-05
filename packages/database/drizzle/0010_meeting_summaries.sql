ALTER TABLE "meeting_captures" ADD COLUMN "transcript" jsonb;--> statement-breakpoint
ALTER TABLE "meeting_captures" ADD COLUMN "summary_status" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_captures" ADD COLUMN "summary" jsonb;--> statement-breakpoint
ALTER TABLE "meeting_captures" ADD COLUMN "summary_error" text;