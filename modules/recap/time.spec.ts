import { describe, expect, it } from 'vitest'
import { assertTimeZone, dayRange, isDue, localClock, localTime } from './time'

describe('localClock', () => {
  it('is the day and minute of the member’s own zone', () => {
    // 06:30 UTC on 3 Dec = 07:30 in Berlin (winter, UTC+1), still 2 Dec 22:30 in Los Angeles.
    const now = new Date('2026-12-03T06:30:00Z')
    expect(localClock(now, 'Europe/Berlin')).toEqual({ day: '2026-12-03', minutes: 7 * 60 + 30 })
    expect(localClock(now, 'America/Los_Angeles')).toEqual({ day: '2026-12-02', minutes: 22 * 60 + 30 })
  })

  it('midnight is minute 0, not 24:00', () => {
    expect(localClock(new Date('2026-12-02T23:00:00Z'), 'Europe/Berlin')).toEqual({ day: '2026-12-03', minutes: 0 })
  })
})

describe('isDue', () => {
  it('from 08:00 until noon in the member’s zone', () => {
    expect(isDue(new Date('2026-12-03T06:59:00Z'), 'Europe/Berlin')).toBe(false)
    expect(isDue(new Date('2026-12-03T07:00:00Z'), 'Europe/Berlin')).toBe(true)
    expect(isDue(new Date('2026-12-03T10:59:00Z'), 'Europe/Berlin')).toBe(true)
    expect(isDue(new Date('2026-12-03T11:00:00Z'), 'Europe/Berlin')).toBe(false)
  })
})

describe('assertTimeZone', () => {
  it('accepts an IANA zone and refuses anything else, loud', () => {
    expect(assertTimeZone('Europe/Berlin')).toBe('Europe/Berlin')
    expect(() => assertTimeZone('Mars/Olympus')).toThrow(/time zone/)
    expect(() => assertTimeZone('')).toThrow(/time zone/)
  })
})

describe('dayRange / localTime', () => {
  it('a local day as instants, also on the day the clocks change', () => {
    expect(dayRange('2026-12-03', 'Europe/Berlin')).toEqual({
      from: new Date('2026-12-02T23:00:00Z'),
      to: new Date('2026-12-03T23:00:00Z'),
    })
    // 29 March 2026: Berlin springs forward, the day has 23 hours.
    expect(dayRange('2026-03-29', 'Europe/Berlin')).toEqual({
      from: new Date('2026-03-28T23:00:00Z'),
      to: new Date('2026-03-29T22:00:00Z'),
    })
  })

  it('an instant as HH:MM in the zone', () => {
    expect(localTime(new Date('2026-12-03T09:05:00Z'), 'Europe/Berlin')).toBe('10:05')
  })
})
