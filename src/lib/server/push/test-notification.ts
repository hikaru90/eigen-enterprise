import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import type { NotificationsPort, TestNotificationResult } from '$lib/kernel/notification-tools'
import { withDbUser } from '$lib/server/db'
import {
  loadNotificationSettings,
  parseNotificationSettingsBody,
  saveNotificationSettings,
} from '$lib/server/settings/notification-settings'
import { sendPushToUser, type PushNotificationPayload } from './send'
import { listPushDevicesForUser } from './subscription'

/**
 * The person's own notification devices and the test notification: one
 * effect for Settings → Account → Notifications (/api/push/test) and the
 * registry tools notifications.devices / notifications.test. Always read and
 * sent in the person's own RLS scope.
 */

/** The test notification in the person's language. */
export function testNotification(locale: Locale): PushNotificationPayload {
  return {
    title: m.push_test_title({}, { locale }),
    body: m.push_test_body({}, { locale }),
    url: '/settings',
    tag: 'eigen-test',
  }
}

/** Throws when nothing was delivered: no device (or not that one), or every push service refused. */
export async function sendTestNotification(userId: string, deviceId?: string): Promise<TestNotificationResult> {
  const { memberUiLocale } = await import('$lib/server/members/language-db')
  const payload = testNotification(await memberUiLocale(userId))
  const r = await withDbUser(userId, () =>
    sendPushToUser(userId, payload, deviceId === undefined ? {} : { deviceId }),
  )
  return { sent: r.sent, failed: r.failed, removed: r.removed }
}

/** The devices and settings half of the port; the inbox half is wired in admin-bootstrap.ts. */
export const liveNotificationsPort: Omit<NotificationsPort, 'inbox' | 'markRead'> = {
  devices: (userId) => withDbUser(userId, () => listPushDevicesForUser(userId)),
  sendTest: sendTestNotification,
  loadSettings: loadNotificationSettings,
  // The same parse and save as /api/settings/notifications and /m/memory/settings ?/settings.
  saveSettings: (userId, input) => saveNotificationSettings(userId, parseNotificationSettingsBody(input)),
}
