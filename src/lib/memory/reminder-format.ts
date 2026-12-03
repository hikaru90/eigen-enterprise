import { m } from '$lib/paraglide/messages.js'
import { getLocale } from '$lib/paraglide/runtime'
import type { ReminderView } from '$lib/server/memory/reminders/service'

/**
 * How a reminder reads in Memory › Reminders and under the dashboard's Needs
 * you: its rhythm, when it is next, and what is due. Instants show in the
 * reminder's own time zone — the zone its time of day is in. Words are
 * messages (en + de); each label is read in the person's language when used.
 */

export const WEEKDAY_LABELS = {
  get MO() {
    return m.reminders_weekday_mo()
  },
  get TU() {
    return m.reminders_weekday_tu()
  },
  get WE() {
    return m.reminders_weekday_we()
  },
  get TH() {
    return m.reminders_weekday_th()
  },
  get FR() {
    return m.reminders_weekday_fr()
  },
  get SA() {
    return m.reminders_weekday_sa()
  },
  get SU() {
    return m.reminders_weekday_su()
  },
}

const formats = new Map<string, Intl.DateTimeFormat>()
function at(iso: string, timeZone: string): string {
  const locale = getLocale() === 'de' ? 'de-DE' : 'en-GB'
  const key = `${locale} ${timeZone}`
  let f = formats.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone })
    formats.set(key, f)
  }
  const p = Object.fromEntries(f.formatToParts(new Date(iso)).map((x) => [x.type, x.value]))
  return `${p.weekday} ${p.day} ${p.month}, ${p.hour}:${p.minute}`
}

/** "Mon, Thu · 09:00 · Europe/Berlin". */
export function rhythmLine(r: Pick<ReminderView, 'weekdays' | 'time' | 'timeZone'>): string {
  const days =
    r.weekdays.length === 7
      ? m.reminders_every_day()
      : r.weekdays.join() === 'MO,TU,WE,TH,FR'
        ? m.reminders_weekdays()
        : r.weekdays.map((d) => WEEKDAY_LABELS[d]).join(', ')
  return `${days} · ${r.time} · ${r.timeZone}`
}

/** "Next Mon 23 Nov, 09:00", or "Paused". */
export function nextLine(r: Pick<ReminderView, 'status' | 'nextAt' | 'timeZone'>): string {
  return r.status === 'paused' || !r.nextAt ? m.reminders_paused_line() : m.reminders_next_line({ at: at(r.nextAt, r.timeZone) })
}

/** "Due since Mon 23 Nov, 09:00 · 2 open"; null when nothing is due. */
export function dueLine(r: Pick<ReminderView, 'due' | 'snoozedUntil' | 'timeZone'>): string | null {
  if (!r.due) return null
  return [
    m.reminders_due_since({ at: at(r.due.oldestAt, r.timeZone) }),
    r.due.count > 1 ? m.reminders_open_count({ count: r.due.count }) : null,
    r.snoozedUntil ? m.reminders_snoozed_until({ at: at(r.snoozedUntil, r.timeZone) }) : null,
  ]
    .filter(Boolean)
    .join(' · ')
}
