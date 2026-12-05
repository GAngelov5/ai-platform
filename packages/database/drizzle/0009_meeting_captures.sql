CREATE TABLE "meeting_captures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" text NOT NULL,
	"principal_id" text NOT NULL,
	"platform" text NOT NULL,
	"native_meeting_id" text NOT NULL,
	"vexa_meeting_id" text,
	"meeting_link" text NOT NULL,
	"language" text NOT NULL,
	"bot_name" text NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "meeting_captures_owner_idx" ON "meeting_captures" USING btree ("customer_id","principal_id","created_at");