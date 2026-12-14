-- What a model call was caused by: the agent-visible tool that made it (activity_call_log.tool),
-- and on queued background items the reply trace that caused them (thought / brain_item.cause_trace_id),
-- so a reply's cost includes its tools and the background work it set off.
ALTER TABLE "activity_call_log" ADD COLUMN IF NOT EXISTS "tool" text;
ALTER TABLE "thought" ADD COLUMN IF NOT EXISTS "cause_trace_id" uuid;
ALTER TABLE "brain_item" ADD COLUMN IF NOT EXISTS "cause_trace_id" uuid;
