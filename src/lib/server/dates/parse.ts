import { CalendarDate, endOfMonth, parseDate, toCalendarDateTime, fromDate } from '@internationalized/date'
import { decide } from '$lib/server/decisions/decide'
import type { DecisionKind } from '$lib/server/decisions/kind'
import {
  dateDay,
  dateHour,
  dateMonth,
  dateMonthOfYear,
  dateQuarter,
  dateYear,
  MONTH_NAMES,
  QUARTER_MINUTES,
  type DateWords,
} from './decision-kinds'

/**
 * What a person said → one date (and a time, when asked for). Structure lays out the choices (the months around
 * their now, then the days of the chosen month, each with its weekday and distance from today); Clef picks.
 */

/** Months offered at first; a date outside them is found by its year, then its month. */
const MONTHS_BACK = 12
const MONTHS_AHEAD = 24
const YEARS_BACK = 110
const YEARS_AHEAD = 50

export type DatePick = <I, C extends string>(kind: DecisionKind<I, C>, input: I, requestedBy: string) => Promise<C>
export type ParsedDate = { day: string | null; time: string | null }

/** Live: Clef, enforced, no current judge; billed to the person. */
export const liveDatePick: DatePick = async (kind, input, requestedBy) => {
  const result = await decide(kind, input, { requestedBy, judge: { none: true } })
  if (result.outcome !== 'decided') throw new Error(`${kind.id}: Clef gave no answer.`)
  return result.choice
}

const words = (date: CalendarDate, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options }).format(date.toDate('UTC'))
const daysBetween = (a: CalendarDate, b: CalendarDate) => b.compare(a)

/** "Tuesday, 29 December 2026 — in 7 days, next week". */
export function dayLabel(date: CalendarDate, today: CalendarDate): string {
  const n = daysBetween(today, date)
  const weekday = (today.toDate('UTC').getUTCDay() + 6) % 7
  const weeks = Math.floor((n + weekday) / 7)
  const distance = n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n > 0 ? `in ${n} days` : `${-n} days ago`
  const week = weeks === 0 ? 'this week' : weeks === 1 ? 'next week' : weeks === -1 ? 'last week' : weeks > 0 ? `in ${weeks} weeks` : `${-weeks} weeks ago`
  return `${words(date, { weekday: 'long' })}, ${words(date, { day: 'numeric', month: 'long', year: 'numeric' })} — ${distance}, ${week}`
}

/** "January 2027 — next month, 10 to 40 days from today". */
export function monthLabel(first: CalendarDate, today: CalendarDate): string {
  const n = (first.year - today.year) * 12 + first.month - today.month
  const rel = n === 0 ? 'this month' : n === 1 ? 'next month' : n === -1 ? 'last month' : n > 0 ? `in ${n} months` : `${-n} months ago`
  return `${words(first, { month: 'long', year: 'numeric' })} — ${rel}, ${daysBetween(today, first)} to ${daysBetween(today, endOfMonth(first))} days from today`
}

export async function parseDateWords(
  request: { userId: string; text: string; timeZone: string; withTime: boolean },
  deps: { pick: DatePick; now: () => Date } = { pick: liveDatePick, now: () => new Date() },
): Promise<ParsedDate> {
  const local = toCalendarDateTime(fromDate(deps.now(), request.timeZone))
  const today = new CalendarDate(local.year, local.month, local.day)
  const base: DateWords = {
    userId: request.userId,
    text: request.text.trim(),
    now: `${dayLabel(today, today).split(' — ')[0]}, ${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')} (${request.timeZone})`,
  }
  const ask: DatePick = (kind, input) => deps.pick(kind, input, request.userId)
  const [day, time] = await Promise.all([dayOf(base, today, ask), request.withTime ? timeOf(base, ask) : null])
  return { day, time }
}

async function dayOf(base: DateWords, today: CalendarDate, pick: DatePick): Promise<string | null> {
  const who = base.userId
  const thisMonth = new CalendarDate(today.year, today.month, 1)
  const months = Array.from({ length: MONTHS_BACK + MONTHS_AHEAD + 1 }, (_, i) => thisMonth.add({ months: i - MONTHS_BACK }))
  const month = await pick(
    dateMonth,
    {
      ...base,
      offer: {
        ...Object.fromEntries(months.map((first) => [first.toString().slice(0, 7), monthLabel(first, today)])),
        earlier: `The date is before ${words(months[0]!, { month: 'long', year: 'numeric' })}.`,
        later: `The date is after ${words(months.at(-1)!, { month: 'long', year: 'numeric' })}.`,
        none: 'The words name no date at all.',
      },
    },
    who,
  )
  if (month === 'none') return null

  let first: CalendarDate
  if (month === 'earlier' || month === 'later') {
    const from = month === 'earlier' ? today.year - YEARS_BACK : months.at(-1)!.year
    const to = month === 'earlier' ? months[0]!.year : today.year + YEARS_AHEAD
    const offer = Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => [`y${from + i}`, `The date is in ${from + i}.`]))
    const year = Number((await pick(dateYear, { ...base, offer }, who)).slice(1))
    first = new CalendarDate(year, MONTH_NAMES.indexOf(await pick(dateMonthOfYear, { ...base, year }, who)) + 1, 1)
  } else first = parseDate(`${month}-01`)

  const count = endOfMonth(first).day
  const offer = Object.fromEntries(
    Array.from({ length: count }, (_, i) => {
      const date = first.set({ day: i + 1 })
      return [date.toString(), dayLabel(date, today)]
    }),
  )
  return pick(dateDay, { ...base, offer }, who)
}

async function timeOf(base: DateWords, pick: DatePick): Promise<string | null> {
  const choice = await pick(dateHour, base, base.userId)
  if (choice === 'unsaid') return null
  const hour = choice.slice(1)
  return `${hour}:${QUARTER_MINUTES[await pick(dateQuarter, { ...base, hour }, base.userId)]}`
}
