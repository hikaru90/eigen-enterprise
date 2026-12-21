import type { Dashboard } from '$lib/server/overview/dashboard'
import type { SectionPrefs } from './sections'

/**
 * The browser's dashboard cache (owner, 2026-12-04: "it is bullshit to fetch everything again every
 * time you click"). The dashboard's data is read once (inline in the first page load, else from
 * GET /api/dashboard) and kept here for this tab:
 *
 * - Coming back to the dashboard shows what is kept at once. Younger than {@link DASHBOARD_FRESH_MS}
 *   it is not read again at all; older, it shows and is read again in the background.
 * - While the dashboard is open, a reload of the page's data (an action's invalidateAll, a module
 *   embed's) reads it again right away, and the page waits for it, as before.
 * - While the tab idles, the shell keeps it warm (idle-prefetch.ts), so the first click is instant too.
 *
 * Per person: a different signed-in person never sees what was kept for someone else. Browser only:
 * the server never keeps anything here (+page.ts and +page.svelte guard with `browser`).
 */

/** How long a kept dashboard counts as current: within it, going back to the dashboard reads nothing. */
export const DASHBOARD_FRESH_MS = 30_000

export type DashboardCacheDeps = {
  fetch: typeof globalThis.fetch
  now: () => number
  /** The page is being left (pagehide): the browser aborts its running reads. */
  leaving: () => boolean
}

export class DashboardCache {
  /** The kept dashboard: null until the first read for this person landed. */
  value = $state<Dashboard | null>(null)
  /** A read is running (the first one, or one in the background). */
  loading = $state(false)
  /** The last read failed: why, in one sentence (the page shows it with Try again). */
  error = $state<string | null>(null)

  #deps: DashboardCacheDeps
  #owner: string | null = null
  #readAt = 0
  /** Every read gets a number; only the newest one's answer lands (an older, slower one is dropped). */
  #seq = 0
  #inflight: Promise<void> | null = null

  constructor(deps: DashboardCacheDeps) {
    this.#deps = deps
  }

  /** The page's first load brought the dashboard inline: keep it. */
  seed(owner: string, value: Dashboard): void {
    this.#own(owner)
    this.#seq += 1 // an older read still running must not overwrite this
    this.value = value
    this.#readAt = this.#deps.now()
    this.error = null
  }

  /** Whether something is kept for this person (shown at once on a visit, however old). */
  holds(owner: string): boolean {
    return owner === this.#owner && this.value !== null
  }

  /** Whether a read is due: nothing kept, or what is kept is older than {@link DASHBOARD_FRESH_MS}. */
  stale(owner: string): boolean {
    return owner !== this.#owner || this.value === null || this.#deps.now() - this.#readAt >= DASHBOARD_FRESH_MS
  }

  /**
   * Read when due (a visit, a preload, an idle prefetch): resolves at once when what is kept is still
   * current, joins a read already running, else starts one.
   */
  ensure(owner: string): Promise<void> {
    if (!this.stale(owner)) return Promise.resolve()
    if (this.#inflight && owner === this.#owner) return this.#inflight
    return this.refresh(owner)
  }

  /** Read now, whatever is kept (the page's data was invalidated, or Try again). */
  refresh(owner: string): Promise<void> {
    this.#own(owner)
    const seq = ++this.#seq
    this.loading = true
    const read = this.#read(owner, seq)
    this.#inflight = read
    return read
  }

  /**
   * The person saved another section layout (order, widths, hidden): keep it, so coming back shows
   * it. A read that started before the save may carry the old layout, so it is read again instead.
   */
  keepSections(sections: SectionPrefs): void {
    if (!this.value) return
    this.value = { ...this.value, sections }
    if (this.#inflight && this.#owner) void this.refresh(this.#owner)
  }

  async #read(owner: string, seq: number): Promise<void> {
    try {
      const res = await this.#deps.fetch('/api/dashboard', { headers: { accept: 'application/json' } })
      if (!res.ok) throw new Error(`GET /api/dashboard answered ${res.status}: ${(await res.text()).slice(0, 300)}`)
      const value = (await res.json()) as Dashboard
      if (seq !== this.#seq || owner !== this.#owner) return
      this.value = value
      this.#readAt = this.#deps.now()
      this.error = null
    } catch (err) {
      // Cut off because the person left the page: not a failure to report. The state is still set, so a
      // page that comes back (back/forward cache) offers Try again.
      if (!this.#deps.leaving()) console.error('[dashboard] reading the dashboard failed', err)
      if (seq !== this.#seq || owner !== this.#owner) return
      this.error = err instanceof Error ? err.message : String(err)
    } finally {
      if (seq === this.#seq) {
        this.loading = false
        this.#inflight = null
      }
    }
  }

  /** Another person signed in on this tab: forget everything kept for the one before. */
  #own(owner: string): void {
    if (owner === this.#owner) return
    this.#owner = owner
    this.#seq += 1
    this.value = null
    this.#readAt = 0
    this.error = null
    this.loading = false
    this.#inflight = null
  }
}

let leaving = false
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => (leaving = true))
  window.addEventListener('pageshow', () => (leaving = false))
}

/** The one cache of this tab (the page, its load and the shell's idle prefetch share it). */
export const dashboardCache = new DashboardCache({
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  leaving: () => leaving,
})

/**
 * Whether the dashboard page is on screen: its data reloading then means "read again now" (an
 * action or embed invalidated it), not a visit. Set by +page.svelte on mount, cleared on destroy.
 */
export const dashboardOnScreen = { current: false }
