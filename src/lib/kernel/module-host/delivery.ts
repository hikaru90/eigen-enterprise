import type { KernelEvent } from '../events'
import type { EventCursor } from './types'

/**
 * The cursor arithmetic of at-least-once event delivery (plan/phase-upgrades-u2.md §4.4), shared by
 * both subscribers of kernel_events: the company modules' host (host.ts, over eem/1) and the
 * official modules' subscriptions (src/lib/module-host/subscriptions.ts, in process). One cursor
 * per module (kernel_module_event_cursor), events in (ts, id) order, the cursor moves on an ack; a
 * failed head event is retried with doubling backoff and dropped, loudly, after `giveUpMs`.
 */

export type RetryLimits = {
  /** The first redelivery waits this long; each further one twice as long, up to `retryMaxMs`. */
  retryBaseMs: number
  retryMaxMs: number
  /** After this, an undeliverable event is dropped (counted in `dropped`, logged by the caller). */
  giveUpMs: number
}

/** A stored error is cut here: it is a diagnosis line, never a dump. */
export const CURSOR_ERROR_MAX = 500

export function newCursor(moduleId: string, startedAt: string): EventCursor {
  return {
    moduleId,
    lastTs: null,
    lastId: null,
    startedAt,
    attempts: 0,
    failingSince: null,
    nextAttemptAt: null,
    lastError: null,
    dropped: 0,
  }
}

/** The cursor after `event` was acked (or dropped): healthy again. */
export function advancedCursor(cursor: EventCursor, event: Pick<KernelEvent, 'ts' | 'id'>): EventCursor {
  return { ...cursor, lastTs: event.ts, lastId: event.id, attempts: 0, failingSince: null, nextAttemptAt: null, lastError: null }
}

export function cursorErrorText(err: unknown): string {
  const text = err instanceof Error && err.message ? err.message : String(err)
  return text.length > CURSOR_ERROR_MAX ? `${text.slice(0, CURSOR_ERROR_MAX - 1)}…` : text
}

/**
 * The cursor after delivering its head `event` failed: retried later with backoff, or — failing
 * for `giveUpMs` — moved past it with `dropped` counted. The caller logs the drop (never silent).
 */
export function retriedCursor(
  cursor: EventCursor,
  event: Pick<KernelEvent, 'ts' | 'id'>,
  err: unknown,
  limits: RetryLimits,
  now: number,
): { cursor: EventCursor; dropped: boolean } {
  const failingSince = cursor.failingSince ? Date.parse(cursor.failingSince) : now
  if (now - failingSince >= limits.giveUpMs) {
    return { cursor: { ...advancedCursor(cursor, event), dropped: cursor.dropped + 1 }, dropped: true }
  }
  const attempts = cursor.attempts + 1
  const wait = Math.min(limits.retryBaseMs * 2 ** (attempts - 1), limits.retryMaxMs)
  return {
    cursor: {
      ...cursor,
      attempts,
      failingSince: new Date(failingSince).toISOString(),
      nextAttemptAt: new Date(now + wait).toISOString(),
      lastError: cursorErrorText(err),
    },
    dropped: false,
  }
}
