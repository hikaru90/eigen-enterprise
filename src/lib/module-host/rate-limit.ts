/**
 * Fixed-window request counters for the public visitor surface (plan/phase-support.md §7).
 * In memory, per process (decision in plan/progress.md): the app runs one active process per
 * install (ee's a/b slots swap, they don't share load), a limit is abuse protection rather than
 * billing, and a restart resetting the windows is harmless. A move to several active processes
 * needs a shared store here.
 */
export type Window = { limit: number; windowSeconds: number }

export class FixedWindowLimiter {
  private readonly hits = new Map<string, { start: number; count: number }>()
  private lastSweep = 0

  constructor(private readonly now: () => number = Date.now) {}

  /** Counts one request for `key`; returns how many seconds to wait when over the limit, else null. */
  take(key: string, window: Window): number | null {
    if (!Number.isInteger(window.limit) || window.limit < 1)
      throw new Error(`rate limit for ${key}: limit must be a positive integer, got ${window.limit}`)
    if (!Number.isFinite(window.windowSeconds) || window.windowSeconds <= 0)
      throw new Error(`rate limit for ${key}: windowSeconds must be positive, got ${window.windowSeconds}`)
    const t = this.now()
    const span = window.windowSeconds * 1000
    this.sweep(t, span)
    const cur = this.hits.get(key)
    if (!cur || t - cur.start >= span) {
      this.hits.set(key, { start: t, count: 1 })
      return null
    }
    cur.count++
    if (cur.count <= window.limit) return null
    return Math.max(1, Math.ceil((cur.start + span - t) / 1000))
  }

  /** Drops expired windows now and then, so visitors that never return don't pile up. */
  private sweep(t: number, span: number): void {
    if (t - this.lastSweep < 60_000) return
    this.lastSweep = t
    for (const [k, v] of this.hits) if (t - v.start >= Math.max(span, 3_600_000)) this.hits.delete(k)
  }

  clear(): void {
    this.hits.clear()
  }

  get size(): number {
    return this.hits.size
  }
}
