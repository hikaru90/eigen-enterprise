-- Google models left the model pool (owner, 2026-12-07). A stored pick of one would be refused by
-- the gateway: AI co-workers go to the pool's recommended chat model, the company slot to null (= the pool's pick).
UPDATE "coworker_profile" SET "model_id" = '~deepseek/deepseek-flash-latest' WHERE "model_id" LIKE 'google/%';
--> statement-breakpoint
UPDATE "company_ai" SET "chat_model" = NULL WHERE "chat_model" LIKE 'google/%';
