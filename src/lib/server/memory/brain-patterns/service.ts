import { buildPatternGraph, type PatternGraphEdge, type PatternMention } from '$lib/memory/brain-patterns/pattern-graph'
import type { BrainPatternsView } from '$lib/memory/brain-patterns/view'
import { validatePatternsPayload } from './contract'
import {
  PATTERNS_WINDOW_DAYS,
  buildPatternsLlmInput,
  isoDay,
  patternsWindowStart,
  type PatternCommunityOverlay,
  type PatternThoughtRow,
  type PatternThreadActivityRow,
  type PatternsLlmInput,
} from './input'

/**
 * Brain patterns (wishes 2026-12-03 stream M, ported from eigenMesh Patterns): what the brain
 * notices across ONE person's recent thoughts. The window's thought rows, the graph community
 * overlays and project activity become a structured summary; ONE judge call writes the insight
 * and patterns; the contract validates them; each pattern gets its slice of the knowledge graph
 * (thought_entity mentions + AGE ENTITY_RELATES among them). The result is stored once per
 * person per UTC day (brain_pattern_digest), so reads (brain page, dashboard, CLI) cost no call.
 * A failed judge call throws (no fallback copy) and stores nothing, so the next read retries.
 */

type OkView = Extract<BrainPatternsView, { status: 'ok' }>

export type BrainPatternsDeps = {
  loadDigest(userId: string, day: string): Promise<OkView | null>
  /** Stores the day's digest; first writer wins (a concurrent writer's row is kept). */
  saveDigest(userId: string, day: string, view: OkView): Promise<void>
  loadRows(userId: string, since: Date): Promise<PatternThoughtRow[]>
  loadOverlays(userId: string): Promise<PatternCommunityOverlay[]>
  loadThreadActivity(userId: string, since: Date): Promise<PatternThreadActivityRow[]>
  judge(userId: string, input: PatternsLlmInput): Promise<unknown>
  loadMentions(userId: string, thoughtIds: string[]): Promise<PatternMention[]>
  loadRelations(userId: string, entityIds: string[]): Promise<PatternGraphEdge[]>
}

const inFlight = new Map<string, Promise<BrainPatternsView>>()

/** Today's patterns: the stored digest, the run already in flight, or one new judge call. */
export function getBrainPatterns(userId: string, deps: BrainPatternsDeps, now: Date = new Date()): Promise<BrainPatternsView> {
  const day = isoDay(now)
  const key = `${userId}:${day}`
  const running = inFlight.get(key)
  if (running) return running
  const run = (async () => (await deps.loadDigest(userId, day)) ?? compute(userId, day, now, deps))().finally(() =>
    inFlight.delete(key),
  )
  inFlight.set(key, run)
  return run
}

/** Today's patterns as they stand, never asking the judge: the stored digest, "empty" when there is nothing to notice, null = not written yet. */
export async function brainPatternsWritten(userId: string, deps: BrainPatternsDeps, now: Date = new Date()): Promise<BrainPatternsView | null> {
  const day = isoDay(now)
  const stored = await deps.loadDigest(userId, day)
  if (stored) return stored
  const rows = await deps.loadRows(userId, patternsWindowStart(now, PATTERNS_WINDOW_DAYS))
  // The catalog comes from the thought rows alone (input.ts): the overlays only label them.
  const input = buildPatternsLlmInput({ rows, overlays: [], threadActivity: [], today: now, windowDays: PATTERNS_WINDOW_DAYS })
  return input.thoughtCatalog.length === 0 ? { status: 'empty', day, windowDays: PATTERNS_WINDOW_DAYS } : null
}

async function compute(userId: string, day: string, now: Date, deps: BrainPatternsDeps): Promise<BrainPatternsView> {
  const since = patternsWindowStart(now, PATTERNS_WINDOW_DAYS)
  const [rows, overlays, threadActivity] = await Promise.all([
    deps.loadRows(userId, since),
    deps.loadOverlays(userId),
    deps.loadThreadActivity(userId, since),
  ])
  const input = buildPatternsLlmInput({ rows, overlays, threadActivity, today: now, windowDays: PATTERNS_WINDOW_DAYS })
  // Nothing readable in the window: nothing to cite — not an error and not worth a call; not stored.
  if (input.thoughtCatalog.length === 0) return { status: 'empty', day, windowDays: PATTERNS_WINDOW_DAYS }

  const known = new Set(input.thoughtCatalog.map((e) => e.id))
  const validated = validatePatternsPayload(await deps.judge(userId, input), known)

  const summaryById = new Map(input.thoughtCatalog.map((e) => [e.id, e.summary]))
  const cited = [...new Set(validated.patterns.flatMap((p) => p.thoughtIds))]
  const mentions = await deps.loadMentions(userId, cited)
  const entityIds = [...new Set(mentions.map((m) => m.entityId))]
  const relations = entityIds.length >= 2 ? await deps.loadRelations(userId, entityIds) : []

  const view: OkView = {
    status: 'ok',
    day,
    createdAt: now.toISOString(),
    windowDays: PATTERNS_WINDOW_DAYS,
    insight: validated.insight,
    patterns: validated.patterns.map((p) => ({ ...p, graph: buildPatternGraph(p.thoughtIds, mentions, relations) })),
    thoughtPreviews: cited.flatMap((id) => {
      const summary = summaryById.get(id)
      return summary ? [{ id, summary }] : []
    }),
  }
  await deps.saveDigest(userId, day, view)
  return (await deps.loadDigest(userId, day)) ?? view
}

/** Test seam. */
export function clearBrainPatternsInFlight(): void {
  inFlight.clear()
}
