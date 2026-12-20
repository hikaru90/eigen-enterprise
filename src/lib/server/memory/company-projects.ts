import type { ProjectStatus } from '$lib/server/db/schema'

/**
 * memory.company_projects (plan/phase-projects-gtd.md, "The page" §3): every project the viewer
 * may see — their own, colleagues' company-visible ones, the Roadmap first — in GTD groups.
 * The grouping is structural (status + who is responsible for the next action); no model, no text.
 */

export const GTD_GROUPS = ['stalled', 'active', 'waiting', 'someday', 'done'] as const
export type GtdGroup = (typeof GTD_GROUPS)[number]

/** Completed projects are listed this long after completion; older ones are left out. */
export const DONE_WINDOW_DAYS = 14

export type CompanyProjectPerson = { id: string; name: string; open: number; doneRecent: number }

export type CompanyProject = {
  id: string
  label: string
  owner: { id: string; name: string }
  status: Exclude<ProjectStatus, 'dismissed'>
  /** True for the company Roadmap (a system project). */
  roadmap: boolean
  focusRank: number | null
  /** ISO day (YYYY-MM-DD) or null. */
  deadline: string | null
  milestones: Array<{ label: string; date: string | null; done: boolean }>
  people: CompanyProjectPerson[]
  nextAction: { title: string; responsibleId: string } | null
  /** Tasks of this project closed in the last 7 days (private ones counted, never named). */
  closedThisWeek: number
  /**
   * Every task of the project, from every store (the owner's task thoughts the viewer may read and the
   * tasks assigned in it): how many are done and how many there are (archived ones left out). Counts only.
   */
  tasks: { done: number; total: number }
  createdAt: string
  /** ISO instant the project was completed; null unless completed. */
  completedAt: string | null
  gtdGroup: GtdGroup
}

export type CompanyProjects = { projects: CompanyProject[] }

/** What the loader read about one project before grouping. */
export type ProjectFacts = Omit<CompanyProject, 'gtdGroup'>

/** The project's GTD group, or null when it is not listed (completed longer ago than the window). */
export function gtdGroupOf(p: Pick<ProjectFacts, 'status' | 'owner' | 'nextAction' | 'completedAt'>, now: Date): GtdGroup | null {
  if (p.status === 'someday') return 'someday'
  if (p.status === 'completed') {
    if (!p.completedAt) return null
    return now.getTime() - Date.parse(p.completedAt) <= DONE_WINDOW_DAYS * 86_400_000 ? 'done' : null
  }
  if (!p.nextAction) return 'stalled'
  return p.nextAction.responsibleId === p.owner.id ? 'active' : 'waiting'
}

/**
 * Next action of a project, structurally: the owner's designated next action (theirs to do);
 * otherwise the open task assigned in the project that is due first (then oldest) — its assignee
 * is responsible. Null = nothing to do next (stalled while active).
 */
export function nextActionOf(
  ownerId: string,
  designated: { title: string } | null,
  assigned: Array<{ title: string; assigneeId: string; status: 'open' | 'done'; dueOn: string | null; createdAt: Date }>,
): { title: string; responsibleId: string } | null {
  if (designated) return { title: designated.title, responsibleId: ownerId }
  const open = assigned
    .filter((t) => t.status === 'open')
    .sort(
      (a, b) =>
        (a.dueOn === b.dueOn ? 0 : a.dueOn === null ? 1 : b.dueOn === null ? -1 : a.dueOn < b.dueOn ? -1 : 1) ||
        a.createdAt.getTime() - b.createdAt.getTime(),
    )
  return open[0] ? { title: open[0].title, responsibleId: open[0].assigneeId } : null
}

const GROUP_ORDER: Record<GtdGroup, number> = { stalled: 0, active: 1, waiting: 2, someday: 3, done: 4 }

/**
 * Groups and orders: the Roadmap first, then by group (stalled, active, waiting, someday, done),
 * then by owner name, the owner's focus rank (ranked first), label. `who` keeps projects that
 * member owns or has people-rows in.
 */
export function groupCompanyProjects(facts: ProjectFacts[], now: Date, who?: string): CompanyProject[] {
  const out: CompanyProject[] = []
  for (const f of facts) {
    const gtdGroup = gtdGroupOf(f, now)
    if (gtdGroup === null) continue
    if (who !== undefined && f.owner.id !== who && !f.people.some((p) => p.id === who)) continue
    out.push({ ...f, gtdGroup })
  }
  const rank = (p: CompanyProject) => p.focusRank ?? Number.POSITIVE_INFINITY
  return out.sort(
    (a, b) =>
      Number(b.roadmap) - Number(a.roadmap) ||
      GROUP_ORDER[a.gtdGroup] - GROUP_ORDER[b.gtdGroup] ||
      a.owner.name.localeCompare(b.owner.name) ||
      rank(a) - rank(b) ||
      a.label.localeCompare(b.label),
  )
}
