-- The platform releases this server has run, as each one first booted (src/lib/server/updates/upgrade-notice.ts):
-- one row per version, so an upgrade done behind the scenes is told to the company exactly once — a push to the
-- owner and admins and a bell item for everyone, with what changed (src/lib/changelog.ts). previous_version is
-- the version it replaced (null on the first boot of a fresh install, or the first boot after this migration).
-- Company-level (no RLS), like release_notices: only the bell and the whats-new read use it.
CREATE TABLE IF NOT EXISTS "upgrade_notices" (
	"version" text PRIMARY KEY NOT NULL,
	"previous_version" text,
	"announced" boolean NOT NULL,
	"noticed_at" timestamp with time zone DEFAULT now() NOT NULL
);
