import type { PageServerLoad } from './$types'
import type { BrainEmbeddingMap, BrainGraphMap, BrainOverview } from '$lib/server/brain/overview'
import { requireCapability } from '$lib/server/auth/require-capability'
import { appKernel } from '$lib/server/boot'
import { personRun } from '$lib/server/org/person-run'

/**
 * Company brain › Overview (owner, 2026-12-04): what the brain holds per module — in embeddings, in
 * the graph, in the wiki — and two maps (graph, embeddings), modelled on eigen's /graph. A client of
 * the registry tools brain.overview, brain.dedupe_status, brain.graph_map and brain.embedding_map,
 * run as the signed-in admin. The maps stream in after the counts (laying them out takes seconds).
 */
export const load: PageServerLoad = async ({ locals, parent }) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  const { user } = await requireCapability(locals, 'company.manage', 'Only the owner and admins see the company brain overview.')
  const [overview, dedupe, kernel] = await Promise.all([
    personRun<BrainOverview>(user, 'brain.overview', {}),
    personRun<{ counts: { waiting: number } }>(user, 'brain.dedupe_status', { limit: 1 }),
    appKernel(),
  ])
  // Module display names from their manifests; wiki corrections report as the brain itself (no manifest).
  const moduleNames = Object.fromEntries(overview.rows.map((r) => [r.sourceModule, kernel.modules.get(r.sourceModule)?.name ?? null]))
  return {
    overview,
    dedupeWaiting: dedupe.counts.waiting,
    moduleNames,
    graphMap: personRun<BrainGraphMap>(user, 'brain.graph_map', { limit: 150 }),
    embeddingMap: personRun<BrainEmbeddingMap>(user, 'brain.embedding_map', {}),
  }
}
