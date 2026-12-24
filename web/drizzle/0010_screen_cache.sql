CREATE TABLE "screen_cache" (
	"context_hash" text NOT NULL,
	"paper_id" integer NOT NULL,
	"input_hash" text NOT NULL,
	"relevance" smallint NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "screen_cache_context_hash_paper_id_pk" PRIMARY KEY("context_hash","paper_id")
);
--> statement-breakpoint
ALTER TABLE "screen_cache" ADD CONSTRAINT "screen_cache_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;