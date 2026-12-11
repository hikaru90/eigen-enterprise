import { moduleTick } from './module-ticks'

/**
 * The makers' sign-in relay on the global job-queue tick (plan/phase-connect-relay.md R1): connect-hub
 * (an official module, loaded from its bundle) provides its sweep as its module tick — while it is on,
 * expired sign-ins in flight and unredeemed handoffs are deleted (at most once a minute; the module
 * throttles itself). A failure is logged loudly and never stops the rest of the tick.
 */
export async function tickConnectHub(): Promise<void> {
  try {
    await moduleTick('connect-hub')?.()
  } catch (err) {
    console.error('[connect-hub] sweep failed', { message: err instanceof Error ? err.message : String(err) })
  }
}
