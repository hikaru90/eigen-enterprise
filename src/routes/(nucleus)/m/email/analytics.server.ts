import { mailAnalytics } from '../../../../lib/core-modules/email/platform/analytics/service'
import { ANALYTICS_PERIODS, type AnalyticsPeriod } from '../../../../lib/core-modules/email/platform/analytics/series'

/** The period (?days=7|30|90, default 30) and the sender (?sender=, one from-address) of an overview. */
export function analyticsQuery(url: URL): { days: AnalyticsPeriod; sender: string | undefined } {
  const raw = Number(url.searchParams.get('days'))
  const days = (ANALYTICS_PERIODS as readonly number[]).includes(raw) ? (raw as AnalyticsPeriod) : 30
  const sender = url.searchParams.get('sender')?.trim().toLowerCase()
  return { days, sender: sender && sender.includes('@') && sender.length <= 320 ? sender : undefined }
}

/**
 * One kind of mail's overview (Owlery's dashboard): the daily series, the rates and the senders. The caller
 * checked the person may see it (owner and admins: the same gate as the outbox of that kind).
 */
export async function loadAnalytics(url: URL, kind: 'transactional' | 'marketing') {
  const { days, sender } = analyticsQuery(url)
  const a = mailAnalytics()
  const [series, reputation, senders] = await Promise.all([
    a.timeSeries({ days, kind, ...(sender ? { sender } : {}) }),
    a.reputation({ kind, ...(sender ? { sender } : {}) }),
    a.senders({ days, kind }),
  ])
  return { days, sender: sender ?? '', series, reputation, senders }
}
