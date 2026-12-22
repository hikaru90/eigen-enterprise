-- OpenAI's chat model (served by Microsoft Azure) left the model pool: every US provider is out (owner,
-- 2026-12-22). A stored pick of it would be refused by the gateway: AI co-workers go to the pool's
-- recommended chat model, the company slot to null (= the pool's pick). Data only, like 0246.
UPDATE "coworker_profile" SET "model_id" = '~deepseek/deepseek-flash-latest' WHERE "model_id" LIKE 'openai/%';
--> statement-breakpoint
UPDATE "company_ai" SET "chat_model" = NULL WHERE "chat_model" LIKE 'openai/%';
