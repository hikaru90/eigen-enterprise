-- Prepaid eigenInference credit (owner, 2026-12-08): the hosting's last statement of what is paid and used
-- (src/lib/server/ai-credit). NULL = none yet: no AI on a hosted plan, no meaning on a self-hosted server.
ALTER TABLE "company_ai" ADD COLUMN IF NOT EXISTS "credit_statement" jsonb;
