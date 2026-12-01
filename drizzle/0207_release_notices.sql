CREATE TABLE IF NOT EXISTS "release_notices" (
	"release" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"noticed_at" timestamp with time zone DEFAULT now() NOT NULL
);
