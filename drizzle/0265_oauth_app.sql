-- Settings → Sign-in apps: the company's Google / Microsoft OAuth client, pasted by an admin in the UI
-- (settings.oauth_app_set) instead of only `ee secret set os` on the server. The client secret is sealed
-- with a key derived from TENANT_MASTER_KEY (src/lib/server/oauth/seal.ts appSeal). Company-level, no
-- RLS: the admin tools decide. Only adds.
CREATE TABLE IF NOT EXISTS "oauth_app" (
	"provider" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"client_secret_sealed" text NOT NULL,
	"tenant" text,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
