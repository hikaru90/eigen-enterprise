import { KernelError } from '$lib/kernel/errors'
import { getPort } from '$lib/module-host/ports'
import type { CalendarInviteItem, CalendarInvites } from '$lib/ports/calendar'

/**
 * Calendar invitations received by mail on the bell, through Calendar's port `calendar.invites` (an
 * official module), looked up now. Calendar switched off or not loaded (`port_unavailable`): none,
 * like the recap. Any other failure is a failure.
 */
export async function calendarInvitesFor(
  userId: string,
  lookup: () => Promise<CalendarInvites> = () => getPort<CalendarInvites>('calendar.invites'),
): Promise<CalendarInviteItem[]> {
  let port: CalendarInvites
  try {
    port = await lookup()
  } catch (err) {
    if (err instanceof KernelError && err.code === 'port_unavailable') return []
    throw err
  }
  return port.itemsFor(userId)
}
