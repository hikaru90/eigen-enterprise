-- ee:no-transaction
-- A reply's cost is read live by its trace (activity_call_log.group_id).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "activity_call_log_group_idx" ON "activity_call_log" ("group_id") WHERE "group_id" IS NOT NULL;
-- … and polls the work its trace still has open (trace-cost.ts traceWorkPending).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "thought_cause_trace_idx" ON "thought" ("cause_trace_id") WHERE "cause_trace_id" IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS "brain_item_cause_trace_idx" ON "brain_item" ("cause_trace_id") WHERE "cause_trace_id" IS NOT NULL;
