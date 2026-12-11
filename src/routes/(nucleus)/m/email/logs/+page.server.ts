import type { Actions, PageServerLoad } from './$types'
import { mailAnalytics } from '../../../../../lib/core-modules/email/platform/analytics/service'
import { emailPlatform } from '../../../../../lib/core-modules/email/platform/service'
import {
  MESSAGE_STATUSES,
  type MessageStatus,
} from '../../../../../lib/core-modules/email/platform/status'
import { act, field, requireAdmin, requireMember } from '../access.server'

const PAGE = 50

/**
 * Email › Logs: the queue that sends (Owlery's worker status, 2026-12-10: running / paused / offline, jobs per
 * kind, failures; admins pause, resume, retry) and every mail the company sent, newest first, filterable by
 * status and recipient/subject.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
  await requireMember(locals)
  const queue = await mailAnalytics().status()
  const rawStatus = url.searchParams.get('status') ?? ''
  const status = (MESSAGE_STATUSES as readonly string[]).includes(rawStatus)
    ? (rawStatus as MessageStatus)
    : undefined
  const search = url.searchParams.get('q')?.trim() || undefined
  const beforeRaw = url.searchParams.get('before')
  const before = beforeRaw && !Number.isNaN(Date.parse(beforeRaw)) ? new Date(beforeRaw) : undefined
  const rows = await emailPlatform().store.listMessages({ status, search, before, limit: PAGE + 1 })
  const page = rows.slice(0, PAGE)
  return {
    queue,
    filter: { status: status ?? '', q: search ?? '' },
    messages: page.map((m) => ({
      id: m.id,
      to: m.toAddress,
      from: m.fromAddress,
      subject: m.subject,
      status: m.status,
      source: m.source,
      apiKeyName: m.apiKeyName,
      createdAt: m.createdAt.toISOString(),
      scheduledAt: m.scheduledAt?.toISOString() ?? null,
    })),
    older: rows.length > PAGE ? page[page.length - 1]!.createdAt.toISOString() : null,
  }
}

/** The queue panel (email.queue_pause / email.queue_resume / email.queue_retry_failed). */
export const actions: Actions = {
  queuePause: async ({ locals }) => {
    const me = await requireAdmin(locals)
    return act('queue', 'Pausing the email queue', async () => {
      await mailAnalytics().pause(me.userId)
      return {}
    })
  },
  queueResume: async ({ locals }) => {
    await requireAdmin(locals)
    return act('queue', 'Resuming the email queue', async () => {
      await mailAnalytics().resume()
      return {}
    })
  },
  queueRetry: async ({ locals, request }) => {
    await requireAdmin(locals)
    const jobId = field(await request.formData(), 'jobId') || undefined
    return act('queue', 'Retrying failed email jobs', async () => ({ retried: await mailAnalytics().retryFailed(jobId) }))
  },
}
