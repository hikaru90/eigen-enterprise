import { env as kitEnv } from '$env/dynamic/private'

/**
 * Optional private env keys referenced in code but not always present in `.env`
 * when `svelte-kit sync` generates `$env/dynamic/private` types.
 */
export type ExtendedPrivateEnv = typeof kitEnv & {
  BILLING_BYOK_UI_ENABLED?: string
  CAPTURE_ENRICH_CONCURRENCY?: string
  COMPANY_DATA_DIR?: string
  COMPANY_KEYS_DIR?: string
  CONSOLIDATION_CRON_TZ?: string
  /** The central Contribute board's origin (plan/contribute-phone-home.md §5); unset = not configured, nothing shared. */
  CONTRIBUTE_HUB_URL?: string
  /** The sign-in relay's origin (plan/phase-connect-relay.md, rendered by ee); unset = no relay configured. */
  CONNECT_RELAY_URL?: string
  DB_POOL_MAX?: string
  EE_CLAIM_TOKEN_HASH?: string
  EE_STATE_DIR?: string
  EE_CLAIM_EXPIRES_AT?: string
  /** `ee owner-link`: the one-hour owner sign-in link (hash + expiry only). */
  EE_OWNER_LINK_HASH?: string
  EE_OWNER_LINK_EXPIRES_AT?: string
  EE_WORKLOAD?: string
  ERPNEXT_API_KEY?: string
  ERPNEXT_API_SECRET?: string
  ERPNEXT_BASE_URL?: string
  ERPNEXT_COMPANY?: string
  ERPNEXT_DEBIT_TO?: string
  ERPNEXT_ITEM_CODE?: string
  ERPNEXT_TAXES_TEMPLATE?: string
  EVAL_ENRICHMENT_KICK_CONCURRENCY?: string
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  /** The fine-grained-token GitHub client's API root and tarball redirect origin; unset = the real GitHub (test seam for the e2e mock). */
  GITHUB_TOKEN_API_BASE_URL?: string
  GITHUB_CODELOAD_BASE_URL?: string
  GRAPH_SCALE_QUIET?: string
  GRAPH_SCALE_SPEND?: string
  LLM_MODEL_CHAT?: string
  MAIL_TRANSPORT?: string
  MAIL_TRANSPORT_FAKE_IN_PRODUCTION?: string
  LLM_MODEL_EMBEDDING?: string
  LLM_ORCHESTRATION_CONCURRENCY?: string
  LLM_REQUEST_TIMEOUT_MS?: string
  LLM_SERIAL_REQUESTS?: string
  MODELS_DEV_CATALOG_URL?: string
  /** The module hub's origin (plan/phase-upgrades-u2.md §5, rendered by ee); unset = "module hub not configured", nothing is published. */
  MODULE_HUB_URL?: string
  /** On the hub box only: the module receipt key, base64 DER PKCS#8 Ed25519 (an ee secret; §6.3). */
  MODULE_HUB_SIGNING_KEY?: string
  OAUTH_ANTHROPIC_API_BASE_URL?: string
  OAUTH_ANTHROPIC_AUTHORIZE_URL?: string
  OAUTH_ANTHROPIC_TOKEN_URL?: string
  OAUTH_GITHUB_API_BASE_URL?: string
  OAUTH_GITHUB_BASE_URL?: string
  OAUTH_OPENAI_AUTH_BASE_URL?: string
  OAUTH_OPENAI_CODEX_BASE_URL?: string
  PASSKEY_ORIGIN?: string
  /** The platform AI from hosting (ee sets all four from the fleet's platformAi; llm/platform-ai.ts). */
  PLATFORM_LLM_BASE_URL?: string
  PLATFORM_LLM_API_KEY?: string
  PLATFORM_LLM_MODEL_CHAT?: string
  PLATFORM_LLM_MODEL_EMBEDDING?: string
  /** Who serves it: openrouter | opper; absent = openrouter (fleet protocol v1). */
  PLATFORM_LLM_PROVIDER?: string
  /** The box's usage tag at the provider (fleet platformAi.usageTag); optional (llm/platform-ai.ts). */
  PLATFORM_LLM_USAGE_TAG?: string
  /** The hosting's Linkup key for web.search on eigenInference (fleet platformAi.searchLinkupApiKey); absent = none. */
  PLATFORM_SEARCH_LINKUP_API_KEY?: string
  /** How the hosting invoices eigenInference (fleet desired.aiUsage); all three or none (ai-usage/billing-env.ts). */
  EE_AI_BILLING_MARKUP?: string
  EE_AI_BILLING_USD_TO_EUR?: string
  EE_AI_BILLING_RATE_DAY?: string
  FEEDBACK_INBOX_EMAIL?: string
  NODE_ENV?: string
  PAYPAL_CLIENT_SECRET?: string
  PAYPAL_URL?: string
  PAYPAL_USE_LIVE_SDK?: string
  PAYPAL_WEB_SDK_URL?: string
  TEMPORAL_ANCHOR_TZ?: string
}

export const env: ExtendedPrivateEnv = kitEnv
