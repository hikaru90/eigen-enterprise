import { and, eq, inArray } from 'drizzle-orm'
import { m } from '$lib/paraglide/messages.js'
import {
  DEFAULT_TIMEZONE_OFFSET_MINUTES,
  ianaFromOffsetMinutes,
  nearestOptionOffset,
  offsetMinutesForUiPreference,
} from '$lib/i18n/timezone-offset'
import { getDb } from '$lib/server/db'
import { userPreference } from '$lib/server/db/schema'
import { resyncAllReminderSchedulesForUser } from '$lib/server/memory/resync-event-reminders'
import {
  formatMinutesLocal,
  parseTimeLocalToMinutes,
} from '$lib/server/memory/timeline-today-server'

export type NotificationSettingsInput = {
  timezoneOffsetMinutes: number
  eventNotificationsEnabled: boolean
  eventReminderLeadMinutes: number
  dailySummaryEnabled: boolean
  dailySummaryTimeLocal: string
  /** Mails about tasks (given to the person, or given out by them and completed). Left out: unchanged. */
  taskEmailsEnabled?: boolean
  /** Toasts when a colleague closes a task. Left out: unchanged. */
  taskClosureToastsEnabled?: boolean
  /** A jingle + notification when people are already in a scheduled call I am invited to and I am not. Left out: unchanged. */
  callWaitingAlertsEnabled?: boolean
  /** A notification (bell + devices) for every new mail in the inbox of a mailbox of mine (wish 30d8194f). Left out: unchanged. */
  newMailNotificationsEnabled?: boolean
}

export type NotificationSettingsStored = Required<NotificationSettingsInput>
export type NotificationSettingsSaved = NotificationSettingsStored & {
  message: string
}

export function parseNotificationSettingsBody(body: unknown): NotificationSettingsInput {
  const o = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}

  const parsedOffset = Number(o.timezoneOffsetMinutes)
  const timezoneOffsetMinutes = Number.isFinite(parsedOffset)
    ? nearestOptionOffset(parsedOffset)
    : DEFAULT_TIMEZONE_OFFSET_MINUTES

  const eventNotificationsEnabled = o.eventNotificationsEnabled === true

  const eventReminderLeadMinutes = Number(o.eventReminderLeadMinutes)
  if (!Number.isFinite(eventReminderLeadMinutes) || eventReminderLeadMinutes < 1) {
    throw new Error('Reminder lead time must be at least 1 minute.')
  }

  const dailySummaryEnabled = o.dailySummaryEnabled === true

  const dailySummaryTimeLocal =
    typeof o.dailySummaryTimeLocal === 'string' ? o.dailySummaryTimeLocal.trim() : '08:00'
  const dailySummaryMinutesLocal = parseTimeLocalToMinutes(dailySummaryTimeLocal)
  if (dailySummaryMinutesLocal === null) {
    throw new Error('Daily summary time must be HH:MM (24-hour).')
  }

  return {
    timezoneOffsetMinutes,
    eventNotificationsEnabled,
    eventReminderLeadMinutes,
    dailySummaryEnabled,
    dailySummaryTimeLocal: formatMinutesLocal(dailySummaryMinutesLocal),
    ...(typeof o.taskEmailsEnabled === 'boolean' ? { taskEmailsEnabled: o.taskEmailsEnabled } : {}),
    ...(typeof o.taskClosureToastsEnabled === 'boolean' ? { taskClosureToastsEnabled: o.taskClosureToastsEnabled } : {}),
    ...(typeof o.callWaitingAlertsEnabled === 'boolean' ? { callWaitingAlertsEnabled: o.callWaitingAlertsEnabled } : {}),
    ...(typeof o.newMailNotificationsEnabled === 'boolean' ? { newMailNotificationsEnabled: o.newMailNotificationsEnabled } : {}),
  }
}

export async function saveNotificationSettings(
  userId: string,
  input: NotificationSettingsInput,
): Promise<NotificationSettingsSaved> {
  const preferredTimezone = ianaFromOffsetMinutes(input.timezoneOffsetMinutes)
  const dailySummaryMinutesLocal = parseTimeLocalToMinutes(input.dailySummaryTimeLocal)
  if (dailySummaryMinutesLocal === null) {
    throw new Error('Daily summary time must be HH:MM (24-hour).')
  }

  const [existing] = await getDb()
    .select({
      preferredTimezone: userPreference.preferredTimezone,
      preferredTimezoneOffsetMinutes: userPreference.preferredTimezoneOffsetMinutes,
      eventNotificationsEnabled: userPreference.eventNotificationsEnabled,
      eventReminderLeadMinutes: userPreference.eventReminderLeadMinutes,
      taskEmailsEnabled: userPreference.taskEmailsEnabled,
      taskClosureToastsEnabled: userPreference.taskClosureToastsEnabled,
      callWaitingAlertsEnabled: userPreference.callWaitingAlertsEnabled,
      newMailNotificationsEnabled: userPreference.newMailNotificationsEnabled,
    })
    .from(userPreference)
    .where(eq(userPreference.userId, userId))
    .limit(1)

  const taskEmailsEnabled = input.taskEmailsEnabled ?? existing?.taskEmailsEnabled ?? true
  const taskClosureToastsEnabled = input.taskClosureToastsEnabled ?? existing?.taskClosureToastsEnabled ?? true
  const callWaitingAlertsEnabled = input.callWaitingAlertsEnabled ?? existing?.callWaitingAlertsEnabled ?? true
  const newMailNotificationsEnabled = input.newMailNotificationsEnabled ?? existing?.newMailNotificationsEnabled ?? true

  await getDb()
    .insert(userPreference)
    .values({
      userId,
      preferredTimezone: preferredTimezone || null,
      preferredTimezoneOffsetMinutes: input.timezoneOffsetMinutes,
      eventNotificationsEnabled: input.eventNotificationsEnabled,
      eventReminderLeadMinutes: input.eventReminderLeadMinutes,
      dailySummaryEnabled: input.dailySummaryEnabled,
      dailySummaryMinutesLocal,
      taskEmailsEnabled,
      taskClosureToastsEnabled,
      callWaitingAlertsEnabled,
      newMailNotificationsEnabled,
    })
    .onConflictDoUpdate({
      target: userPreference.userId,
      set: {
        preferredTimezone: preferredTimezone || null,
        preferredTimezoneOffsetMinutes: input.timezoneOffsetMinutes,
        eventNotificationsEnabled: input.eventNotificationsEnabled,
        eventReminderLeadMinutes: input.eventReminderLeadMinutes,
        dailySummaryEnabled: input.dailySummaryEnabled,
        dailySummaryMinutesLocal,
        taskEmailsEnabled,
        taskClosureToastsEnabled,
        callWaitingAlertsEnabled,
        newMailNotificationsEnabled,
        updatedAt: new Date(),
      },
    })

  const reminderFieldsChanged =
    (existing?.eventNotificationsEnabled ?? false) !== input.eventNotificationsEnabled ||
    (existing?.eventReminderLeadMinutes ?? 10) !== input.eventReminderLeadMinutes ||
    (existing?.preferredTimezone?.trim() ?? '') !== (preferredTimezone || '') ||
    (existing?.preferredTimezoneOffsetMinutes ?? null) !== input.timezoneOffsetMinutes

  let syncMessage = ''
  if (reminderFieldsChanged) {
    const synced = await resyncAllReminderSchedulesForUser(userId)
    syncMessage = input.eventNotificationsEnabled
      ? ` ${m.notification_settings_synced({ count: synced })}`
      : ` ${m.notification_settings_cleared({ count: synced })}`
  }

  return {
    ...input,
    taskEmailsEnabled,
    taskClosureToastsEnabled,
    callWaitingAlertsEnabled,
    newMailNotificationsEnabled,
    message: `${m.notification_settings_saved()}${syncMessage}`,
  }
}

/**
 * The stored reminder/summary settings in the shape the form edits (defaults
 * when nothing is stored yet). Read by the Memory page's settings section.
 */
export async function loadNotificationSettings(userId: string): Promise<NotificationSettingsStored> {
  const [row] = await getDb()
    .select({
      preferredTimezone: userPreference.preferredTimezone,
      preferredTimezoneOffsetMinutes: userPreference.preferredTimezoneOffsetMinutes,
      eventNotificationsEnabled: userPreference.eventNotificationsEnabled,
      eventReminderLeadMinutes: userPreference.eventReminderLeadMinutes,
      dailySummaryEnabled: userPreference.dailySummaryEnabled,
      dailySummaryMinutesLocal: userPreference.dailySummaryMinutesLocal,
      taskEmailsEnabled: userPreference.taskEmailsEnabled,
      taskClosureToastsEnabled: userPreference.taskClosureToastsEnabled,
      callWaitingAlertsEnabled: userPreference.callWaitingAlertsEnabled,
      newMailNotificationsEnabled: userPreference.newMailNotificationsEnabled,
    })
    .from(userPreference)
    .where(eq(userPreference.userId, userId))
    .limit(1)
  return {
    timezoneOffsetMinutes:
      offsetMinutesForUiPreference(row?.preferredTimezone, row?.preferredTimezoneOffsetMinutes) ??
      DEFAULT_TIMEZONE_OFFSET_MINUTES,
    eventNotificationsEnabled: row?.eventNotificationsEnabled ?? false,
    eventReminderLeadMinutes: row?.eventReminderLeadMinutes ?? 10,
    dailySummaryEnabled: row?.dailySummaryEnabled ?? false,
    dailySummaryTimeLocal: formatMinutesLocal(row?.dailySummaryMinutesLocal ?? 480),
    taskEmailsEnabled: row?.taskEmailsEnabled ?? true,
    taskClosureToastsEnabled: row?.taskClosureToastsEnabled ?? true,
    callWaitingAlertsEnabled: row?.callWaitingAlertsEnabled ?? true,
    newMailNotificationsEnabled: row?.newMailNotificationsEnabled ?? true,
  }
}

/** Whether the person wants the "people are waiting in your call" alert (default on). */
export async function loadCallWaitingAlertsEnabled(userId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ on: userPreference.callWaitingAlertsEnabled })
    .from(userPreference)
    .where(eq(userPreference.userId, userId))
    .limit(1)
  return row?.on ?? true
}

/** Of these people, the ones who want a notification for new mail (default on: no row, or the column on). */
export async function usersWantingNewMailNotifications(userIds: readonly string[]): Promise<string[]> {
  if (userIds.length === 0) return []
  const off = await getDb()
    .select({ userId: userPreference.userId })
    .from(userPreference)
    .where(and(inArray(userPreference.userId, [...userIds]), eq(userPreference.newMailNotificationsEnabled, false)))
  const muted = new Set(off.map((r) => r.userId))
  return userIds.filter((id) => !muted.has(id))
}
