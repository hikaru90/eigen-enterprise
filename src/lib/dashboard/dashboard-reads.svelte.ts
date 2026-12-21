import type { BrainPatternsView } from '$lib/memory/brain-patterns/view'
import type { LightningView } from '$lib/memory/lightning'
import type { CompanyProjects } from '$lib/server/memory/company-projects'
import type { Dashboard } from '$lib/server/overview/dashboard'
import { dashboardCache } from './dashboard-cache.svelte'
import { browserReadDeps, KeptRead, type KeptReadDeps } from './kept-read.svelte'

/**
 * The dashboard's own reads beside its data (owner wish 2026-12-21: no pop-ins when switching pages):
 * the greeting line, the company at a glance, the lightning question and brain patterns. Each used to
 * be read on every mount, so every visit painted "Loading…" lines that the answers then pushed down.
 * They are kept here for this tab (kept-read.svelte.ts) — coming back shows the last answer at once,
 * read again in the background when due — and warmed with the dashboard (its load on a visit or a
 * hover preload, the shell's idle prefetch), so even the first visit mostly finds them in.
 *
 * Per person, like the dashboard cache: another person signed in on this tab starts afresh.
 */

export type DayPart = 'morning' | 'afternoon' | 'evening'
/** The part of the day and the day on the browser's clock (structure, no model): what the greeting is written for. */
export type GreetingAt = { part: DayPart; day: string }
/** GET /api/dashboard/greeting: the AI's line, or no AI for this person (the plain header is the answer). */
export type GreetingAnswer = { status: 'written'; line: string; writtenAt?: string } | { status: 'no_ai' }

export function greetingAt(now: Date): GreetingAt {
  const hour = now.getHours()
  const part: DayPart = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  return { part, day }
}

/** Whether the dashboard shows its Projects tile (the brain's reads): Memory is on and the person did not hide it. */
export function brainShown(dashboard: Dashboard): boolean {
  return (
    dashboard.overview.modules.some((mod) => mod.id === 'memory' && mod.active) &&
    !dashboard.sections.hidden.includes('brain')
  )
}

export class DashboardReads {
  readonly glance: KeptRead<CompanyProjects>
  readonly lightning: KeptRead<LightningView>
  readonly patterns: KeptRead<BrainPatternsView>
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a lookup of kept reads (each one reactive itself), never rendered
  #greetings = new Map<string, KeptRead<GreetingAnswer>>()
  #deps: KeptReadDeps

  constructor(deps: KeptReadDeps = browserReadDeps) {
    this.#deps = deps
    this.glance = new KeptRead('/api/memory/company-projects', deps)
    this.lightning = new KeptRead('/api/memory/lightning', deps)
    this.patterns = new KeptRead('/api/memory/patterns', deps)
  }

  /** The greeting line for one part of one day (each its own read: a new part of the day is a new line). */
  greeting(at: GreetingAt): KeptRead<GreetingAnswer> {
    const url = `/api/dashboard/greeting?part=${at.part}&day=${at.day}`
    let read = this.#greetings.get(url)
    if (!read) {
      read = new KeptRead<GreetingAnswer>(url, this.#deps)
      this.#greetings.set(url, read)
    }
    return read
  }

  /**
   * Starts the reads this dashboard will show, when due (never waits for them): the brain's three
   * while its tile is shown, the greeting line while the company's AI is there to write it.
   * `models: false` (the shell's idle prefetch) leaves out every read that may run a model — the
   * lightning deck, the patterns judge and the greeting: nobody asked for the dashboard yet, so it
   * spends nothing on the company's AI (they load when the dashboard is opened or its link hovered).
   */
  warm(dashboard: Dashboard, { greeting, at, models = true }: { greeting: boolean; at: GreetingAt; models?: boolean }): void {
    if (brainShown(dashboard)) {
      void this.glance.ensure()
      if (models) {
        void this.lightning.ensure()
        void this.patterns.ensure()
      }
    }
    if (greeting && models) void this.greeting(at).ensure()
  }
}

/** The reads of the signed-in person: one set per person, a new person starts afresh. */
export class PersonReads {
  #owner: string | null = null
  #reads: DashboardReads | null = null
  #make: () => DashboardReads

  constructor(make: () => DashboardReads = () => new DashboardReads()) {
    this.#make = make
  }

  of(owner: string): DashboardReads {
    if (owner !== this.#owner || !this.#reads) {
      this.#owner = owner
      this.#reads = this.#make()
    }
    return this.#reads
  }
}

/** The one set of this tab (the dashboard page, its load and the shell's idle prefetch share it). */
export const dashboardReads = new PersonReads()

/**
 * The shell's idle prefetch (idle-prefetch.ts): the dashboard's data when due, then its own reads, so
 * clicking Dashboard shows it whole at once — without the reads that may run a model (greeting,
 * lightning, patterns): an idle tab never spends the company's AI (v0.6.13 gate: the greeting's
 * model call went out from every page).
 */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- the moment of the prefetch, never rendered
export async function warmDashboard(owner: string, now: Date = new Date()): Promise<void> {
  await dashboardCache.ensure(owner)
  if (dashboardCache.holds(owner) && dashboardCache.value)
    dashboardReads.of(owner).warm(dashboardCache.value, { greeting: false, at: greetingAt(now), models: false })
}
