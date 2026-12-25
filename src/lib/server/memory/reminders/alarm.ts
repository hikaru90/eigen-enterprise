import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import type { ReminderDeps } from './service'
import { owedAlarm, reminderAlarmTag, REMINDERS_URL } from './service'

/**
 * Reminder alarms (Contribute a9c7441f: "reminders produce no notification/alarm"). The
 * notification tick (notification-dispatch-tick.ts) calls this: for every person with an
 * active reminder, each reminder that owes an alarm (service.ts owedAlarm — an occurrence fell
 * due, or a snooze ended, since the last alarm) is pushed to the person's devices once, and
 * notifiedAt records it. The in-app side is the bell's inbox (notifications/inbox-sources.ts),
 * which lists due reminders whether or not a device is registered. Without a device nothing is
 * pushed and the alarm counts as handled by the inbox; a push that fails is logged and retried
 * on the next tick.
 */

export type ReminderAlarmDeps = ReminderDeps & {
  /** Everyone with at least one active reminder (an admin read across people). */
  usersWithActiveReminders(): Promise<string[]>
  hasPushDevice(userId: string): Promise<boolean>
  push(userId: string, payload: { title: string; body: string; url: string; tag: string }): Promise<void>
  /** Reminders of theirs just fell due: the bell in their open tabs shows them now, device or not. */
  bell?: (userId: string) => Promise<void>
  /** The person's UI language for the push's words (live: their own, else the company's); absent = the ambient locale. */
  localeOf?: (userId: string) => Promise<Locale>
}

export type ReminderAlarmResult = { processed: number; sent: number; skipped: number; failed: number }

export async function dispatchReminderAlarms(d: ReminderAlarmDeps): Promise<ReminderAlarmResult> {
  const now = d.now ? d.now() : new Date()
  const result: ReminderAlarmResult = { processed: 0, sent: 0, skipped: 0, failed: 0 }
  for (const userId of await d.usersWithActiveReminders()) {
    const owed = (await d.store.list(userId)).flatMap((r) => {
      const alarm = owedAlarm(r, now)
      return alarm ? [{ r, alarm }] : []
    })
    if (owed.length === 0) continue
    await d.bell?.(userId)
    const device = await d.hasPushDevice(userId)
    const locale = device ? await d.localeOf?.(userId) : undefined
    for (const { r, alarm } of owed) {
      result.processed += 1
      if (device) {
        try {
          await d.push(userId, {
            title: r.title,
            body: r.note || m.graph_temporal_kind_reminder({}, { locale }),
            url: REMINDERS_URL,
            tag: reminderAlarmTag(r.id),
          })
          result.sent += 1
        } catch (err) {
          result.failed += 1
          console.error('[reminder-alarm] push failed', { reminderId: r.id, message: err instanceof Error ? err.message : String(err) })
          continue
        }
      } else {
        result.skipped += 1
      }
      await d.store.update(userId, r.id, { notifiedAt: alarm.at })
    }
  }
  return result
}

export async function liveReminderAlarmDeps(): Promise<ReminderAlarmDeps> {
  const [{ reminderDeps }, { createAdminSql }, { sendPushToUser }, { listPushSubscriptionsForUser }, { withDbUser }] = await Promise.all([
    import('./live'),
    import('$lib/server/job-queue/admin-db'),
    import('$lib/server/push/send'),
    import('$lib/server/push/subscription'),
    import('$lib/server/db'),
  ])
  return {
    ...(await reminderDeps()),
    async usersWithActiveReminders() {
      const sql = createAdminSql(1)
      try {
        const rows = await sql<Array<{ user_id: string }>>`SELECT DISTINCT user_id FROM reminders WHERE status = 'active'`
        return rows.map((r) => r.user_id)
      } finally {
        await sql.end()
      }
    },
    localeOf: async (userId) => (await import('$lib/server/members/language-db')).memberUiLocale(userId),
    hasPushDevice: async (userId) => (await withDbUser(userId, () => listPushSubscriptionsForUser(userId))).length > 0,
    bell: async (userId) => (await import('$lib/server/live/announce')).bellChanged(userId),
    async push(userId, payload) {
      const r = await withDbUser(userId, () => sendPushToUser(userId, payload))
      if (r.sent === 0) throw new Error(`No device took the push (${r.failed} failed: ${r.errors.join('; ')}).`)
    },
  }
}
