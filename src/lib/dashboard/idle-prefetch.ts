/**
 * Keeps the dashboard warm while the tab idles (owner, 2026-12-04: prefetch in the background while
 * the current thread is idle or empty), so clicking Dashboard shows it at once instead of waiting.
 *
 * Soon after the shell shows, and then every {@link PREFETCH_EVERY_MS}, it asks the dashboard cache to
 * read when due — only while the tab is quiet: visible, no page change running, the assistant's
 * thread idle or empty (no reply streaming, no turn working in the background), not on the dashboard
 * itself (the page keeps its own data). The read itself waits for the browser to have nothing else
 * to do. The cache reads nothing while what it keeps is still current (dashboard-cache.svelte.ts).
 */

/** How often a quiet tab warms the dashboard again. */
export const PREFETCH_EVERY_MS = 120_000
/** The first warm-up after the shell shows (the page that opened goes first). */
export const PREFETCH_FIRST_MS = 3_000

export type IdlePrefetchDeps = {
  /** Whether the tab is quiet enough for a background read now. */
  quiet: () => boolean
  /** The read: the dashboard cache's `ensure` for the signed-in person. */
  prefetch: () => Promise<void>
  /** Runs `run` once the browser is idle; returns a cancel. */
  whenIdle: (run: () => void) => () => void
  /** Runs `run` after `ms`; returns a cancel. */
  after: (run: () => void, ms: number) => () => void
}

export class IdlePrefetch {
  #deps: IdlePrefetchDeps
  #cancel: (() => void) | null = null
  #stopped = true

  constructor(deps: IdlePrefetchDeps) {
    this.#deps = deps
  }

  start(): void {
    if (!this.#stopped) return
    this.#stopped = false
    this.#schedule(PREFETCH_FIRST_MS)
  }

  stop(): void {
    this.#stopped = true
    this.#cancel?.()
    this.#cancel = null
  }

  #schedule(ms: number): void {
    if (this.#stopped) return
    this.#cancel = this.#deps.after(() => this.#tick(), ms)
  }

  #tick(): void {
    if (this.#stopped) return
    if (!this.#deps.quiet()) return this.#schedule(PREFETCH_EVERY_MS)
    this.#cancel = this.#deps.whenIdle(() => {
      if (this.#stopped) return
      // A failed read is the cache's to report (the dashboard says so); the next tick tries again.
      void this.#deps
        .prefetch()
        .catch((err) => console.error('[dashboard] idle prefetch failed', err))
        .finally(() => this.#schedule(PREFETCH_EVERY_MS))
    })
  }
}

/** The browser's idle callback (requestIdleCallback; Safari without it: a short timeout). */
export function browserWhenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(() => run(), { timeout: 10_000 })
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(run, 1_000)
  return () => window.clearTimeout(id)
}
