CREATE TABLE "radar_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"source" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"published_at" timestamp with time zone,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"snippet" text DEFAULT '' NOT NULL,
	"analysis" jsonb,
	"score" real,
	"analysed_at" timestamp with time zone,
	CONSTRAINT "radar_items_url_unique" UNIQUE("url")
);
--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "kind" text DEFAULT 'run' NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "since" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "radar_score_idx" ON "radar_items" USING btree ("score");--> statement-breakpoint
CREATE INDEX "radar_seen_idx" ON "radar_items" USING btree ("first_seen_at");