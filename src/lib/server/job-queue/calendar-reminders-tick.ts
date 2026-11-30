import { getPort } from '$lib/module-host/ports'
import type { CalendarReminders } from '$lib/ports/calendar'

/**
 * Calendar reminders on the global job-queue tick (plan/calendar.md K3):
 * every minute, the pushes due before people's events go out (each once),
 * through Calendar's `calendar.reminders` port (plan/phase-module-releases.md
 * §11). A failure (a missing module included) is logged loudly and never stops
 * the rest of the tick; the next pass retries.
 */
export async function tickCalendarReminders(): Promise<void> {
  try {
    const out = await (await getPort<CalendarReminders>('calendar.reminders')).sendDue()
    if (out.sent > 0 || out.failed > 0) console.info('[calendar] reminders', out)
  } catch (err) {
    console.error('[calendar] reminder tick failed', { message: err instanceof Error ? err.message : String(err) })
  }
}
