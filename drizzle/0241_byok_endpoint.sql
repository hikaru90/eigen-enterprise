-- ee:contract
-- Bring your own key is one endpoint + key (Settings → AI → Advanced), not a provider list.
-- Each account's saved OpenRouter key (else its EUrouter key) becomes its 'endpoint' row, and an
-- account that ran on either now runs on the endpoint (with no saved row: the environment's
-- LLM_BASE_URL + LLM_API_KEY, as before). The endpoint routes by the model pool's
-- ids for every slot; EUrouter routing rules are gone. The old rows stay until a later contract.
-- Contract: the previous release does not know the 'endpoint' provider, so this moves the
-- downgrade floor.
INSERT INTO "llm_provider_config" (
  "user_id", "provider", "base_url", "api_key", "api_key_encrypted", "auth_type",
  "oauth_access_encrypted", "oauth_refresh_encrypted", "oauth_expires_at", "oauth_meta",
  "model_chat", "model_embedding", "updated_at"
)
SELECT DISTINCT ON ("user_id")
  "user_id", 'endpoint', "base_url", "api_key", "api_key_encrypted", "auth_type",
  "oauth_access_encrypted", "oauth_refresh_encrypted", "oauth_expires_at", "oauth_meta",
  "model_chat", "model_embedding", now()
FROM "llm_provider_config"
WHERE "provider" IN ('openrouter', 'eurouter')
ORDER BY "user_id", ("provider" = 'openrouter') DESC
ON CONFLICT ("user_id", "provider") DO NOTHING;
--> statement-breakpoint
UPDATE "llm_active_provider"
SET "provider" = 'endpoint', "updated_at" = now()
WHERE "provider" IN ('openrouter', 'eurouter');
--> statement-breakpoint
ALTER TABLE "llm_active_provider" ALTER COLUMN "provider" SET DEFAULT 'endpoint';
