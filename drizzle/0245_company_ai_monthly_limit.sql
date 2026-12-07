-- The company's monthly eigenInference limit in EUR (owner, 2026-12-07): NULL = no limit. Counted
-- per UTC calendar month from activity_call_log.base_cost_usd of provider 'platform', as invoiced
-- (markup and USD→EUR rate, EE_AI_BILLING_*). Set through settings.ai_monthly_limit_set.
ALTER TABLE "company_ai" ADD COLUMN IF NOT EXISTS "monthly_limit_eur" numeric(12, 2);
--> statement-breakpoint
ALTER TABLE "company_ai" DROP CONSTRAINT IF EXISTS "company_ai_monthly_limit_positive";
--> statement-breakpoint
ALTER TABLE "company_ai" ADD CONSTRAINT "company_ai_monthly_limit_positive" CHECK ("monthly_limit_eur" IS NULL OR "monthly_limit_eur" > 0);
