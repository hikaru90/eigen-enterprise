import { eq } from 'drizzle-orm'
import { m } from '$lib/paraglide/messages.js'
import { authDb } from '$lib/server/db/auth-db'
import { user } from '$lib/server/db/auth.schema'
import { userPreference } from '$lib/server/db/brain.schema'
import { env } from '$lib/server/env/private-env'
import { companyMail } from '$lib/server/mail'
import { memberUiLocale } from '$lib/server/members/language-db'
import type { PushNotificationPayload } from '$lib/server/push/send'

const EIGEN_SUBJECT_PREFIX = '[Eigen]'

/** Where a person turns each kind of these mails off. */
const SETTINGS_PATH = '/m/memory/settings'

/**
 * What a mail is about; each kind has its switch under SETTINGS_PATH. Event reminders and the daily
 * summary are switched where they are dispatched, task mails here (the push still goes out).
 */
export type NotificationEmailKind = 'event_reminder' | 'daily_summary' | 'task'

const WHY = {
  event_reminder: m.notification_email_why_event_reminder,
  daily_summary: m.notification_email_why_daily_summary,
  task: m.notification_email_why_task,
} as const

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Best-effort transactional email mirror of a push notification.
 *
 * Every mail says why it came and links the settings that turn its kind off.
 *
 * Email is a secondary channel: when company email is not set up or the user has
 * no email address, this is a no-op. Send failures are logged, never thrown —
 * matching the fire-and-forget pattern in `src/lib/server/auth.ts`.
 */
export async function queueNotificationEmail(
  userId: string,
  payload: PushNotificationPayload,
  kind: NotificationEmailKind,
): Promise<void> {
  const mail = companyMail()
  if (!(await mail.isConfigured())) return

  const [row] = await authDb
    .select({ email: user.email, kind: user.kind, taskEmails: userPreference.taskEmailsEnabled })
    .from(user)
    .leftJoin(userPreference, eq(userPreference.userId, user.id))
    .where(eq(user.id, userId))
    .limit(1)
  // An AI co-worker's address is a reserved .invalid one, never a mailbox (plan/phase-ai-coworkers.md §3).
  if (row?.kind === 'coworker') return
  const to = row?.email
  if (!to) return
  if (kind === 'task' && row.taskEmails === false) return

  const subject = `${EIGEN_SUBJECT_PREFIX} ${payload.title}`
  const link = payload.url ?? '/'
  const absoluteUrl = /^https?:\/\//i.test(link) ? link : new URL(link, env.ORIGIN).href

  const locale = await memberUiLocale(userId)
  const why = WHY[kind]({}, { locale })
  const settings = m.notification_email_settings({}, { locale })
  const settingsUrl = new URL(SETTINGS_PATH, env.ORIGIN).href

  const openLine = m.notification_email_open_line({ url: absoluteUrl }, { locale })
  const text = `${payload.title}\n\n${payload.body}\n\n${openLine}\n\n${why}\n${settings}: ${settingsUrl}`
  const html = [
    `<p style="font-size:16px;font-weight:600;margin:0 0 12px">${escapeHtml(payload.title)}</p>`,
    `<p style="margin:0 0 16px;white-space:pre-line">${escapeHtml(payload.body)}</p>`,
    `<p><a href="${escapeHtml(absoluteUrl)}">${escapeHtml(m.notification_email_open_link({}, { locale }))}</a></p>`,
    `<p style="margin:24px 0 0;font-size:13px;color:#666">${escapeHtml(why)} <a href="${escapeHtml(settingsUrl)}">${escapeHtml(settings)}</a></p>`,
  ].join('')

  void mail.send({ to, subject, html, text }).catch((err) => {
    console.error('[notification-email] send failed', {
      userId,
      to,
      subject,
      error: err instanceof Error ? err.message : String(err),
    })
  })
}
