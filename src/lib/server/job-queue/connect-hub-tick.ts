/**
 * The makers' sign-in relay on the global job-queue tick (plan/phase-connect-relay.md R1): while
 * connect-hub is on, expired sign-ins in flight and unredeemed handoffs are deleted (at most once
 * a minute; the module throttles itself). A failure is logged loudly and never stops the rest of the tick.
 */
export async function tickConnectHub(): Promise<void> {
  try {
    const { connectHubSweepTick } = await import('../../../../modules/connect-hub/live')
    await connectHubSweepTick()
  } catch (err) {
    console.error('[connect-hub] sweep failed', { message: err instanceof Error ? err.message : String(err) })
  }
}
