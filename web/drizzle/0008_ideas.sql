CREATE TABLE "gaps" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"theme" text NOT NULL,
	"position" integer NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ideas" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"theme" text NOT NULL,
	"position" integer NOT NULL,
	"status" text NOT NULL,
	"round" integer DEFAULT 0 NOT NULL,
	"pending" text,
	"score" real,
	"data" jsonb NOT NULL,
	"vote" smallint DEFAULT 0 NOT NULL,
	"saved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gaps" ADD CONSTRAINT "gaps_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ideas" ADD CONSTRAINT "ideas_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gaps_run_idx" ON "gaps" USING btree ("run_id","theme");--> statement-breakpoint
CREATE INDEX "ideas_run_idx" ON "ideas" USING btree ("run_id","theme");--> statement-breakpoint
CREATE INDEX "ideas_score_idx" ON "ideas" USING btree ("status","score");