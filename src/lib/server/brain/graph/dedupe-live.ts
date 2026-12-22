import type { DedupeDeps } from './dedupe'
import type { EntityDuplicateChoice } from './dedupe-kind'
import type { AppDatabase } from '$lib/server/db/context'
import { brainEntityDuplicate } from './dedupe-kind'
import { pgDedupeStore } from './dedupe-store'
import { NamePairs } from './name-match'

/**
 * The dedupe's live wiring: Clef through decide() (the gateway, the company's provider, the owner's
 * daily AI cap — llmDecide refuses past it and the pass fails loud), billed to the company owner. Merges run brain.entity_merge's path (mergeLive).
 */

async function asOwner<T>(owner: string, fn: () => Promise<T>): Promise<T> {
  const [{ withDbUser }, { onCompanyProvider }] = await Promise.all([
    import('$lib/server/db'),
    import('$lib/server/llm/company-provider'),
  ])
  return withDbUser(owner, () => onCompanyProvider(fn))
}

export async function companyOwner(): Promise<string> {
  const { companyOwnerId } = await import('$lib/server/llm/company-provider')
  const owner = await companyOwnerId()
  if (!owner)
    throw new Error('The company has no owner yet, so the company brain dedupe has no one to bill.')
  return owner
}

/** brain.entity_merge's path: the Postgres merge, then the AGE projection. */
export async function mergeLive(
  db: AppDatabase,
  fromId: string,
  intoId: string,
  decisionIds: string[] = [],
) {
  const [{ mergeEntities }, { ageProjection, dbCypherRunner }] = await Promise.all([
    import('./store'),
    import('./age'),
  ])
  const result = await mergeEntities(db, fromId, intoId, { decisionIds })
  await ageProjection(dbCypherRunner(db)).mergeEntity(fromId, intoId)
  return result
}

/** brain.entity_alias_remove's path: the Postgres split, then the removed content out of the AGE projection. */
export async function removeAliasLive(db: AppDatabase, entityId: string, alias: string) {
  const [{ removeEntityAlias }, { ageProjection, dbCypherRunner }] = await Promise.all([
    import('./store'),
    import('./age'),
  ])
  const result = await removeEntityAlias(db, entityId, alias)
  const projection = ageProjection(dbCypherRunner(db))
  for (const contentId of result.removedContentIds) await projection.removeContent(contentId)
  return { entityId: result.entityId, alias: result.alias, requeuedItems: result.requeuedItems }
}

/** One per process: each pass compares only the names that are new since the last one. */
const names = new NamePairs()

export function liveDedupeDeps(db: AppDatabase): DedupeDeps {
  return {
    store: pgDedupeStore(db),
    names,
    owner: companyOwner,
    decide: async (input, payer) => {
      const { decide } = await import('$lib/server/decisions/decide')
      const r = await asOwner(payer, () =>
        decide(brainEntityDuplicate, input, {
          requestedBy: payer,
          subjectUserId: null,
          judge: { none: true },
        }),
      )
      if (r.outcome !== 'decided' || r.confidence === null)
        throw new Error(
          `brain.entity_duplicate must be enforced and ask no one (got ${r.outcome}).`,
        )
      return { choice: r.choice, confidence: r.confidence, decisionId: r.decisionId }
    },
    merge: async (fromId, intoId, decisionId) => {
      await mergeLive(db, fromId, intoId, decisionId ? [decisionId] : [])
    },
  }
}

/** brain.dedupe_decide: a person decides a pair left apart; the answer labels its decision, then applies at once. */
export async function decideSuggestionLive(
  pairId: string,
  choice: EntityDuplicateChoice,
  userId: string,
) {
  const [{ brainIntakeDb }, { liveDecisionStore }, { applyAnswer }] = await Promise.all([
    import('$lib/server/brain/intake/port'),
    import('$lib/server/decisions/store'),
    import('./dedupe'),
  ])
  const deps = liveDedupeDeps(await brainIntakeDb())
  const pair = await deps.store.pair(pairId)
  if (!pair || pair.status !== 'waiting' || !pair.decisionId)
    throw new Error(`No dedupe suggestion ${pairId} is waiting.`)
  const decisionId = pair.decisionId
  const now = new Date()
  // A question from before 0249 is answered; any other decision asked no one and is labelled.
  const labelled = await asOwner(
    await companyOwner(),
    async () =>
      (await liveDecisionStore.label(decisionId, choice, userId, now)) ||
      (await liveDecisionStore.labelDecision(decisionId, choice, userId, now)),
  )
  if (!labelled) throw new Error('This dedupe suggestion was already answered.')
  return applyAnswer(deps, pair, { choice, by: userId })
}
