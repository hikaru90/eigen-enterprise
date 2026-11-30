import { moduleTick } from './module-ticks'

/**
 * Contribute's sharing with the central board on the global job-queue tick
 * (plan/contribute-phone-home.md §5): scrubs and sends due outbox rows. Contribute
 * is an official module (loaded from its bundle) and provides this pass as its
 * module tick from start(); not loaded, there is no pass. A failure is logged
 * loudly and never stops the rest of the tick; the reason is also stored and
 * shown in Settings → Company.
 */
export async function tickContributeShare(): Promise<void> {
  try {
    await moduleTick('contribute')?.()
  } catch (err) {
    console.error('[contribute.share] background tick failed', { message: err instanceof Error ? err.message : String(err) })
  }
}
