import { and, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { withDbUser } from '$lib/server/db'
import { canonicalEntity, thought, thoughtEntity } from '$lib/server/db/schema'
import { assignedTaskDeps } from '$lib/server/memory/assigned-tasks/live'
import { projectPeople } from '$lib/server/memory/assigned-tasks/service'
import {
  DONE_WINDOW_DAYS,
  groupCompanyProjects,
  nextActionOf,
  type CompanyProjects,
  type ProjectFacts,
} from '$lib/server/memory/company-projects'
import { shownOwnerNamesOf } from '$lib/server/memory/memory-owners'
import { listProjects } from '$lib/server/memory/project-list'
import { listMilestonesForProject } from '$lib/server/memory/project-timeline'
import { closureDays } from '$lib/server/tasks/closures'

const DAY_MS = 86_400_000
const isoDay = (v: string | Date | null) => (v === null ? null : (typeof v === 'string' ? v : v.toISOString()).slice(0, 10))

/**
 * Loads every project the viewer may see, in the viewer's own row-level-security session
 * (drizzle/0164: own projects + colleagues' company-visible ones; nothing private of anyone else),
 * then groups them (company-projects.ts). Counts of closures include private tasks, never titles.
 */
export async function loadCompanyProjects(
  viewerId: string,
  opts: { who?: string; now?: Date; from?: string | null; to?: string | null } = {},
): Promise<CompanyProjects> {
  const now = opts.now ?? new Date()
  const hasRange = opts.from !== undefined || opts.to !== undefined
  const rangeSince = opts.from ? new Date(opts.from) : undefined
  const rangeUntil = opts.to ? new Date(opts.to) : undefined
  const completedFilter = hasRange
    ? and(
        eq(canonicalEntity.projectStatus, 'completed'),
        ...(rangeSince ? [gte(canonicalEntity.projectCompletedAt, rangeSince)] : []),
        ...(rangeUntil ? [lte(canonicalEntity.projectCompletedAt, rangeUntil)] : []),
      )
    : and(
        eq(canonicalEntity.projectStatus, 'completed'),
        gte(canonicalEntity.projectCompletedAt, new Date(now.getTime() - DONE_WINDOW_DAYS * DAY_MS)),
      )
  const facts = await withDbUser(viewerId, async (db) => {
    const rows = await db
      .select({
        id: canonicalEntity.id,
        ownerId: canonicalEntity.userId,
        label: canonicalEntity.label,
        status: canonicalEntity.projectStatus,
        visibility: canonicalEntity.visibility,
        systemKey: canonicalEntity.systemKey,
        focusRank: canonicalEntity.projectFocusRank,
        targetDate: canonicalEntity.targetDate,
        createdAt: canonicalEntity.createdAt,
        completedAt: canonicalEntity.projectCompletedAt,
      })
      .from(canonicalEntity)
      .where(
        and(
          or(inArray(canonicalEntity.projectStatus, ['active', 'someday']), completedFilter),
          // RLS already hides colleagues' private projects; the explicit check states the rule.
          or(eq(canonicalEntity.userId, viewerId), eq(canonicalEntity.visibility, 'company')),
          or(isNull(canonicalEntity.systemKey), eq(canonicalEntity.systemKey, 'roadmap')),
        ),
      )
    if (rows.length === 0) return []
    const ids = rows.map((r) => r.id)

    // Next actions + milestones of live projects, through the owner-parameterised catalog (RLS-trimmed).
    const live = new Map<string, Awaited<ReturnType<typeof listProjects>>[number]>()
    for (const ownerId of new Set(rows.filter((r) => r.status !== 'completed').map((r) => r.ownerId))) {
      const own = rows.filter((r) => r.ownerId === ownerId && r.status !== 'completed').map((r) => r.id)
      for (const p of await listProjects(ownerId, { kind: 'all' }, own)) live.set(p.entityId, p)
    }
    const deps = await assignedTaskDeps()
    const assigned = await deps.store.listByProjects(ids)
    const people = new Map((await projectPeople(deps, viewerId)).map((p) => [p.projectId, p.people]))
    const closureOpts = hasRange
      ? { since: rangeSince, until: rangeUntil }
      : { since: new Date(now.getTime() - 7 * DAY_MS) }
    const closed = new Map<string, number>()
    for (const d of await closureDays(db, closureOpts)) {
      if (d.projectEntityId) closed.set(d.projectEntityId, (closed.get(d.projectEntityId) ?? 0) + d.closed)
    }
    // Task thoughts per project, in the viewer's session (RLS: only what the viewer may read).
    const thoughtTasks = new Map<string, { done: number; open: number }>()
    for (const t of await db
      .select({
        projectId: thoughtEntity.entityId,
        done: sql<number>`count(*) filter (where ${thought.lifecycleStatus} = 'completed')::int`,
        open: sql<number>`count(*) filter (where ${thought.lifecycleStatus} not in ('completed', 'archived'))::int`,
      })
      .from(thoughtEntity)
      .innerJoin(thought, and(eq(thought.id, thoughtEntity.thoughtId), eq(thought.userId, thoughtEntity.userId)))
      .where(and(inArray(thoughtEntity.entityId, ids), eq(thought.category, 'task')))
      .groupBy(thoughtEntity.entityId)) {
      thoughtTasks.set(t.projectId, { done: t.done, open: t.open })
    }
    const names = await shownOwnerNamesOf(viewerId, [...new Set(rows.map((r) => r.ownerId))])

    const out: ProjectFacts[] = []
    for (const r of rows) {
      const item = live.get(r.id)
      const inProject = assigned.filter((t) => t.projectEntityId === r.id)
      const own = thoughtTasks.get(r.id) ?? { done: 0, open: 0 }
      const done = own.done + inProject.filter((t) => t.status === 'done').length
      const milestones = item ? item.milestones : await listMilestonesForProject(r.ownerId, r.id)
      out.push({
        id: r.id,
        label: r.label,
        owner: { id: r.ownerId, name: names.get(r.ownerId)! },
        status: r.status as ProjectFacts['status'],
        roadmap: r.systemKey === 'roadmap',
        focusRank: r.focusRank,
        deadline: isoDay(r.targetDate),
        milestones: milestones.map((m) => ({ label: m.label, date: isoDay(m.targetDate), done: m.completedAt !== null })),
        people: (people.get(r.id) ?? []).map((p) => ({ id: p.id, name: p.name, open: p.open, doneRecent: p.doneLast7Days })),
        nextAction:
          r.status === 'completed'
            ? null
            : nextActionOf(
                r.ownerId,
                item?.nextAction ? { title: item.nextAction.summary } : null,
                inProject,
              ),
        closedThisWeek: closed.get(r.id) ?? 0,
        tasks: { done, total: done + own.open + inProject.filter((t) => t.status === 'open').length },
        createdAt: r.createdAt.toISOString(),
        completedAt: r.completedAt?.toISOString() ?? null,
      })
    }
    return out
  })
  return { projects: groupCompanyProjects(facts, now, opts.who) }
}
