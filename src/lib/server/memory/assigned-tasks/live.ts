import type { AssignedTaskDeps, ProjectOwnTask, TaskNotification, TaskProject, TaskProjects } from './service'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
import type { CoworkersTasksPort } from '$lib/ports/coworkers'
import { livePrivacy } from '$lib/server/privacy'
import { dbAssignedTaskStore } from './db-store'

/**
 * Live wiring: the Postgres store over the app pool (company-level tables, no
 * RLS — like messages and calls), the company's members as the directory (the
 * user table, production accounts only — never contacts), and the existing
 * notification channels: web push when the recipient turned it on (their
 * subscription, read in their own RLS scope), mirrored to their email through
 * company mail for the assignment and the completion (queueNotificationEmail:
 * a no-op until company mail is set up, or when they turned task mails off).
 */

export async function liveTaskNotify(userId: string, n: TaskNotification): Promise<void> {
  const payload = { title: n.title, body: n.body, url: n.url, tag: n.tag }
  const { withDbUser } = await import('$lib/server/db')
  const { listPushSubscriptionsForUser } = await import('$lib/server/push/subscription')
  const { sendPushToUser } = await import('$lib/server/push/send')
  await withDbUser(userId, async () => {
    if ((await listPushSubscriptionsForUser(userId)).length > 0) await sendPushToUser(userId, payload)
  })
  if (n.email) {
    const { queueNotificationEmail } = await import('$lib/server/notify/notification-email')
    await queueNotificationEmail(userId, payload, 'task')
  }
}

/** `coworkers.tasks`, now. */
async function coworkersTasks(): Promise<CoworkersTasksPort> {
  const { getPort } = await import('$lib/module-host/ports')
  return getPort<CoworkersTasksPort>('coworkers.tasks')
}

/**
 * Projects, read in the viewer's own RLS scope (drizzle/0164): their own and
 * colleagues' company-visible ones only — a private project of someone else is
 * not there. Own tasks come from the timeline the project page reads (task
 * thoughts linked to the project, the owner's — trimmed by RLS to what is shared).
 */
const liveProjects: TaskProjects = {
  async get(viewerId, entityId) {
    if (!UUID_RE.test(entityId)) return null
    const { withDbUser } = await import('$lib/server/db')
    const { canonicalEntity } = await import('$lib/server/db/schema')
    const { and, eq, isNotNull } = await import('drizzle-orm')
    return withDbUser(viewerId, async (db) => {
      const [row] = await db
        .select({ id: canonicalEntity.id, label: canonicalEntity.label, ownerId: canonicalEntity.userId, visibility: canonicalEntity.visibility, status: canonicalEntity.projectStatus })
        .from(canonicalEntity)
        .where(and(eq(canonicalEntity.id, entityId), isNotNull(canonicalEntity.projectStatus)))
        .limit(1)
      return row ? ({ ...row, status: row.status! } as TaskProject) : null
    })
  },
  async visible(viewerId) {
    const { withDbUser } = await import('$lib/server/db')
    const { canonicalEntity } = await import('$lib/server/db/schema')
    const { inArray } = await import('drizzle-orm')
    const { listTemporalEventsForUser, MAX_LIST_LIMIT } = await import('$lib/server/memory/temporal-event-list')
    return withDbUser(viewerId, async (db) => {
      const rows = (await db
        .select({ id: canonicalEntity.id, label: canonicalEntity.label, ownerId: canonicalEntity.userId, visibility: canonicalEntity.visibility, status: canonicalEntity.projectStatus })
        .from(canonicalEntity)
        .where(inArray(canonicalEntity.projectStatus, ['active', 'someday']))) as TaskProject[]
      const tasks = new Map<string, ProjectOwnTask[]>()
      for (const ownerId of new Set(rows.map((r) => r.ownerId))) {
        const { items } = await listTemporalEventsForUser({ userId: ownerId, status: 'all', includeTasks: true, range: 'all', limit: MAX_LIST_LIMIT })
        for (const item of items) {
          if (item.itemType !== 'task' || !item.projectEntityId) continue
          if (item.thoughtStatus !== 'open' && item.thoughtStatus !== 'completed') continue
          const own: ProjectOwnTask = {
            authorId: ownerId,
            status: item.thoughtStatus === 'open' ? 'open' : 'done',
            completedAt: item.completedAt ? new Date(item.completedAt) : null,
          }
          tasks.set(item.projectEntityId, [...(tasks.get(item.projectEntityId) ?? []), own])
        }
      }
      return rows.map((r) => ({ ...r, ownTasks: tasks.get(r.id) ?? [] }))
    })
  },
}

let deps: AssignedTaskDeps | null = null

export async function assignedTaskDeps(): Promise<AssignedTaskDeps> {
  if (deps) return deps
  const { appSql, createScopedDrizzle } = await import('$lib/server/db')
  const { dbMemberStore } = await import('$lib/server/members/db-store')
  const db = createScopedDrizzle(appSql)
  deps = {
    store: dbAssignedTaskStore(() => db),
    directory: {
      async get(id) {
        const m = await dbMemberStore.getMember(id)
        return m ? { id: m.id, name: m.name, email: m.email, kind: m.kind } : null
      },
      async list() {
        return (await dbMemberStore.listMembers()).map((m) => ({ id: m.id, name: m.name, email: m.email, kind: m.kind }))
      },
      async formerName(id) {
        const { formerMemberName } = await import('$lib/server/members/former')
        return formerMemberName(id)
      },
      privacy: livePrivacy,
    },
    projects: liveProjects,
    notify: liveTaskNotify,
    localeOf: async (userId) => (await import('$lib/server/members/language-db')).memberUiLocale(userId),
    // A task given to an AI co-worker queues its turn (plan/phase-ai-coworkers.md C6), through the co-workers'
    // port `coworkers.tasks` (an official module), looked up at call time. Co-workers not loaded: giving a
    // co-worker a task is refused before the task exists (port_unavailable), as when its turn cannot be queued.
    coworkerWork: async (e) => (await coworkersTasks()).work(e),
    coworkerDelegation: async (assigner, assigneeId) => (await coworkersTasks()).delegation(assigner, assigneeId),
  }
  return deps
}
