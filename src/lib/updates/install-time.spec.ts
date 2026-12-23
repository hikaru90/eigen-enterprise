import { describe, expect, it } from 'vitest'
import { installsByItself, planIsStale } from './install-time'

const NOW = new Date('2026-12-23T12:00:00.000Z')
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString()
const NOTHING = "You don't have to do anything."

describe('installsByItself: when a planned update installs, true at reading time', () => {
  it.each([
    [180, `It installs by itself in about 3 hours. ${NOTHING}`],
    [91, `It installs by itself in about 2 hours. ${NOTHING}`],
    [90, `It installs by itself in about an hour. ${NOTHING}`],
    [60, `It installs by itself in about an hour. ${NOTHING}`],
    [45, `It installs by itself in about an hour. ${NOTHING}`],
    [44, `It installs by itself in about 45 minutes. ${NOTHING}`],
    [22, `It installs by itself in about 20 minutes. ${NOTHING}`],
    [5, `It installs by itself in about 5 minutes. ${NOTHING}`],
    [4.9, `It is being installed now. ${NOTHING}`],
    [-30, `It is being installed now. ${NOTHING}`],
  ])('%s minutes ahead: %s', (minutes, text) => {
    expect(installsByItself(at(minutes), NOW, 'en')).toBe(text)
  })

  it('in German', () => {
    expect(installsByItself(at(60), NOW, 'de')).toBe('Es installiert sich in etwa einer Stunde von selbst. Du musst nichts tun.')
    expect(installsByItself(at(120), NOW, 'de')).toBe('Es installiert sich in etwa 2 Stunden von selbst. Du musst nichts tun.')
    expect(installsByItself(at(20), NOW, 'de')).toBe('Es installiert sich in etwa 20 Minuten von selbst. Du musst nichts tun.')
    expect(installsByItself(at(0), NOW, 'de')).toBe('Es wird gerade installiert. Du musst nichts tun.')
  })

  it('a plan more than 2 hours past is stale', () => {
    expect(planIsStale(at(-120), NOW)).toBe(false)
    expect(planIsStale(at(-121), NOW)).toBe(true)
  })
})
