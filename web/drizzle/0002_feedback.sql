CREATE TABLE "feedback" (
	"id" serial PRIMARY KEY NOT NULL,
	"theme" text NOT NULL,
	"paper_key" text NOT NULL,
	"title" text NOT NULL,
	"abstract" text,
	"vote" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "feedback_theme_paper_idx" ON "feedback" USING btree ("theme","paper_key");