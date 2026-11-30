import { getPort } from '$lib/module-host/ports'
import type { CalendarMailScan, StoredMailRef } from '$lib/ports/calendar'

/**
 * The inbox ingest's hook (plan/calendar.md K7): after each stored mail, Calendar queues its
 * appointment reading through its `calendar.mail-scan` port (plan/phase-module-releases.md §11).
 * While Calendar is switched off nothing is read, as before; when it is on but its module is not
 * loaded, the port refuses loudly (port_unavailable).
 */
export async function queueAppointmentScan(mail: StoredMailRef): Promise<void> {
  const { appKernel } = await import('$lib/server/boot')
  if ((await (await appKernel()).activations.get('calendar')) !== true) return
  await (await getPort<CalendarMailScan>('calendar.mail-scan')).queue(mail)
}
