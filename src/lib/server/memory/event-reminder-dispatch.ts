import { eq } from 'drizzle-orm'
import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import { getDb, withDbUser } from '$lib/server/db'
import { eventReminderSchedule, pushSubscription } from '$lib/server/db/schema'
import {
  listDueEventReminders,
  type DueEventReminderRow,
} from '$lib/server/memory/notification-dispatch-admin'
import { getUserEventNotificationPrefs } from '$lib/server/memory/user-timezone'
import { memberUiLocale } from '$lib/server/members/language-db'
import { queueNotificationEmail } from '$lib/server/notify/notification-email'
import { sendPushToUser } from '$lib/server/push/send'

const CATCHUP_WINDOW_MS = 24 * 60 * 60 * 1000

type L = { locale: Locale }
const KIND_LABELS: Record<string, (o: L) => string> = {
  deadline: (o) => m.graph_temporal_kind_deadline({}, o),
  appointment: (o) => m.graph_temporal_kind_appointment({}, o),
  milestone: (o) => m.graph_temporal_kind_milestone({}, o),
  period: (o) => m.graph_temporal_kind_period({}, o),
  reminder: (o) => m.graph_temporal_kind_reminder({}, o),
  inferred_event: (o) => m.graph_temporal_kind_inferred_event({}, o),
}

export type DispatchRemindersResult = {
  processed: number
  sent: number
  skipped: number
  failed: number
}

export async function dispatchDueEventReminders(
  now = new Date(),
): Promise<DispatchRemindersResult> {
  const dueRows = await listDueEventReminders(now)

  const result: DispatchRemindersResult = {
    processed: dueRows.length,
    sent: 0,
    skipped: 0,
    failed: 0,
  }

  for (const row of dueRows) {
    await withDbUser(row.userId, async () => {
      await dispatchOneEventReminder(row, now, result)
    })
  }

  return result
}

async function dispatchOneEventReminder(
  row: DueEventReminderRow,
  now: Date,
  result: DispatchRemindersResult,
): Promise<void> {
  const eventStarted = row.startAt ? row.startAt.getTime() <= now.getTime() : false
  const missedBy = now.getTime() - row.fireAt.getTime()

  if (row.lifecycleStatus !== 'open' || eventStarted) {
    await markSchedule(row.scheduleId, 'skipped')
    result.skipped += 1
    return
  }

  if (missedBy > CATCHUP_WINDOW_MS) {
    await markSchedule(row.scheduleId, 'skipped')
    result.skipped += 1
    return
  }

  const prefs = await getUserEventNotificationPrefs(row.userId)
  // An explicit "remind me" (kind === 'reminder') IS the user's consent — it
  // bypasses the eventNotificationsEnabled pref. The flag still governs all
  // other kinds.
  if (!prefs.eventNotificationsEnabled && row.kind !== 'reminder') {
    await markSchedule(row.scheduleId, 'skipped')
    result.skipped += 1
    return
  }

  const subs = await getDb()
    .select({ id: pushSubscription.id })
    .from(pushSubscription)
    .where(eq(pushSubscription.userId, row.userId))
    .limit(1)

  const o: L = { locale: await memberUiLocale(row.userId) }
  const title = KIND_LABELS[row.kind]?.(o) ?? m.graph_temporal_kind_inferred_event({}, o)
  const body = m.event_reminder_push_body({ minutes: row.leadMinutes, summary: row.semanticSummary }, o)
  const url = `/m/memory/projects?event=${row.temporalEventId}#todos`
  const tag = `event-${row.temporalEventId}-${row.leadMinutes}`

  // Push and email are independent channels: each channel failure is logged
  // without preventing the other. A dispatch counts as sent if at least one
  // channel succeeded, and failed only when both did.
  let pushFailed = false
  let emailFailed = false

  if (subs.length > 0) {
    try {
      await sendPushToUser(row.userId, { title, body, url, tag })
    } catch (err) {
      pushFailed = true
      console.error('[event-reminder-dispatch] push failed', {
        scheduleId: row.scheduleId,
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }

  try {
    await queueNotificationEmail(row.userId, { title, body, url, tag }, 'event_reminder')
  } catch (err) {
    emailFailed = true
    console.error('[event-reminder-dispatch] email failed', {
      scheduleId: row.scheduleId,
      message: err instanceof Error ? err.message : String(err),
    })
  }

  if (pushFailed && emailFailed) {
    await markSchedule(row.scheduleId, 'skipped')
    result.failed += 1
    return
  }

  await markSchedule(row.scheduleId, 'sent')
  result.sent += 1
}

async function markSchedule(scheduleId: string, status: 'sent' | 'skipped'): Promise<void> {
  await getDb()
    .update(eventReminderSchedule)
    .set({
      status,
      sentAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(eventReminderSchedule.id, scheduleId))
}
