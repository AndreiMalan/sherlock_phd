CREATE TABLE "analyses" (
	"paper_id" integer PRIMARY KEY NOT NULL,
	"basis" text NOT NULL,
	"fulltext_sha" text,
	"analysis" jsonb NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "analyses" ADD CONSTRAINT "analyses_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;