import type { DashboardReady, DayPart, GreetingAt } from '$lib/dashboard/ready'
import type { CompanyProjects } from '$lib/server/memory/company-projects'
import type { PersonRunner } from '$lib/server/org/person-run'
import { dayPartOf } from '$lib/dashboard/dashboard-reads.svelte'
import { liveGreetingDeps } from '$lib/server/dashboard/greeting-live'
import { brainPatternsWritten } from '$lib/server/memory/brain-patterns/service'
import { liveBrainPatternsDeps } from '$lib/server/memory/brain-patterns/store'
import { lightningWritten } from '$lib/server/memory/lightning/service'
import { liveLightningStore } from '$lib/server/memory/lightning/store'
import { getUserPreferredTimezone } from '$lib/server/memory/user-timezone'

/**
 * What the dashboard's own parts already have (lib/dashboard/ready.ts), read with the dashboard so the
 * page comes in whole. Store reads only: whatever a model still has to write stays null, and the page
 * asks for it through its own endpoint. The same content the CLI and the agent read with
 * memory.company_projects, memory.lightning_next, memory.patterns and dashboard.greeting.
 */
export type ReadyDeps = {
  now: () => Date
  glance: (user: { id: string }, run: PersonRunner) => Promise<CompanyProjects>
  lightning: (userId: string, now: Date) => Promise<DashboardReady['lightning']>
  patterns: (userId: string, now: Date) => Promise<DashboardReady['patterns']>
  greetings: (userId: string) => Promise<DashboardReady['greetings']>
  timeZone: (userId: string) => Promise<string>
}

export const liveReadyDeps: ReadyDeps = {
  now: () => new Date(),
  glance: (user, run) => run<CompanyProjects>(user, 'memory.company_projects', {}),
  lightning: (userId, now) => lightningWritten(userId, liveLightningStore({ source: 'api' }), now),
  patterns: (userId, now) => brainPatternsWritten(userId, liveBrainPatternsDeps, now),
  greetings: async (userId) => ((await liveGreetingDeps.providerReady()) ? liveGreetingDeps.kept(userId) : []),
  timeZone: getUserPreferredTimezone,
}

/** The part of the day and the day in a time zone. */
export function greetingAtIn(now: Date, timeZone: string): GreetingAt {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const of = (type: string) => parts.find((p) => p.type === type)!.value
  const part: DayPart = dayPartOf(Number(of('hour')))
  return { part, day: `${of('year')}-${of('month')}-${of('day')}` }
}

/** One part failing never takes the dashboard down: it is logged, and the page's own read of it says so in its place. */
async function part<T>(what: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read()
  } catch (err) {
    console.error(`[dashboard] ${what} could not be read with the page`, err instanceof Error ? err.message : String(err))
    return null
  }
}

export async function dashboardReady(user: { id: string }, run: PersonRunner, brain: boolean, d: ReadyDeps = liveReadyDeps): Promise<DashboardReady> {
  const now = d.now()
  const [glance, lightning, patterns, greetings, timeZone] = await Promise.all([
    brain ? part('company projects', () => d.glance(user, run)) : null,
    brain ? part('the lightning question', () => d.lightning(user.id, now)) : null,
    brain ? part('brain patterns', () => d.patterns(user.id, now)) : null,
    part('the greeting lines', () => d.greetings(user.id)),
    d.timeZone(user.id),
  ])
  return { glance, lightning, patterns, greetings: greetings ?? [], at: greetingAtIn(now, timeZone) }
}
