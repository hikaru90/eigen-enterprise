/**
 * The shape of the mail analytics (Owlery's dashboard-service EmailTimeSeriesPoint / ReputationMetrics) and
 * the pure parts: filling the days without mail with zeros, the totals, the rates. Shared by the server and
 * the Email pages (no server imports here).
 */

export const ANALYTICS_METRICS = ['sent', 'delivered', 'opened', 'clicked', 'bounced', 'complained'] as const
export type AnalyticsMetric = (typeof ANALYTICS_METRICS)[number]

export type MetricCounts = Record<AnalyticsMetric, number>

export type EmailTimeSeriesPoint = { date: string } & MetricCounts

export type EmailTimeSeries = { days: number; result: EmailTimeSeriesPoint[]; totalCounts: MetricCounts }

/** The periods the overview offers (Owlery: 7 and 30 days; 90 added for a quarter). */
export const ANALYTICS_PERIODS = [7, 30, 90] as const
export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number]

export const MAIL_KIND_FILTERS = ['all', 'transactional', 'marketing'] as const
export type MailKindFilter = (typeof MAIL_KIND_FILTERS)[number]

export const zeroCounts = (): MetricCounts => ({ sent: 0, delivered: 0, opened: 0, clicked: 0, bounced: 0, complained: 0 })

/** YYYY-MM-DD in UTC (the series' day boundary, as in Owlery). */
export const utcDate = (d: Date): string => d.toISOString().slice(0, 10)

/** The first day of a period of `days` days ending today: today minus `days` (so 7 → 8 points, as Owlery). */
export function periodStart(days: number, now: Date): Date {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  start.setUTCDate(start.getUTCDate() - days)
  return start
}

/** One point per day from periodStart to today, zeros where nothing happened, and the totals. */
export function fillSeries(rows: readonly { date: string; metric: AnalyticsMetric; n: number }[], days: number, now: Date): EmailTimeSeries {
  const byDate = new Map<string, MetricCounts>()
  for (const r of rows) {
    const counts = byDate.get(r.date) ?? zeroCounts()
    counts[r.metric] += r.n
    byDate.set(r.date, counts)
  }
  const result: EmailTimeSeriesPoint[] = []
  const start = periodStart(days, now)
  for (let i = 0; i <= days; i++) {
    const d = new Date(start)
    d.setUTCDate(start.getUTCDate() + i)
    const date = utcDate(d)
    result.push({ date, ...(byDate.get(date) ?? zeroCounts()) })
  }
  const totalCounts = zeroCounts()
  for (const p of result) for (const m of ANALYTICS_METRICS) totalCounts[m] += p[m]
  return { days, result, totalCounts }
}

/** Rates in percent of the count they are of (0 when there is nothing to divide by). */
export const percentOf = (part: number, whole: number): number => (whole > 0 ? (part / whole) * 100 : 0)

export type ReputationMetrics = {
  delivered: number
  hardBounced: number
  complained: number
  /** Hard bounces per delivered mail, in percent (Owlery's definition). */
  bounceRate: number
  complaintRate: number
}

export function reputationMetrics(delivered: number, hardBounced: number, complained: number): ReputationMetrics {
  return {
    delivered,
    hardBounced,
    complained,
    bounceRate: percentOf(hardBounced, delivered),
    complaintRate: percentOf(complained, delivered),
  }
}
