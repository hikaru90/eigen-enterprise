-- A hosted server's updates install by themselves (src/lib/server/updates/release-notice.ts): the notice says when.
-- installs_at: when the hosting installs the release; null = a self-hosted server's notice (the owner installs it).
-- withdrawn_at: the notice no longer holds (the hosting took the plan back, or the server changed hands); null = open.
ALTER TABLE "release_notices" ADD COLUMN IF NOT EXISTS "installs_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "release_notices" ADD COLUMN IF NOT EXISTS "withdrawn_at" timestamp with time zone;
--> statement-breakpoint
-- Whether that version was a published release: a server that installs builds from a folder only moves its version
-- number along, so it was not "updated to" that release (src/lib/server/updates/upgrade-notice.ts).
ALTER TABLE "upgrade_notices" ADD COLUMN IF NOT EXISTS "installed_release" boolean NOT NULL DEFAULT true;
