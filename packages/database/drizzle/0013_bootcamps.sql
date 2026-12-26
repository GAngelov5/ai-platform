CREATE TABLE "bootcamps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" text NOT NULL,
	"principal_id" text NOT NULL,
	"name" text NOT NULL,
	"language" text NOT NULL,
	"current_question" text DEFAULT 'prep' NOT NULL,
	"status" text DEFAULT 'interview' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"preparation" jsonb,
	"answers" jsonb,
	"follow_ups" jsonb,
	"map" jsonb,
	"plan" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "bootcamps_owner_idx" ON "bootcamps" USING btree ("customer_id","principal_id","created_at");