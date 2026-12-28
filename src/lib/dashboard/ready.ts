import type { BrainPatternsView } from '$lib/memory/brain-patterns/view'
import type { LightningView } from '$lib/memory/lightning'
import type { CompanyProjects } from '$lib/server/memory/company-projects'

/** The part of the day a greeting is written for. */
export type DayPart = 'morning' | 'afternoon' | 'evening'
/** The part of the day and the day on one clock (structure, no model). */
export type GreetingAt = { part: DayPart; day: string }

/**
 * What the dashboard's own parts already have, sent with the dashboard's data (wish d9ff6153: nothing
 * may pop in or push the page). Only what is written already or is a plain read: never a model call.
 * null = the AI has yet to write it (or the read failed): the browser asks for it once the page is in
 * and holds its place meanwhile.
 */
export type DashboardReady = {
  /** The company at a glance (memory.company_projects); null also while the Projects tile is not shown. */
  glance: CompanyProjects | null
  /** The current lightning question, or that there is none; null = the next questions are not written yet. */
  lightning: LightningView | null
  /** Today's brain patterns; null = not written yet today. */
  patterns: BrainPatternsView | null
  /** The greeting lines written for this person lately (none while the company has no AI). */
  greetings: (GreetingAt & { line: string; writtenAt: string })[]
  /** The person's part of the day in their time zone: what the server's render greets with. The browser's own clock decides after. */
  at: GreetingAt
}
