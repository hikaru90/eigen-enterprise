-- The most one answer of the company brain may cost (owner, 2026-12-15: nobody should fear that
-- a question runs off and costs tens of cents). In the currency the AI usage overview shows: the
-- invoiced EUR where this server invoices eigenInference (EE_AI_BILLING_*), else the USD the
-- gateway logged. Once a question's trace reached it, the brain's next model step is its last
-- (src/lib/server/agent/question-budget.ts). Set through settings.ai_reply_budget_set.
ALTER TABLE "company_ai" ADD COLUMN IF NOT EXISTS "reply_budget" numeric(12, 2) DEFAULT 0.05 NOT NULL;
--> statement-breakpoint
ALTER TABLE "company_ai" DROP CONSTRAINT IF EXISTS "company_ai_reply_budget_positive";
--> statement-breakpoint
ALTER TABLE "company_ai" ADD CONSTRAINT "company_ai_reply_budget_positive" CHECK ("reply_budget" > 0);
