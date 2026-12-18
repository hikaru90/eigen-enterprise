-- Make a wish 1.3.0 under eigenEnterprise 0.6.6–0.6.8 read the company name with getDb() from the
-- job-queue tick, outside any request, where getDb() throws (fixed in 0.6.8, 866f6de8). The share pass
-- caught that throw as "The payload broke the contract: …" and marked the wish failed — a state that is
-- never retried — so wishes written in that window never reach eigenEnterprise Cloud. Put exactly those
-- rows back in the queue once: scrubbed when their English summary is kept, pending otherwise.
-- Wishes of the demo company (its made-up teammates and demo visitors, all @northwind-studio.example)
-- stay as they are: they are examples, never something for the makers.
-- Data only (no schema change). public.contribute_outbox / public.contributions are the tables, or the
-- views over mod_contribute once the module adopted them (both take this UPDATE).
UPDATE "contribute_outbox" AS o
SET "state" = CASE WHEN o."summary" IS NOT NULL AND o."language" IS NOT NULL THEN 'scrubbed' ELSE 'pending' END,
    "attempts" = 0,
    "next_attempt_at" = now(),
    "last_error" = NULL,
    "updated_at" = now()
WHERE o."state" = 'failed'
  AND o."last_error" LIKE 'The payload broke the contract: getDb() was called outside an active request%'
  AND NOT EXISTS (
    SELECT 1 FROM "contributions" c JOIN "user" u ON u."id" = c."author_id"
    WHERE c."id" = o."contribution_id" AND lower(u."email") LIKE '%@northwind-studio.example'
  );
