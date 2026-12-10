-- A Memory document is a Markdown file in Drive, and Drive reports it to the company brain as that
-- file (modules/drive/brain-report.ts). Memory reported it a second time (`memory`/`document`) until
-- 2026-12-10, so every document reached the graph and the wiki twice. Memory now reports no document;
-- this withdraws the ones it reported, exactly as a delete report does (src/lib/server/brain/intake/
-- store.ts applyReport): the next version, deleted, emptied, and queued for both compilers so they
-- remove what they built from it. Drive's copy of each document stays.
UPDATE "brain_item"
SET "version" = "version" + 1, "deleted_at" = now(), "title" = '', "text" = '', "entity_hints" = NULL, "updated_at" = now()
WHERE "source_module" = 'memory' AND "source_kind" = 'document' AND "deleted_at" IS NULL;
--> statement-breakpoint
INSERT INTO "brain_item_consumer_state" ("item_id", "consumer", "status")
SELECT i."id", c."consumer", 'pending'
FROM "brain_item" i CROSS JOIN (VALUES ('graph'), ('wiki')) AS c("consumer")
WHERE i."source_module" = 'memory' AND i."source_kind" = 'document' AND i."deleted_at" IS NOT NULL
ON CONFLICT ("item_id", "consumer") DO UPDATE
SET "status" = 'pending', "error" = NULL, "attempts" = 0, "updated_at" = now(), "claimed_until" = NULL;
