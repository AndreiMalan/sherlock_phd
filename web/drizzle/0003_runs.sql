CREATE TABLE "papers" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"doi" text,
	"title" text NOT NULL,
	"data" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "papers_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "run_papers" (
	"run_id" text NOT NULL,
	"paper_id" integer NOT NULL,
	"theme" text NOT NULL,
	"set_aside_reason" text,
	"keyword_score" integer DEFAULT 0 NOT NULL,
	"query_hits" integer DEFAULT 0 NOT NULL,
	"screened" boolean DEFAULT false NOT NULL,
	"relevance" integer,
	"reason" text,
	"journal" jsonb,
	"score" jsonb,
	"total" real,
	"rank" integer,
	CONSTRAINT "run_papers_run_id_paper_id_pk" PRIMARY KEY("run_id","paper_id")
);
--> statement-breakpoint
CREATE TABLE "run_queries" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"theme" text NOT NULL,
	"source" text NOT NULL,
	"query" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"hits" jsonb,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" text PRIMARY KEY NOT NULL,
	"themes" jsonb NOT NULL,
	"focus" text,
	"from_year" integer NOT NULL,
	"to_year" integer NOT NULL,
	"top_n" integer NOT NULL,
	"status" text NOT NULL,
	"step" text NOT NULL,
	"progress" jsonb DEFAULT '{"done":0,"total":0}'::jsonb NOT NULL,
	"message" text,
	"stop_requested" boolean DEFAULT false NOT NULL,
	"profiles" jsonb NOT NULL,
	"stats" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"estimate_usd" real NOT NULL,
	"heartbeat_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "run_papers" ADD CONSTRAINT "run_papers_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_papers" ADD CONSTRAINT "run_papers_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_queries" ADD CONSTRAINT "run_queries_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "run_papers_rank_idx" ON "run_papers" USING btree ("run_id","rank");--> statement-breakpoint
CREATE INDEX "run_queries_run_idx" ON "run_queries" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "runs_created_idx" ON "runs" USING btree ("created_at");