import { moduleTick } from './module-ticks'

/**
 * The traces phone-home on the global job-queue tick (plan/traces-phone-home.md §3, T2): the
 * traces module (an official module, loaded from its bundle) provides its exporter pass as its
 * module tick — read new trace rows, build and send Tier A batches. Then the makers' trace hub
 * (an official module too: its retention pass is its module tick) rolls up and expires. A failure
 * is logged loudly and never stops the rest of the tick; the exporter's reason is also stored and
 * shown in Settings → Company.
 */
export async function tickTraces(): Promise<void> {
  try {
    await moduleTick('traces')?.()
  } catch (err) {
    console.error('[traces] background tick failed', { message: err instanceof Error ? err.message : String(err) })
  }
  try {
    await moduleTick('trace-hub')?.()
  } catch (err) {
    console.error('[trace-hub] retention failed', { message: err instanceof Error ? err.message : String(err) })
  }
}
