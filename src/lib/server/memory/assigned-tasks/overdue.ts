import type { AppDatabase } from '$lib/server/db/context'
import { segmentOf } from '$lib/memory/task-rows'

/**
 * `tasks.overdue`: an open assigned task whose due day ended in its assignee's time zone (the rule the
 * Tasks page shows Overdue by). Checked by the notification tick (notification-dispatch-tick.ts), told
 * once per task and due day: the claim on the task (overdue_announced_for, migration 0310) and the event
 * are one transaction, so a restart or a second app process neither repeats nor loses it.
 */

export type OverdueCandidate = { id: string; assigneeId: string; dueOn: string }

export type OverdueTaskDeps = {
  /** Open tasks due before this day whose due day was not announced yet. */
  candidates(beforeDay: string): Promise<OverdueCandidate[]>
  zoneOf(userId: string): Promise<string>
  /** Claims the task's due day and emits the event, together; false = someone else did, or it changed. */
  announce(task: OverdueCandidate): Promise<boolean>
  now?: () => Date
}

/** The furthest any time zone is ahead of UTC: no due day ends earlier than that anywhere. */
const FURTHEST_AHEAD_MS = 14 * 60 * 60_000

/** How many tasks were announced. A task that fails is logged and comes again with the next tick. */
export async function announceOverdueTasks(d: OverdueTaskDeps): Promise<number> {
  const now = d.now?.() ?? new Date()
  const zones = new Map<string, string>()
  let announced = 0
  for (const task of await d.candidates(new Date(now.getTime() + FURTHEST_AHEAD_MS).toISOString().slice(0, 10))) {
    try {
      const zone = zones.get(task.assigneeId) ?? (await d.zoneOf(task.assigneeId))
      zones.set(task.assigneeId, zone)
      if (segmentOf('open', task.dueOn, now, zone) !== 'overdue') continue
      if (await d.announce(task)) announced += 1
    } catch (err) {
      console.error('[assigned-tasks] tasks.overdue was not emitted; the next tick tries again', { taskId: task.id, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return announced
}

/** The two database steps, over assigned_tasks and kernel_events. */
export function dbOverdueTasks(db: () => AppDatabase): Pick<OverdueTaskDeps, 'candidates' | 'announce'> {
  const load = async () => {
    const [orm, { assignedTasks }] = await Promise.all([import('drizzle-orm'), import('$lib/server/db/assigned-tasks.schema')])
    return { ...orm, t: assignedTasks }
  }
  return {
    async candidates(beforeDay) {
      const { and, eq, lt, sql, t } = await load()
      const rows = await db()
        .select({ id: t.id, assigneeId: t.assigneeId, dueOn: t.dueOn })
        .from(t)
        .where(and(eq(t.status, 'open'), lt(t.dueOn, beforeDay), sql`${t.overdueAnnouncedFor} IS DISTINCT FROM ${t.dueOn}`))
      return rows as OverdueCandidate[]
    },
    async announce(task) {
      const [{ and, eq, sql, t }, { DbEventSink }, { emitKernelEvent }, { moduleSource }] = await Promise.all([
        load(),
        import('$lib/kernel/db-stores'),
        import('$lib/kernel/events'),
        import('$lib/kernel/cloudevents'),
      ])
      return db().transaction(async (tx) => {
        const claimed = await tx
          .update(t)
          .set({ overdueAnnouncedFor: task.dueOn })
          .where(and(eq(t.id, task.id), eq(t.status, 'open'), eq(t.dueOn, task.dueOn), sql`${t.overdueAnnouncedFor} IS DISTINCT FROM ${t.dueOn}`))
          .returning({ assigneeId: t.assigneeId })
        if (!claimed[0]) return false
        await emitKernelEvent(new DbEventSink(tx as unknown as AppDatabase), {
          type: 'tasks.overdue',
          source: moduleSource('memory'),
          payload: { taskId: task.id, assigneeId: claimed[0].assigneeId },
        })
        return true
      })
    },
  }
}

export async function liveOverdueTaskDeps(): Promise<OverdueTaskDeps> {
  const [{ companyDb, withDbUser }, { getUserPreferredTimezone }] = await Promise.all([import('$lib/server/db'), import('$lib/server/memory/user-timezone')])
  return {
    ...dbOverdueTasks(companyDb),
    // The tick runs outside any request: the person's zone is read in a context of their own.
    zoneOf: (userId) => withDbUser(userId, () => getUserPreferredTimezone(userId)),
  }
}
