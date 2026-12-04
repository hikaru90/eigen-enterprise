/**
 * The graph compiler on the global job-queue tick (plan/phase-brain-wiki.md W2 step 5), called by
 * the intake's tick (src/lib/server/brain/intake/tick.ts) after the intake's own steps. One pass per
 * tick, on the intake's admin handle, within the per-tick model-call budget (compiler.ts).
 */
export async function tickBrainGraph(): Promise<void> {
  const [{ runGraphCompilerPass }, { liveCompilerDeps }, { brainIntakeDb }] = await Promise.all([import('./compiler'), import('./live'), import('$lib/server/brain/intake/port')])
  const result = await runGraphCompilerPass(liveCompilerDeps(await brainIntakeDb()))
  if (result.compiled + result.removed + result.failed > 0 || result.stoppedByBudget) console.log('[brain-graph] pass', result)
}
