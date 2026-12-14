import type { BrainConsumer, BrainPassRecord, BrainPassStop, BrainProcessResult, BrainQueueItem } from './types'
import { backgroundPoolMax } from '$lib/server/db/pool-config'
import { isLlmDailyCapError, isLlmHttpError, isLlmTimeoutError } from '$lib/server/llm/errors'
import { brainErrorMessage } from '../error-message'
import { underItemCause } from './cause'

/**
 * One compiler pass over the intake (round 6 X7, owner: "faster, with a cap"): claims up to `limit`
 * items (a lease, store.ts claimItemsFor: no item twice, also across processes) and runs them
 * `concurrency` at a time. It stops starting new items, cleanly, when
 *
 * - the AI budget cap is reached: the payer's daily cap (the gateway's LlmDailyCapError) or the
 *   pass's own spend / model-call cap → `budget`;
 * - the provider answers rate-limited (HTTP 429) → `rate_limited`;
 * - an item fails for any other reason → `failure` (that item is marked failed; a broken provider
 *   costs one failure per pass, not the whole queue). Only a transient failure is tried again
 *   (isTransientFailure); any other ends the item's attempts until its next version.
 *
 * Items already running finish. The item that hit the cap or the rate limit and every item not yet
 * started are released unmarked: they stay queued for the next pass, their attempts untouched.
 * Each pass is recorded (brain.intake_status reports the pace and the last early stop).
 */

export type IntakePassDeps = {
  claim(limit: number): Promise<BrainQueueItem[]>
  /** Compiles one item; throws on failure. `costUsd` / `calls` count against the pass's caps. */
  process(item: BrainQueueItem): Promise<{ costUsd?: number; calls?: number }>
  mark(item: BrainQueueItem, result: BrainProcessResult): Promise<boolean>
  release(itemIds: readonly string[]): Promise<void>
  record(pass: BrainPassRecord): Promise<void>
}

export type IntakePassOptions = {
  consumer: BrainConsumer
  concurrency: number
  limit: number
  spendCapUsd?: number
  maxCalls?: number
}

export type IntakePassResult = Omit<BrainPassRecord, 'consumer' | 'startedAt' | 'finishedAt'> & { spentUsd: number; calls: number }

/** Why an error stops the pass without failing its item, or null for an ordinary failure. Typed errors only, never message text. */
export function passStopOf(err: unknown): Exclude<BrainPassStop, 'failure'> | null {
  if (isLlmDailyCapError(err)) return 'budget'
  for (let e: unknown = err, guard = 0; e && guard < 8; guard += 1) {
    if (isLlmHttpError(e) && e.status === 429) return 'rate_limited'
    e = typeof e === 'object' && 'cause' in e ? (e as { cause?: unknown }).cause : undefined
  }
  return null
}

/**
 * Whether trying the same item version again can succeed: only a transient transport failure (the
 * provider's 5xx or 408, a timeout), found by type along the cause chain, never by message text.
 * Everything else (a model reply that failed validation or ran out of budget, a bug) would fail the
 * same way and be paid for again.
 */
export function isTransientFailure(err: unknown): boolean {
  if (isLlmTimeoutError(err)) return true
  for (let e: unknown = err, guard = 0; e && guard < 8; guard += 1) {
    if (isLlmHttpError(e) && (e.status >= 500 || e.status === 408)) return true
    e = typeof e === 'object' && 'cause' in e ? (e as { cause?: unknown }).cause : undefined
  }
  return false
}

export async function runIntakePass(deps: IntakePassDeps, opts: IntakePassOptions): Promise<IntakePassResult> {
  const startedAt = new Date()
  const items = await deps.claim(opts.limit)
  const r: IntakePassResult = { claimed: items.length, processed: 0, failed: 0, released: 0, concurrency: opts.concurrency, stoppedBy: null, spentUsd: 0, calls: 0 }
  const toRelease: string[] = []
  let next = 0
  const stop = (why: BrainPassStop) => {
    r.stoppedBy ??= why
  }
  const capped = () =>
    (opts.spendCapUsd !== undefined && r.spentUsd >= opts.spendCapUsd) || (opts.maxCalls !== undefined && r.calls >= opts.maxCalls)

  const worker = async () => {
    for (;;) {
      if (next >= items.length) return
      if (r.stoppedBy === null && capped()) stop('budget')
      if (r.stoppedBy !== null) {
        // Not started: back to the queue.
        while (next < items.length) toRelease.push(items[next++]!.id)
        return
      }
      const item = items[next++]!
      let outcome: { costUsd?: number; calls?: number }
      try {
        // Under the item's cause: the reply whose change reported it pays for its compile (./cause.ts).
        outcome = await underItemCause(item, () => deps.process(item))
      } catch (err) {
        const why = passStopOf(err)
        if (why) {
          console.warn(`[brain-${opts.consumer}] pass stopped: ${why}`, { item: label(item), message: brainErrorMessage(err) })
          toRelease.push(item.id)
          stop(why)
          continue
        }
        r.failed += 1
        const message = brainErrorMessage(err)
        const retry = isTransientFailure(err)
        console.error(`[brain-${opts.consumer}] compile failed`, { item: label(item), message, retry })
        stop('failure')
        await deps.mark(item, { ok: false, error: message, retry })
        continue
      }
      r.spentUsd += outcome.costUsd ?? 0
      r.calls += outcome.calls ?? 0
      r.processed += 1
      await deps.mark(item, { ok: true })
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency, items.length || 1)) }, worker))
  } finally {
    // Also when a mark threw: whatever was not finished goes back now, not after the lease.
    while (next < items.length) toRelease.push(items[next++]!.id)
    r.released = toRelease.length
    await deps.release(toRelease)
  }
  if (r.stoppedBy === null && capped() && r.claimed > r.processed + r.failed) stop('budget')
  await deps.record({ consumer: opts.consumer, startedAt, finishedAt: new Date(), claimed: r.claimed, processed: r.processed, failed: r.failed, released: r.released, concurrency: r.concurrency, stoppedBy: r.stoppedBy })
  return r
}

function label(item: BrainQueueItem): string {
  return `${item.sourceModule}/${item.sourceKind}/${item.sourceId}@${item.version}`
}

type Env = Record<string, string | undefined>

function positiveInt(env: Env, key: string, whenUnset: number): number {
  const raw = env[key] ?? ''
  if (!raw.trim()) return whenUnset
  const parsed = Number(raw.trim())
  if (!Number.isFinite(parsed) || parsed < 1 || !Number.isInteger(parsed)) throw new Error(`${key} must be a positive integer, got: ${raw}`)
  return parsed
}

/** Items a graph pass compiles at once (`BRAIN_INTAKE_CONCURRENCY`, default 4). */
export const BRAIN_INTAKE_CONCURRENCY = 4
/** Items one pass claims (`BRAIN_INTAKE_ITEMS_PER_PASS`, default 40). */
export const BRAIN_INTAKE_ITEMS_PER_PASS = 40

/**
 * How many items a pass runs at once. Each worker holds one background connection across each model
 * call (withDbUser reserves it for the payer's RLS session), so the value must stay below
 * DB_BACKGROUND_POOL_MAX, leaving the rest of background work a connection. Throws otherwise.
 */
export function brainIntakeConcurrency(env: Env = process.env): number {
  const n = positiveInt(env, 'BRAIN_INTAKE_CONCURRENCY', BRAIN_INTAKE_CONCURRENCY)
  const pool = backgroundPoolMax(env)
  if (n >= pool) throw new Error(`BRAIN_INTAKE_CONCURRENCY (${n}) must be below DB_BACKGROUND_POOL_MAX (${pool}): each brain worker holds a background connection across its model calls.`)
  return n
}

export function brainItemsPerPass(env: Env = process.env): number {
  return positiveInt(env, 'BRAIN_INTAKE_ITEMS_PER_PASS', BRAIN_INTAKE_ITEMS_PER_PASS)
}
