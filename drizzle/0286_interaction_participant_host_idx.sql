-- ee:no-transaction
-- The interaction ledger by domain (CRM, coreApi 1.6.0: interactionsOf(ctx).summaryOf, interactions.summary by key):
-- a participant's host, reversed, so "this domain or one of its subdomains" is one index range
-- (src/lib/server/interactions/store.ts summarizeKeys). Expand only: a new index, built without
-- blocking the ledger's writes.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "interaction_participant_rhost_idx" ON "interaction_participant" (reverse(split_part("address", '@', 2)) text_pattern_ops);
