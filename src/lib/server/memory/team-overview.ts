import type { MemberNextAction } from '$lib/server/memory/project-focus'

/**
 * memory.team_overview (plan/phase-projects-gtd.md, "The page" §2): one row per person and per AI
 * co-worker, one ranking (owner decision: AI included) by tasks closed in the window. Observation
 * only — counts, ranked projects, next actions; private work is counted, never named.
 */

export const TEAM_DAYS_DEFAULT = 7
export const TEAM_DAYS_MAX = 31

export type TeamMemberKind = 'person' | 'coworker'

export type TeamProject = { id: string; label: string; nextAction: string | null }

export type TeamRow = {
  id: string
  name: string
  /** Profile picture URL, or null. */
  picture: string | null
  kind: TeamMemberKind
  /** As messages.presence shows it to this viewer; null when presence is not available to them. */
  presence: string | null
  /** Tasks closed in the window, private ones included. */
  closed: number
  applauseReceived: number
  /** `days` counts, oldest first, one per UTC day; the last is today. */
  perDay: number[]
  lastClosedAt: string | null
  /** Their top 3 active projects by focus rank that this viewer may see. */
  topProjects: TeamProject[]
  /** Their top 3 next actions: those the viewer may read, titled; the rest counted. */
  nextActions: { items: Array<Pick<MemberNextAction, 'kind' | 'id' | 'title' | 'project'>>; privateCount: number }
}

export type TeamOverview = {
  days: number
  /** perDay buckets are UTC days (the viewer's time zone is not known server-side). */
  timeZone: 'UTC'
  rows: TeamRow[]
  /** A part the viewer may not read (e.g. presence for an agent principal), with its reason. */
  unavailable: Array<{ part: 'presence'; reason: string }>
}

/** The `days` UTC day keys ending today, oldest first. */
export function windowDays(now: Date, days: number): string[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return Array.from({ length: days }, (_, i) => new Date(today - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10))
}

/** Start of the window: midnight UTC of its first day. */
export function windowStart(now: Date, days: number): Date {
  return new Date(`${windowDays(now, days)[0]}T00:00:00Z`)
}

/** Counts per day key into the window's buckets (keys outside the window are ignored). */
export function bucketPerDay(dayKeys: string[], counts: Array<{ day: string; closed: number }>): number[] {
  const at = new Map(dayKeys.map((d, i) => [d, i]))
  const out = dayKeys.map(() => 0)
  for (const c of counts) {
    const i = at.get(c.day)
    if (i !== undefined) out[i] += c.closed
  }
  return out
}

/** Most closed first; ties: the most recent closure first (none last), then name. */
export function rankTeam<T extends Pick<TeamRow, 'closed' | 'lastClosedAt' | 'name'>>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      b.closed - a.closed ||
      (a.lastClosedAt === b.lastClosedAt ? 0 : a.lastClosedAt === null ? 1 : b.lastClosedAt === null ? -1 : a.lastClosedAt > b.lastClosedAt ? -1 : 1) ||
      a.name.localeCompare(b.name),
  )
}

/** A member's top `n` active projects (owned, visible to the viewer), ranked first, then by label. */
export function topProjectsOf(
  memberId: string,
  projects: Array<{ id: string; label: string; owner: { id: string }; status: string; focusRank: number | null; nextAction: { title: string } | null }>,
  n = 3,
): TeamProject[] {
  return projects
    .filter((p) => p.owner.id === memberId && p.status === 'active')
    .sort(
      (a, b) =>
        (a.focusRank ?? Number.POSITIVE_INFINITY) - (b.focusRank ?? Number.POSITIVE_INFINITY) || a.label.localeCompare(b.label),
    )
    .slice(0, n)
    .map((p) => ({ id: p.id, label: p.label, nextAction: p.nextAction?.title ?? null }))
}
