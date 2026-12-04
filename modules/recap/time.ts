import { RECAP_FROM_MINUTES, RECAP_UNTIL_MINUTES } from './types'

/** The local day (YYYY-MM-DD) and minute of the day of `now` in `timeZone`. */
export function localClock(now: Date, timeZone: string): { day: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const get = (type: Intl.DateTimeFormatPartTypes) => {
    const part = parts.find((p) => p.type === type)
    if (!part) throw new Error(`recap: no ${type} in the local time of ${now.toISOString()} in ${timeZone}`)
    return part.value
  }
  return { day: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) }
}

/** The local time of `at` in `timeZone`, HH:MM (an appointment's start in the facts). */
export function localTime(at: Date, timeZone: string): string {
  const { minutes } = localClock(at, timeZone)
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

/** Whether the member's recap is due: their local morning, 08:00 until noon. */
export function isDue(now: Date, timeZone: string): boolean {
  const { minutes } = localClock(now, timeZone)
  return minutes >= RECAP_FROM_MINUTES && minutes < RECAP_UNTIL_MINUTES
}

/** `timeZone` when it is an IANA zone this server knows; throws otherwise. */
export function assertTimeZone(timeZone: string): string {
  if (timeZone.trim() === '') throw new RangeError('A time zone is an IANA name like Europe/Berlin; got an empty one.')
  try {
    new Intl.DateTimeFormat('en', { timeZone })
  } catch {
    throw new RangeError(`Unknown time zone ${JSON.stringify(timeZone)}: use an IANA name like Europe/Berlin.`)
  }
  return timeZone
}

/** The day `day` (YYYY-MM-DD) in `timeZone` as a [from, to) range of instants, for calendar.list. */
export function dayRange(day: string, timeZone: string): { from: Date; to: Date } {
  // The instant of local midnight: start at UTC midnight and correct by the zone's offset there
  // (twice, for a day that starts in a different offset than UTC midnight has).
  const offsetAt = (at: Date) => {
    const { day: d, minutes } = localClock(at, timeZone)
    const local = Date.parse(`${d}T00:00:00Z`) + minutes * 60_000
    return local - at.getTime()
  }
  const utcMidnight = (d: string) => Date.parse(`${d}T00:00:00Z`)
  const startOf = (d: string) => {
    let t = utcMidnight(d) - offsetAt(new Date(utcMidnight(d)))
    t = utcMidnight(d) - offsetAt(new Date(t))
    return new Date(t)
  }
  const next = new Date(utcMidnight(day) + 36 * 60 * 60 * 1000).toISOString().slice(0, 10)
  return { from: startOf(day), to: startOf(next) }
}

/** The instant `minutes` after local midnight of `day` in `timeZone` (corrected once for a DST switch that day). */
export function localInstant(day: string, minutes: number, timeZone: string): Date {
  let t = dayRange(day, timeZone).from.getTime() + minutes * 60_000
  const drift = localClock(new Date(t), timeZone).minutes - minutes
  t -= drift * 60_000
  return new Date(t)
}

/** The day after `day` (YYYY-MM-DD). */
export function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
}
