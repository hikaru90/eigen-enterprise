import { describe, expect, it, vi } from 'vitest'

// The picker is passed in; the live one (Clef, the decision log) is not loaded.
vi.mock('$lib/server/decisions/decide', () => ({ decide: vi.fn() }))

import { parseDateWords, type DatePick } from './parse'

/** Tuesday, 22 December 2026, 23:30 in Berlin — already the 22nd there, still the 22nd in UTC. */
const now = () => new Date('2026-12-22T22:30:00Z')

/** Answers by kind id, and keeps what was offered. */
function picker(answers: Record<string, string>) {
  const offered: Record<string, Record<string, string>> = {}
  const pick = (async (kind: { id: string }, input: { offer?: Record<string, string> }) => {
    if (input.offer) offered[kind.id] = input.offer
    const answer = answers[kind.id]
    if (answer === undefined) throw new Error(`not asked for: ${kind.id}`)
    return answer
  }) as unknown as DatePick
  return { pick, offered }
}
const read = (answers: Record<string, string>, withTime = false, timeZone = 'Europe/Berlin') => {
  const p = picker(answers)
  return parseDateWords({ userId: 'u1', text: 'words', timeZone, withTime }, { pick: p.pick, now }).then((result) => ({ result, offered: p.offered }))
}

describe('a described date', () => {
  it('is the month, then the day in it, each choice labelled from today', async () => {
    const { result, offered } = await read({ 'dates.month': '2027-01', 'dates.day': '2027-01-01' })
    expect(result).toEqual({ day: '2027-01-01', time: null })
    expect(offered['dates.month']!['2027-01']).toBe('January 2027 — next month, 10 to 40 days from today')
    expect(Object.keys(offered['dates.day']!)).toHaveLength(31)
    expect(offered['dates.day']!['2027-01-01']).toBe('Friday, 1 January 2027 — in 10 days, next week')
  })

  it('counts from today where the person is', async () => {
    const { offered } = await read({ 'dates.month': '2026-12', 'dates.day': '2026-12-23' }, false, 'Asia/Tokyo')
    expect(offered['dates.day']!['2026-12-23']).toContain('today')
  })

  it('is null when the words name no date', async () => {
    expect((await read({ 'dates.month': 'none' })).result).toEqual({ day: null, time: null })
  })

  it('reaches a birthday: the year, its month, the day (a leap day too)', async () => {
    const { result, offered } = await read({ 'dates.month': 'earlier', 'dates.year': 'y1984', 'dates.month_of_year': 'february', 'dates.day': '1984-02-29' })
    expect(result.day).toBe('1984-02-29')
    expect(Object.keys(offered['dates.day']!)).toHaveLength(29)
  })

  it('reads the time only when asked, to the quarter hour', async () => {
    const day = { 'dates.month': '2026-12', 'dates.day': '2026-12-23' }
    expect((await read({ ...day, 'dates.hour': 'h15', 'dates.quarter': 'm30' }, true)).result.time).toBe('15:30')
    expect((await read({ ...day, 'dates.hour': 'unsaid' }, true)).result.time).toBeNull()
  })
})
