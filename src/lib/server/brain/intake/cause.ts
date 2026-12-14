import { isUuidV4 } from '$lib/random-uuid'
import { getCurrentTraceGroupId, trackTraceWork } from '$lib/server/activity/trace-context'

/**
 * Which reply's cost a brain item's background work belongs to (plan/reply-cost-complete.md):
 *
 * - a report sent while a trace is current (a chat tool that wrote a website page, a wiki correction,
 *   a backfill a reply asked for) records that trace on the item (brain_item.cause_trace_id, latest
 *   change wins — store.ts ingestReport); a report from a tick (the Memory project and module
 *   reconciles) carries none;
 * - each per-item pass (brain.meta_level, the graph and the wiki compile) runs under the item's
 *   cause and counts as that trace's open work while it runs; an item with no cause runs as before,
 *   on the brain lane outside any trace (../lane.ts): its cost belongs to no reply.
 */

/** The current trace as a cause, or null. Only a UUID v4 can be one: the cost log keeps no other group id (log-call.ts). */
export function currentBrainCause(): string | null {
  const groupId = getCurrentTraceGroupId()?.trim()
  return groupId && isUuidV4(groupId) ? groupId : null
}

/** Runs one item's work under its cause (and as the cause's open work); without a cause it just runs. */
export function underItemCause<T>(item: { causeTraceId?: string | null }, work: () => Promise<T>): Promise<T> {
  return item.causeTraceId ? trackTraceWork(item.causeTraceId, work) : work()
}
