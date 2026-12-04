import { describe, expect, it } from 'vitest'
import { lintNight } from './night'

/** The nightly lint runs once per company night, at the company owner's overnight time (next to consolidation). */
describe('lint night', () => {
  const at2 = { timezone: 'Europe/Berlin', runHour: 2, runMinute: 0 }

  it('is due from the owner’s overnight time on, for that calendar night', () => {
    expect(lintNight(new Date('2026-12-03T00:30:00Z'), at2)).toBeNull() // 01:30 Berlin
    expect(lintNight(new Date('2026-12-03T01:00:00Z'), at2)).toBe('2026-12-03') // 02:00 Berlin
    expect(lintNight(new Date('2026-12-03T20:00:00Z'), at2)).toBe('2026-12-03')
    expect(lintNight(new Date('2026-12-03T23:30:00Z'), at2)).toBeNull() // 00:30 next day, before 02:00
  })

  it('follows the timezone', () => {
    expect(lintNight(new Date('2026-12-03T02:00:00Z'), { timezone: 'UTC', runHour: 2, runMinute: 0 })).toBe('2026-12-03')
    expect(lintNight(new Date('2026-12-03T02:00:00Z'), { timezone: 'America/New_York', runHour: 2, runMinute: 0 })).toBe('2026-12-02') // 21:00 on the 2nd
    expect(lintNight(new Date('2026-12-03T06:00:00Z'), { timezone: 'America/New_York', runHour: 2, runMinute: 0 })).toBeNull() // 01:00 on the 3rd
  })
})
