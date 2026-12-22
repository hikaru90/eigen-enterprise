import { desc, eq } from 'drizzle-orm'
import { getDb } from '$lib/server/db'
import { thought, userOntology } from '$lib/server/db/schema'
import { isGraphScaleQuiet } from '$lib/server/observability/graph-scale-quiet'
import { activeThoughtCategoryKinds, loadOntologyForUser } from '$lib/server/ontology-db'
import { parseOntologyProfileJson } from './types'
import {
  categoryOffer,
  memoryThoughtCategory,
  type ThoughtCategoryInput,
} from './thought-category-kind'

function logOntology(...args: Parameters<typeof console.info>): void {
  if (!isGraphScaleQuiet()) console.info(...args)
}

export type ResolvedThoughtOntologyKind = {
  /** Same as `thought.category` and `ontology_entity_kind.key`. */
  key: string
  ontologyEntityKindId: string
  /** Clef's confidence 0–1. Stored in thought.metadata.categoryConfidence. */
  confidence: number
  /** Runner-up candidates (Clef's distribution), if any. */
  alternatives: Array<{ key: string; confidence: number }>
  /** The memory.thought_category decision (its log row): a person's re-filing labels it. */
  decisionId?: string
  /** The keys Clef was offered (a label must be one of them). */
  offered?: string[]
}

export async function loadUserOntologyProfileRow(userId: string) {
  const [row] = await getDb()
    .select({ profile: userOntology.profile })
    .from(userOntology)
    .where(eq(userOntology.userId, userId))
    .limit(1)
  return row?.profile ? parseOntologyProfileJson(row.profile) : parseOntologyProfileJson({})
}

/** Last N thoughts with their categories (session context for classifier). */
export async function loadRecentThoughtsContext(
  userId: string,
  limit: number,
): Promise<Array<{ normalizedText: string; category: string }>> {
  return getDb()
    .select({ normalizedText: thought.normalizedText, category: thought.category })
    .from(thought)
    .where(eq(thought.userId, userId))
    .orderBy(desc(thought.createdAt), desc(thought.id))
    .limit(limit)
}

/** Category distribution across the last N thoughts for a soft prior. */
export async function loadCategoryDistribution(
  userId: string,
  limit: number,
): Promise<Map<string, number>> {
  const rows = await getDb()
    .select({ category: thought.category })
    .from(thought)
    .where(eq(thought.userId, userId))
    .orderBy(desc(thought.createdAt), desc(thought.id))
    .limit(limit)

  const dist = new Map<string, number>()
  for (const r of rows) {
    dist.set(r.category, (dist.get(r.category) ?? 0) + 1)
  }
  return dist
}

export type ThoughtCategoryClef = {
  decisionId: string
  choice: string
  confidence: number
  distribution: Record<string, number>
}

export type ResolveThoughtCategoryDeps = {
  /** Clef through decide() (enforced): its answer, or a throw. */
  decide(input: ThoughtCategoryInput): Promise<ThoughtCategoryClef>
}

export const liveThoughtCategoryDeps: ResolveThoughtCategoryDeps = {
  async decide(input) {
    const { decide } = await import('$lib/server/decisions/decide')
    const r = await decide(memoryThoughtCategory, input, {
      requestedBy: input.userId,
      subjectUserId: input.userId,
      judge: { none: true },
    })
    if (r.outcome !== 'decided' || !r.clef) throw new Error(`memory.thought_category: Clef gave no answer (${r.outcome}).`)
    return { decisionId: r.decisionId, choice: r.choice, confidence: r.clef.confidence, distribution: r.clef.distribution }
  },
}

/**
 * The thought's category, decided by Clef (decision kind memory.thought_category): a closed set —
 * the person's active thought categories — so never the LLM's job (AGENTS.md, decision shape).
 * `task` is never offered: only an explicit task (memory.route_input → task, memory.create_task,
 * a category the person chose) becomes a to-do (wish bb238b3f).
 */
export async function resolveThoughtCategory(
  input: { userId: string; normalized: string },
  deps: ResolveThoughtCategoryDeps = liveThoughtCategoryDeps,
): Promise<ResolvedThoughtOntologyKind> {
  const loaded = await loadOntologyForUser(getDb(), input.userId)
  const kinds = activeThoughtCategoryKinds(loaded)
  const offered = categoryOffer(kinds)
  const clef = await deps.decide({ userId: input.userId, text: input.normalized, offered })
  const row = loaded.entityKindsByKey.get(clef.choice)
  if (!row || !Object.hasOwn(offered, clef.choice)) {
    throw new Error(`memory.thought_category: "${clef.choice}" is not one of the offered categories.`)
  }
  const alternatives = Object.entries(clef.distribution)
    .filter(([key, p]) => key !== clef.choice && p > 0 && Object.hasOwn(offered, key))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([key, confidence]) => ({ key, confidence }))
  logOntology('[capture.ontology] category decided (Clef)', { key: row.key, confidence: clef.confidence })
  return {
    key: row.key,
    ontologyEntityKindId: row.id,
    confidence: clef.confidence,
    alternatives,
    decisionId: clef.decisionId,
    offered: Object.keys(offered),
  }
}

/** The metadata a decided category leaves on the thought (categorySource 'jev'). */
export function decidedCategoryMetadata(c: ResolvedThoughtOntologyKind): Record<string, unknown> {
  return {
    categorySource: 'jev',
    categoryConfidence: c.confidence,
    categoryAlternatives: c.alternatives,
    ...(c.decisionId ? { categoryDecisionId: c.decisionId } : {}),
    ...(c.offered ? { categoryOffered: c.offered } : {}),
  }
}
