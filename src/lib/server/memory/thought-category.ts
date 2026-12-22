import { and, eq } from 'drizzle-orm'
import { decryptTenantValue, encryptTenantValue } from '$lib/server/crypto/tenant-encryption'
import { getDb } from '$lib/server/db'
import { thought } from '$lib/server/db/schema'
import { upsertThoughtNode } from '$lib/server/graph/age'
import { activeThoughtCategoryKinds, ensureUserOntologySeeded, loadOntologyForUser } from '$lib/server/ontology-db'
import { graphAuthorProperty } from '$lib/server/memory/authorship'
import { reconcileThoughtKeys } from '$lib/server/memory/shared-memory-keys'

/**
 * A person re-files one of their thoughts under another category when the brain filed it
 * wrongly (Contribute 28d871f5). The person's choice is stored like a category chosen at
 * capture (queue-capture.ts): metadata.categorySource 'person', so a later enrichment keeps it.
 * The choice is one of the person's active thought categories (their ontology) — structure,
 * no model. When Clef decided the category (memory.thought_category), the person's re-filing is
 * the label of that decision (agreement in decisions.kinds) — if the choice was one it offered.
 */

export type ThoughtCategoryOption = { key: string; name: string; definition: string | null }

export async function listThoughtCategories(userId: string): Promise<ThoughtCategoryOption[]> {
  await ensureUserOntologySeeded(getDb(), userId)
  const loaded = await loadOntologyForUser(getDb(), userId)
  return activeThoughtCategoryKinds(loaded)
    .map((k) => ({ key: k.key, name: k.name, definition: k.definition ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export type SetThoughtCategoryResult =
  | { ok: true; thoughtId: string; category: string; previous: string }
  | { ok: false; reason: 'not_found' | 'unknown_category' }

export async function setThoughtCategory(userId: string, thoughtId: string, categoryKey: string): Promise<SetThoughtCategoryResult> {
  await ensureUserOntologySeeded(getDb(), userId)
  const loaded = await loadOntologyForUser(getDb(), userId)
  const kind = loaded.entityKindsByKey.get(categoryKey)
  if (!kind || !kind.active || kind.kindType !== 'thought_category') return { ok: false, reason: 'unknown_category' }

  const [existing] = await getDb()
    .select()
    .from(thought)
    .where(and(eq(thought.id, thoughtId), eq(thought.userId, userId)))
    .limit(1)
  if (!existing) return { ok: false, reason: 'not_found' }

  const metadataJson = existing.metadataEncrypted
    ? await decryptTenantValue({ userId, table: 'thought', column: 'metadata', ciphertext: existing.metadataEncrypted })
    : JSON.stringify(existing.metadata ?? {})
  const prior = JSON.parse(metadataJson) as Record<string, unknown>
  const metadata: Record<string, unknown> = { ...prior, categorySource: 'person' }
  delete metadata.categoryConfidence
  delete metadata.categoryAlternatives
  delete metadata.categoryDecisionId
  delete metadata.categoryOffered

  await getDb()
    .update(thought)
    .set({
      category: kind.key,
      ontologyEntityKindId: kind.id,
      metadata,
      metadataEncrypted: await encryptTenantValue({ userId, table: 'thought', column: 'metadata', plaintext: JSON.stringify(metadata) }),
      updatedAt: new Date(),
    })
    .where(and(eq(thought.id, thoughtId), eq(thought.userId, userId)))
  // Rewrites the thought's ciphertext: a task of a shared project stays sealed with the company key.
  await reconcileThoughtKeys(userId, [thoughtId])
  await upsertThoughtNode({
    id: thoughtId,
    userId,
    category: kind.key,
    author: graphAuthorProperty({ author: existing.author, authorLabel: existing.authorLabel, authorKeyId: existing.authorKeyId }),
  })
  const decisionId = typeof prior.categoryDecisionId === 'string' ? prior.categoryDecisionId : null
  const offered = Array.isArray(prior.categoryOffered) ? (prior.categoryOffered as unknown[]) : []
  if (decisionId && offered.includes(kind.key)) {
    const { liveDecisionsPort } = await import('$lib/server/decisions/live')
    await liveDecisionsPort.label(userId, decisionId, kind.key)
  }
  return { ok: true, thoughtId, category: kind.key, previous: existing.category }
}
