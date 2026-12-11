import { describe, expect, it } from 'vitest'
import { fillSeries, periodStart, reputationMetrics } from './series'

/** Owlery's dashboard-service tests, on the pure part (the SQL: service.integration.spec.ts). */
const now = new Date('2026-12-10T15:30:00Z')

describe('the email time series', () => {
  it('returns 8 data points for 7 days with missing days filled with zeros', () => {
    const s = fillSeries([{ date: '2026-12-08', metric: 'sent', n: 3 }], 7, now)
    expect(s.result).toHaveLength(8)
    expect(s.result[0]!.date).toBe('2026-12-03')
    expect(s.result.at(-1)!.date).toBe('2026-12-10')
    expect(s.result.find((p) => p.date === '2026-12-08')).toMatchObject({ sent: 3, delivered: 0 })
    expect(s.result.filter((p) => p.sent === 0)).toHaveLength(7)
  })

  it('returns 31 data points for 30 days and sums the totals', () => {
    const s = fillSeries(
      [
        { date: '2026-12-10', metric: 'sent', n: 2 },
        { date: '2026-12-09', metric: 'sent', n: 1 },
        { date: '2026-12-09', metric: 'opened', n: 1 },
        { date: '2026-11-01', metric: 'sent', n: 99 },
      ],
      30,
      now,
    )
    expect(s.result).toHaveLength(31)
    // A day outside the period is not counted.
    expect(s.totalCounts).toEqual({ sent: 3, delivered: 0, opened: 1, clicked: 0, bounced: 0, complained: 0 })
  })

  it('days are UTC days', () => {
    expect(periodStart(7, new Date('2026-12-10T23:59:00Z')).toISOString()).toBe('2026-12-03T00:00:00.000Z')
  })
})

describe('reputation metrics', () => {
  it('computes rates per delivered mail in percent', () => {
    expect(reputationMetrics(200, 4, 1)).toEqual({ delivered: 200, hardBounced: 4, complained: 1, bounceRate: 2, complaintRate: 0.5 })
  })
  it('returns zero rates when nothing was delivered', () => {
    expect(reputationMetrics(0, 3, 1)).toMatchObject({ bounceRate: 0, complaintRate: 0 })
  })
})
