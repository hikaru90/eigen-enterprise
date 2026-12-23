import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'

/**
 * When a planned update installs, in words that are true at reading time: relative ("in about an
 * hour"), because the server does not know the reader's time zone. The bell, the push and
 * Settings → Updates say the same sentence.
 */

/** A plan this long past its time is not news any more: it installed, or something else happened. */
export const PLAN_STALE_MS = 2 * 60 * 60 * 1000

const minutesUntil = (installsAt: string, now: Date) => (new Date(installsAt).getTime() - now.getTime()) / 60_000

export const planIsStale = (installsAt: string, now: Date): boolean => now.getTime() - new Date(installsAt).getTime() > PLAN_STALE_MS

/** The update is due (or under way): there is no time ahead to name. */
export const planIsDue = (installsAt: string, now: Date): boolean => minutesUntil(installsAt, now) < 5

export function installsByItself(installsAt: string, now: Date, locale?: Locale): string {
  const minutes = minutesUntil(installsAt, now)
  if (planIsDue(installsAt, now)) return m.release_plan_now({}, { locale })
  if (minutes < 45) return m.release_plan_minutes({ count: Math.round(minutes / 5) * 5 }, { locale })
  if (minutes <= 90) return m.release_plan_hour({}, { locale })
  return m.release_plan_hours({ count: Math.round(minutes / 60) }, { locale })
}
