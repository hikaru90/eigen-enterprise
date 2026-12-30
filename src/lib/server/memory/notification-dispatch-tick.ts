import { dispatchDueFollowUps, type FollowUpDispatchResult } from '$lib/server/assistant/follow-ups'
import { raceWithTimeout } from '$lib/server/async/race-with-timeout'
import { dispatchDueDailySummaries } from '$lib/server/memory/daily-summary-dispatch'
import { dispatchDueEventReminders } from '$lib/server/memory/event-reminder-dispatch'
import { dispatchReminderAlarms, liveReminderAlarmDeps } from '$lib/server/memory/reminders/alarm'
import { announceOverdueTasks, liveOverdueTaskDeps } from '$lib/server/memory/assigned-tasks/overdue'
import { pluginOn } from '$lib/server/plugins/background'

export type NotificationDispatchTickResult = {
  eventReminders: Awaited<ReturnType<typeof dispatchDueEventReminders>>
  dailySummaries: Awaited<ReturnType<typeof dispatchDueDailySummaries>>
  /** Memory › Reminders: one push per due occurrence (reminders/alarm.ts). */
  reminderAlarms: Awaited<ReturnType<typeof dispatchReminderAlarms>>
  /** `tasks.overdue` events emitted for assigned tasks (assigned-tasks/overdue.ts). */
  overdueTasks: number
  /** The assistant's due follow-ups (wish 8ec921d9) — the assistant's, not Memory's: they run with Memory off too. */
  followUps: FollowUpDispatchResult
}

/** Abort a stuck tick so the in-process guard cannot block the loop for hours. */
export const NOTIFICATION_DISPATCH_TICK_TIMEOUT_MS = 5 * 60 * 1000

let ticking = false

/** A run that dispatched nothing (Memory switched off). */
const NONE = { processed: 0, sent: 0, skipped: 0, failed: 0 }

async function runFollowUps(): Promise<FollowUpDispatchResult> {
  if (!(await pluginOn('assistant', 'assistant follow-ups'))) return { processed: 0, delivered: 0, failed: 0 }
  const { liveFollowUpDispatchDeps } = await import('$lib/server/assistant/follow-ups-live')
  const result = await dispatchDueFollowUps(await liveFollowUpDispatchDeps())
  if (result.processed > 0) console.info('[notification-dispatch] follow-ups', result)
  return result
}

async function runTickBody(): Promise<NotificationDispatchTickResult> {
  const followUpsRun = runFollowUps()
  // Reminders and daily summaries are Memory's (its tasks and events): off while Memory is off.
  if (!(await pluginOn('memory', 'event reminders and daily summaries'))) {
    return { eventReminders: { ...NONE }, dailySummaries: { ...NONE }, reminderAlarms: { ...NONE }, overdueTasks: 0, followUps: await followUpsRun }
  }
  const startedAt = Date.now()
  const [eventReminders, dailySummaries, reminderAlarms, overdueTasks, followUps] = await Promise.all([
    dispatchDueEventReminders(),
    dispatchDueDailySummaries(),
    liveReminderAlarmDeps().then(dispatchReminderAlarms),
    liveOverdueTaskDeps().then(announceOverdueTasks),
    followUpsRun,
  ])

  const hasActivity =
    eventReminders.sent > 0 ||
    eventReminders.failed > 0 ||
    dailySummaries.sent > 0 ||
    dailySummaries.failed > 0 ||
    reminderAlarms.sent > 0 ||
    reminderAlarms.failed > 0 ||
    overdueTasks > 0

  if (hasActivity) {
    console.info('[notification-dispatch] tick', {
      durationMs: Date.now() - startedAt,
      eventReminders,
      dailySummaries,
      reminderAlarms,
      overdueTasks,
    })
  }

  return { eventReminders, dailySummaries, reminderAlarms, overdueTasks, followUps }
}

/** Dispatch due event reminders and daily summaries (same work as POST /api/admin/dispatch-reminders). */
export async function tickNotificationDispatch(
  timeoutMs: number = NOTIFICATION_DISPATCH_TICK_TIMEOUT_MS,
): Promise<NotificationDispatchTickResult | null> {
  if (ticking) {
    console.warn('[notification-dispatch] tick skipped — previous tick still running')
    return null
  }

  ticking = true
  try {
    return await raceWithTimeout('notification-dispatch tick', runTickBody, timeoutMs)
  } finally {
    ticking = false
  }
}
