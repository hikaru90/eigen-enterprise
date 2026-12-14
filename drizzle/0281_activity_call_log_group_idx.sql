-- ee:no-transaction
-- A reply's cost is read live by its trace (activity_call_log.group_id).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "activity_call_log_group_idx" ON "activity_call_log" ("group_id") WHERE "group_id" IS NOT NULL;
