import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm'
import { KernelError } from '$lib/kernel/errors'
import { decryptTenantValue } from '$lib/server/crypto/tenant-encryption'
import { getDb } from '$lib/server/db'
import { assignedTasks } from '$lib/server/db/assigned-tasks.schema'
import {
  canonicalEntity,
  temporalEvent,
  thought,
  thoughtEntity,
  type TemporalPriorityQuadrant,
} from '$lib/server/db/schema'
import { validateNonEmptyEntityId } from '$lib/server/validation/mcp-args'

/**
 * A member's prioritization (plan/phase-projects-gtd.md, owner decision 1):
 * their ranked active projects (canonical_entity.project_focus_rank, owner-only
 * write) and their next actions. The rank is cleared by a trigger (drizzle/0259)
 * whenever a project leaves 'active'.
 */

/** Move one of the owner's active projects in their focus order: after another, or first (null / omitted). */
export async function setProjectFocus(input: {
  userId: string
  projectEntityId: string
  afterProjectEntityId?: string | null
}): Promise<{ orderedProjectEntityIds: string[] }> {
  const entityId = validateNonEmptyEntityId(input.projectEntityId, 'projectEntityId')
  const afterId =
    input.afterProjectEntityId == null ? null : validateNonEmptyEntityId(input.afterProjectEntityId, 'afterProjectEntityId')
  if (afterId === entityId) throw new KernelError('invalid_input', 'A project cannot be placed after itself.')

  return getDb().transaction(async (tx) => {
    const [target] = await tx
      .select({ userId: canonicalEntity.userId, status: canonicalEntity.projectStatus })
      .from(canonicalEntity)
      .where(eq(canonicalEntity.id, entityId))
      .limit(1)
    if (!target || target.userId !== input.userId) {
      throw new KernelError('permission_denied', 'Only the project’s owner can rank it, and this is not one of your projects.')
    }
    if (target.status !== 'active') {
      throw new KernelError('invalid_input', `Only active projects can be ranked; this one is ${target.status ?? 'not a project'}.`)
    }
    const active = await tx
      .select({ id: canonicalEntity.id, rank: canonicalEntity.projectFocusRank, label: canonicalEntity.label })
      .from(canonicalEntity)
      .where(and(eq(canonicalEntity.userId, input.userId), eq(canonicalEntity.projectStatus, 'active')))
      .for('update')
    const current = sortByFocus(active).map((row) => row.id).filter((id) => id !== entityId)
    let at = 0
    if (afterId !== null) {
      const idx = current.indexOf(afterId)
      if (idx < 0) throw new KernelError('invalid_input', 'after_project_entity_id is not one of your active projects.')
      at = idx + 1
    }
    const ordered = [...current.slice(0, at), entityId, ...current.slice(at)]
    for (const [index, id] of ordered.entries()) {
      await tx
        .update(canonicalEntity)
        .set({ projectFocusRank: index + 1, updatedAt: new Date() })
        .where(and(eq(canonicalEntity.userId, input.userId), eq(canonicalEntity.id, id)))
    }
    return { orderedProjectEntityIds: ordered }
  })
}

/** Ranked first (rank ascending), unranked after (label). */
export function sortByFocus<T extends { rank: number | null; label: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.rank !== null && b.rank !== null && a.rank !== b.rank) return a.rank - b.rank
    if (a.rank !== null && b.rank === null) return -1
    if (a.rank === null && b.rank !== null) return 1
    return a.label.localeCompare(b.label)
  })
}

export type MemberNextAction = {
  kind: 'own' | 'assigned'
  id: string
  title: string
  project: { entityId: string; label: string } | null
}

export type MemberNextActions = {
  items: MemberNextAction[]
  /** How many of the member's top next actions the viewer may not read (counted, never named). */
  privateCount: number
}

const QUADRANT_ORDER: Record<TemporalPriorityQuadrant, number> = {
  urgent_important: 0,
  not_urgent_important: 1,
  urgent_not_important: 2,
  neither: 3,
}

type Candidate = {
  kind: 'own' | 'assigned'
  id: string
  focusRank: number | null
  quadrant: number | null
  isNextAction: boolean
  due: number | null
  createdAt: number
  readable: boolean
  project: { entityId: string; label: string } | null
  title: () => Promise<string>
}

const nullsLast = (a: number | null, b: number | null) =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a - b

function compareCandidates(a: Candidate, b: Candidate): number {
  // Own work first (in the member's private focus order), then what colleagues assigned.
  if (a.kind !== b.kind) return a.kind === 'own' ? -1 : 1
  return (
    nullsLast(a.focusRank, b.focusRank) ||
    nullsLast(a.quadrant, b.quadrant) ||
    Number(b.isNextAction) - Number(a.isNextAction) ||
    nullsLast(a.due, b.due) ||
    a.createdAt - b.createdAt
  )
}

/**
 * The member's top `limit` open next actions as `viewerId` may see them: their
 * own open tasks in their private focus order (task focus rank / priority
 * quadrant, then a project's next action, then due date), then open tasks
 * colleagues assigned to them. Another viewer reads titles only of tasks in the
 * member's company-visible projects; everything else (private tasks, assigned
 * tasks — readable by assigner + assignee only) is counted in `privateCount`
 * and never decrypted.
 */
export async function memberNextActions(viewerId: string, memberId: string, limit = 3): Promise<MemberNextActions> {
  const self = viewerId === memberId
  const db = getDb()

  const tasks = await db
    .select({
      id: thought.id,
      createdAt: thought.createdAt,
      normalizedText: thought.normalizedText,
      normalizedTextEncrypted: thought.normalizedTextEncrypted,
    })
    .from(thought)
    .where(and(eq(thought.userId, memberId), eq(thought.category, 'task'), eq(thought.lifecycleStatus, 'open')))
  const ids = tasks.map((t) => t.id)

  const events = ids.length
    ? await db
        .select({
          thoughtId: temporalEvent.thoughtId,
          focusRank: temporalEvent.focusRank,
          quadrant: temporalEvent.priorityQuadrant,
          startAt: temporalEvent.startAt,
        })
        .from(temporalEvent)
        .where(and(eq(temporalEvent.userId, memberId), inArray(temporalEvent.thoughtId, ids)))
    : []
  const links = ids.length
    ? await db
        .select({
          thoughtId: thoughtEntity.thoughtId,
          entityId: canonicalEntity.id,
          label: canonicalEntity.label,
          visibility: canonicalEntity.visibility,
          nextActionThoughtId: canonicalEntity.nextActionThoughtId,
        })
        .from(thoughtEntity)
        .innerJoin(canonicalEntity, eq(thoughtEntity.entityId, canonicalEntity.id))
        .where(
          and(
            eq(thoughtEntity.userId, memberId),
            eq(canonicalEntity.userId, memberId),
            inArray(thoughtEntity.thoughtId, ids),
            isNotNull(canonicalEntity.projectStatus),
            inArray(canonicalEntity.projectStatus, ['active', 'someday']),
          ),
        )
        .orderBy(asc(canonicalEntity.label))
    : []

  const candidates: Candidate[] = tasks.map((t) => {
    const own = events.filter((e) => e.thoughtId === t.id)
    const ranks = own.map((e) => e.focusRank).filter((r): r is number => r !== null)
    const quadrants = own.map((e) => (e.quadrant ? QUADRANT_ORDER[e.quadrant] : null)).filter((q): q is number => q !== null)
    const dues = own.map((e) => e.startAt?.getTime() ?? null).filter((d): d is number => d !== null)
    const projects = links.filter((l) => l.thoughtId === t.id)
    const shared = projects.find((p) => p.visibility === 'company')
    const project = self ? (projects[0] ?? null) : (shared ?? null)
    return {
      kind: 'own',
      id: t.id,
      focusRank: ranks.length ? Math.min(...ranks) : null,
      quadrant: quadrants.length ? Math.min(...quadrants) : null,
      isNextAction: projects.some((p) => p.nextActionThoughtId === t.id),
      due: dues.length ? Math.min(...dues) : null,
      createdAt: t.createdAt.getTime(),
      readable: self || shared !== undefined,
      project: project ? { entityId: project.entityId, label: project.label } : null,
      title: async () =>
        t.normalizedTextEncrypted
          ? decryptTenantValue({ userId: memberId, table: 'thought', column: 'normalized_text', ciphertext: t.normalizedTextEncrypted })
          : t.normalizedText,
    }
  })

  const assigned = await db
    .select({ id: assignedTasks.id, title: assignedTasks.title, dueOn: assignedTasks.dueOn, createdAt: assignedTasks.createdAt })
    .from(assignedTasks)
    .where(and(eq(assignedTasks.assigneeId, memberId), eq(assignedTasks.status, 'open')))
  for (const a of assigned) {
    candidates.push({
      kind: 'assigned',
      id: a.id,
      focusRank: null,
      quadrant: null,
      isNextAction: false,
      due: a.dueOn ? Date.parse(`${a.dueOn}T00:00:00Z`) : null,
      createdAt: a.createdAt.getTime(),
      readable: self,
      project: null,
      title: async () => a.title,
    })
  }

  const top = candidates.sort(compareCandidates).slice(0, Math.max(0, limit))
  const items: MemberNextAction[] = []
  let privateCount = 0
  for (const c of top) {
    if (!c.readable) {
      privateCount += 1
      continue
    }
    items.push({ kind: c.kind, id: c.id, title: (await c.title()).trim(), project: c.project })
  }
  return { items, privateCount }
}

/** Runs `fn` with the database session of `memberId` (row-level security as that member). */
export type AsMember = <T>(memberId: string, fn: () => Promise<T>) => Promise<T>

const liveAsMember: AsMember = async (memberId, fn) => {
  const { withDbUser } = await import('$lib/server/db')
  return withDbUser(memberId, () => fn())
}

/**
 * memberNextActions with a correct privateCount for a colleague: under the viewer's own session
 * row-level security hides the member's private tasks and their assigned tasks, so they would
 * not be counted at all. This reads as the member (counts only); titles stay gated by viewerId
 * in memberNextActions, so nothing private is ever decrypted or returned.
 */
export async function memberNextActionsCounted(
  viewerId: string,
  memberId: string,
  limit = 3,
  asMember: AsMember = liveAsMember,
): Promise<MemberNextActions> {
  if (viewerId === memberId) return memberNextActions(viewerId, memberId, limit)
  return asMember(memberId, () => memberNextActions(viewerId, memberId, limit))
}
