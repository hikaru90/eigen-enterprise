import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import { countCompletedOnLocalDay, previousLocalDayKey } from '$lib/graph/timeline-completed-today'
import { overdueCount } from '$lib/graph/timeline-overdue'
import type { TemporalEventListItem } from '$lib/server/memory/temporal-event-list'
import { filterOpenTodoTodayItems } from '$lib/server/memory/timeline-today-server'

export type DailySummaryPush = {
  title: string
  body: string
  url: string
}

type L = { locale?: Locale }

function formatCompletedYesterday(count: number, o: L): string {
  if (count === 0) return m.daily_summary_completed_none({}, o)
  if (count === 1) return m.daily_summary_completed_one({}, o)
  return m.daily_summary_completed_many({ count }, o)
}

function formatOverdue(count: number, o: L): string {
  if (count === 0) return m.daily_summary_overdue_none({}, o)
  if (count === 1) return m.daily_summary_overdue_one({}, o)
  return m.daily_summary_overdue_many({ count }, o)
}

function formatDueToday(count: number, o: L): string {
  if (count === 0) return m.daily_summary_due_none({}, o)
  if (count === 1) return m.daily_summary_due_one({}, o)
  return m.daily_summary_due_many({ count }, o)
}

export function buildDailySummaryPush(
  openItems: TemporalEventListItem[],
  allItems: TemporalEventListItem[],
  timeZone: string,
  now = new Date(),
  /** The person's UI language (absent = the ambient locale). */
  locale?: Locale,
): DailySummaryPush {
  const o: L = { locale }
  const yesterdayKey = previousLocalDayKey(now, timeZone)
  const completedYesterday = countCompletedOnLocalDay(allItems, timeZone, yesterdayKey)
  const overdue = overdueCount(openItems, now)
  const dueToday = filterOpenTodoTodayItems(openItems, now, timeZone).length

  const body = [
    formatCompletedYesterday(completedYesterday, o),
    formatOverdue(overdue, o),
    formatDueToday(dueToday, o),
    m.daily_summary_tap({}, o),
  ].join(' ')

  return {
    title: m.daily_summary_title({}, o),
    body,
    url: overdue > 0 ? '/m/memory/projects?segment=overdue#todos' : '/m/memory/projects#todos',
  }
}
