import { calendarDateInTimezone, localScheduleToUtc } from '$lib/server/job-queue/schedule-time'

/**
 * When the wiki's nightly lint runs (plan/phase-brain-wiki.md §4.3, "next to consolidation"): the
 * company owner's overnight schedule (user_scheduled_task, the same row and defaults overnight
 * consolidation uses). The night is the owner's calendar date; the lint is due from the scheduled
 * time on and runs once per night (a `night:<date>` lint mark, ./store.ts markOnce).
 */
export type LintSchedule = { timezone: string; runHour: number; runMinute: number }

/** The night the lint is due for at `now`, or null before the scheduled time. */
export function lintNight(now: Date, schedule: LintSchedule): string | null {
  const night = calendarDateInTimezone(now, schedule.timezone)
  const due = localScheduleToUtc(night, schedule.runHour, schedule.runMinute, schedule.timezone)
  return now.getTime() >= due.getTime() ? night : null
}
