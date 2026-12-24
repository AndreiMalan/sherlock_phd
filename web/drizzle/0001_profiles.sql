CREATE TABLE "theme_profiles" (
	"theme" text PRIMARY KEY NOT NULL,
	"base" jsonb NOT NULL,
	"overrides" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source" text NOT NULL,
	"built_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
