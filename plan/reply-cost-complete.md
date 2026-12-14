# A reply's cost is complete (owner, 2026-12-14)

Owner: "If you write down how much something costs, it has to include the background work also" — and
every tool must be disclosed. Before: the chat line summed only the reply trace's rows, read once right
after the answer (USD), missing tools that start their own trace, all background work, and mixing up
concurrent conversations (one process-wide durable scheduler).

## Model
- Every cost-log row carries its **cause** (`group_id` = the reply's trace) and the **tool** that made it
  (`activity_call_log.tool`, outermost registry tool; `ee` resolves to the real command) — 0280/0281.
- The trace is carried **explicitly**, never left to ambient async context: per-conversation trace in the
  durable scheduler; thought tools keep the caller's trace; module tools carry it over eem; queued jobs
  carry `payload.causeTraceId` and drain under it; `thought.cause_trace_id` / `brain_item.cause_trace_id`
  make enrichment and graph/wiki passes run per item under their cause; title (`assistant.title`) and
  compaction (`assistant.compaction`) run under the turn that triggered them.
- One call over several items (embedding batches) is **split by each item's token share** into one row per
  cause — never guessed.
- The reply's cost is **read live from the log** (not frozen): total in the overview's currency
  (invoiced € on the hosted plan), parts = answer · each tool · background by task, `settled:false`
  ("so far") while work is still open (in-process `trackTraceWork`, queued jobs, unenriched thoughts,
  pending brain items with that cause).
- Work no reply caused (overnight consolidation, patterns digest, scheduled reconciles) stays out of
  replies and shows only in the overview.
- A cost the reply caused shows on it even when someone else pays it (company owner for brain intake).
