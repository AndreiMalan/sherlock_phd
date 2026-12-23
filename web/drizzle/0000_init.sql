CREATE TABLE "journals" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"issn" text,
	"eissn" text,
	"edition" text,
	"wos_category" text,
	"fsega_category" text,
	"ais" real,
	"ais_quartile" text,
	"ais_rank" text,
	"jif" real,
	"jif_quartile" text,
	"publisher" text,
	"abdc_rating" text,
	"cab_grade" text
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" text,
	"agent" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" real NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "journals_issn_idx" ON "journals" USING btree ("issn");--> statement-breakpoint
CREATE INDEX "journals_eissn_idx" ON "journals" USING btree ("eissn");--> statement-breakpoint
CREATE INDEX "usage_created_idx" ON "usage_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "usage_run_idx" ON "usage_events" USING btree ("run_id");