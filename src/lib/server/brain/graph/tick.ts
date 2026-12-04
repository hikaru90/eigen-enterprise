/**
 * The graph compiler on the global job-queue tick (plan/phase-brain-wiki.md W2 step 5), called by
 * the intake's tick (src/lib/server/brain/intake/tick.ts) after the intake's own steps. One pass per
 * tick, on the intake's admin handle: up to BRAIN_INTAKE_ITEMS_PER_PASS items, BRAIN_INTAKE_CONCURRENCY at
 * once, within the per-pass model-call budget (compiler.ts, ../intake/pass.ts).
 */
export async function tickBrainGraph(): Promise<void> {
  const [{ runGraphCompilerPass }, { liveCompilerDeps }, { brainIntakeDb }] = await Promise.all([import('./compiler'), import('./live'), import('$lib/server/brain/intake/port')])
  const result = await runGraphCompilerPass(liveCompilerDeps(await brainIntakeDb()))
  if (result.compiled + result.removed + result.failed > 0 || result.stoppedBy) console.log('[brain-graph] pass', result)
}
