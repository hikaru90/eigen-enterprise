CREATE TABLE IF NOT EXISTS "kernel_official_modules" (
	"id" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"previous_version" text,
	"installed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"installed_by" text
);
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS drizzle;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS drizzle.__ee_module_migrations (
	"module_id" text NOT NULL,
	"tag" text NOT NULL,
	"hash" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "__ee_module_migrations_pk" PRIMARY KEY ("module_id", "tag")
);
