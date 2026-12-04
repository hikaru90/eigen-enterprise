import type { DedupeDeps } from './dedupe'
import type { EntityDuplicateChoice } from './dedupe-kind'
import type { AppDatabase } from '$lib/server/db/context'
import { brainEntityDuplicate } from './dedupe-kind'
import { pgDedupeStore } from './dedupe-store'

/**
 * The dedupe's live wiring: Jev through decide() (the gateway, the company's provider, the owner's
 * daily AI cap — llmDecide refuses past it and the pass fails loud), billed to the company owner,
 * who also answers the unsure pairs. Merges run brain.entity_merge's path (mergeLive).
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
    throw new Error(
      'The company has no owner yet, so the company brain dedupe has no one to bill or ask.',
    )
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

export function liveDedupeDeps(db: AppDatabase): DedupeDeps {
  return {
    store: pgDedupeStore(db),
    owner: companyOwner,
    decide: async (input) => {
      const { decide } = await import('$lib/server/decisions/decide')
      const r = await asOwner(input.askUserId, () =>
        decide(brainEntityDuplicate, input, {
          requestedBy: input.askUserId,
          subjectUserId: null,
          judge: { none: true },
        }),
      )
      if (r.outcome === 'decided')
        return { outcome: 'decided', choice: r.choice, source: r.source, decisionId: r.decisionId }
      return { outcome: r.outcome, decisionId: r.decisionId }
    },
    answerOf: async (decisionId) => {
      const { liveDecisionStore } = await import('$lib/server/decisions/store')
      const row = await asOwner(await companyOwner(), () => liveDecisionStore.get(decisionId))
      if (!row) throw new Error(`The dedupe question ${decisionId} is not in the decision log.`)
      if (row.humanChoice === null) return null
      if (row.humanChoice !== 'same' && row.humanChoice !== 'different')
        throw new Error(
          `The dedupe question ${decisionId} has an answer outside its set: ${row.humanChoice}`,
        )
      return {
        choice: row.humanChoice as EntityDuplicateChoice,
        by: row.labelledBy ?? row.askUserId ?? 'unknown',
      }
    },
    merge: async (fromId, intoId, decisionId) => {
      await mergeLive(db, fromId, intoId, [decisionId])
    },
  }
}

/** brain.dedupe_decide: a person answers a waiting pair; the answer labels its question, then applies at once. */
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
  const labelled = await asOwner(await companyOwner(), () =>
    liveDecisionStore.label(decisionId, choice, userId, new Date()),
  )
  if (!labelled) throw new Error('This dedupe suggestion was already answered.')
  return applyAnswer(deps, pair, { choice, by: userId })
}
