CREATE TABLE "fulltexts" (
	"paper_id" integer PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"path" text NOT NULL,
	"sha256" text NOT NULL,
	"page_count" integer NOT NULL,
	"chars" integer NOT NULL,
	"pages" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "unmatched_pdfs" (
	"sha256" text PRIMARY KEY NOT NULL,
	"path" text NOT NULL,
	"first_text" text NOT NULL,
	"problem" text,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fulltexts" ADD CONSTRAINT "fulltexts_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;