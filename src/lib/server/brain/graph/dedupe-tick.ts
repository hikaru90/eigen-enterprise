/**
 * The background dedupe on the brain lane (src/lib/server/job-queue/tick.ts, after the intake and
 * the wiki): at most one pass every DEDUPE_EVERY_MS per process, DEDUPE_PAIRS_PER_RUN pairs a pass.
 * A failure is logged loudly; the next pass asks the unrecorded pair again.
 */
export const DEDUPE_EVERY_MS = 10 * 60 * 1000

let lastRun = 0

export async function tickBrainDedupe(now: () => number = Date.now): Promise<void> {
  if (now() - lastRun < DEDUPE_EVERY_MS) return
  lastRun = now()
  try {
    const [{ runDedupePass }, { liveDedupeDeps }, { brainIntakeDb }] = await Promise.all([
      import('./dedupe'),
      import('./dedupe-live'),
      import('$lib/server/brain/intake/port'),
    ])
    const result = await runDedupePass(liveDedupeDeps(await brainIntakeDb()))
    if (result.looked + result.settled > 0) console.info('[brain-dedupe] pass', result)
  } catch (err) {
    console.error('[brain-dedupe] pass failed', {
      message: err instanceof Error ? err.message : String(err),
    })
  }
}
