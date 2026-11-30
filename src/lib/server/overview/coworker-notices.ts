import { KernelError } from '$lib/kernel/errors'
import { getPort } from '$lib/module-host/ports'
import type { CoworkerNotice, CoworkersNoticesPort } from '$lib/ports/coworkers'

/**
 * The person's "Needs you" rows from AI co-workers (the dashboard and the bell), through the
 * co-workers' port `coworkers.notices` (an official module, plan/phase-module-releases.md §11),
 * looked up now. Co-workers not loaded (`port_unavailable`, the loader has logged why): no rows,
 * like a switched-off module's embed; the notices stay stored and show again once it is back.
 * Any other failure is a failure.
 */
export async function coworkerNoticesFor(
  userId: string,
  lookup: () => Promise<CoworkersNoticesPort> = () => getPort<CoworkersNoticesPort>('coworkers.notices'),
): Promise<CoworkerNotice[]> {
  let port: CoworkersNoticesPort
  try {
    port = await lookup()
  } catch (err) {
    if (err instanceof KernelError && err.code === 'port_unavailable') return []
    throw err
  }
  return port.needsYou(userId)
}
