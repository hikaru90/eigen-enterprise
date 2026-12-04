/**
 * The company brain's own background lane (live bug, 2026-12-03): the intake, graph and wiki
 * compilers make dozens of model calls per pass and took minutes, and while they ran inside the
 * global job-queue tick every other job on it (queued jobs, mail, calendar reminders, co-worker
 * rhythms) waited; the tick logged "skipped — previous tick still running" for minutes at a time.
 *
 * The global tick only starts a pass here and goes on. One pass at a time: a start while one runs
 * does nothing (the next tick starts the next pass). A failing pass is logged and the lane frees.
 */
let running: Promise<void> | null = null

export function startBrainPass(pass: () => Promise<void>): 'started' | 'busy' {
  if (running) return 'busy'
  running = pass()
    .catch((err: unknown) => {
      console.error('[brain] background pass failed', { message: err instanceof Error ? err.message : String(err) })
    })
    .finally(() => {
      running = null
    })
  return 'started'
}

/** The running pass, if any (tests and shutdown wait on it). */
export function runningBrainPass(): Promise<void> | null {
  return running
}
