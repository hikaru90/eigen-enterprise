import { KernelError } from '$lib/kernel/errors'
import { getPort } from '$lib/module-host/ports'
import type { RecapInbox, RecapInboxItem } from '../../../../contracts/sdk/official/ports'

/**
 * The person's daily recap on the bell (wish b91e73fa), through the recap's port `recap.inbox` (an
 * official module), looked up now. Recap switched off or not loaded (`port_unavailable`): no recap
 * item, like a switched-off module's embed; the recaps stay stored. Any other failure is a failure.
 */
export async function recapInboxFor(
  userId: string,
  lookup: () => Promise<RecapInbox> = () => getPort<RecapInbox>('recap.inbox'),
): Promise<RecapInboxItem[]> {
  let port: RecapInbox
  try {
    port = await lookup()
  } catch (err) {
    if (err instanceof KernelError && err.code === 'port_unavailable') return []
    throw err
  }
  return port.itemsFor(userId)
}
