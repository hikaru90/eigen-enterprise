-- One-click Connect via the makers' sign-in relay (plan/phase-connect-relay.md §4): a grant remembers
-- the way it was signed in (own = the company's own Google / Microsoft app, relay = the makers' relay),
-- so its refresh goes the same way and never the other. Sign-ins in flight say which callback may
-- finish them. Existing rows are 'own'. Only adds.
ALTER TABLE "oauth_grants" ADD COLUMN IF NOT EXISTS "via" text DEFAULT 'own' NOT NULL;
--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD CONSTRAINT "oauth_grants_via_check" CHECK ("via" in ('own', 'relay'));
--> statement-breakpoint
ALTER TABLE "oauth_states" ADD COLUMN IF NOT EXISTS "via" text DEFAULT 'own' NOT NULL;
--> statement-breakpoint
ALTER TABLE "oauth_states" ADD CONSTRAINT "oauth_states_via_check" CHECK ("via" in ('own', 'relay'));
