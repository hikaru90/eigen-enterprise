import type { BrainPatternsDeps } from './service'
import { and, eq, gte, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import type { BrainPatternsView } from '$lib/memory/brain-patterns/view'
import { decryptTenantValue, encryptTenantValue } from '$lib/server/crypto/tenant-encryption'
import { getDb } from '$lib/server/db'
import {
  brainPatternDigest,
  canonicalEntity,
  communityMember,
  communitySummary,
  graphCommunity,
  thought,
  thoughtEntity,
} from '$lib/server/db/schema'
import { fetchEntityRelationsAmong } from '$lib/server/graph/age'
import { PATTERNS_CATALOG_LIMIT, PATTERN_ROW_SUMMARY_MAX_LENGTH, type PatternThoughtRow } from './input'
import { runBrainPatternsJudge } from './judge'

/**
 * The live store behind brain patterns: every query is scoped to the person (eq userId, and
 * RLS on the tenant connection). Embeddings are never selected. The day's digest is sealed
 * with the person's key.
 */

type OkView = Extract<BrainPatternsView, { status: 'ok' }>
const TABLE = 'brain_pattern_digest'
const COLUMN = 'payload'
/** Newest rows considered per run; counts beyond this are not loaded. */
const ROW_LIMIT = 400
const OVERLAY_NAME_MAX = 48

async function summarize(
  userId: string,
  row: { normalizedText: string | null; normalizedTextEncrypted: string | null },
): Promise<string | null> {
  const text = row.normalizedTextEncrypted
    ? await decryptTenantValue({ userId, table: 'thought', column: 'normalized_text', ciphertext: row.normalizedTextEncrypted })
    : row.normalizedText
  const trimmed = text?.trim() ?? ''
  if (!trimmed) return null
  return trimmed.slice(0, PATTERN_ROW_SUMMARY_MAX_LENGTH)
}

function clampName(value: string): string {
  return value.length > OVERLAY_NAME_MAX ? `${value.slice(0, OVERLAY_NAME_MAX - 1)}…` : value
}

export const liveBrainPatternsDeps: BrainPatternsDeps = {
  async loadDigest(userId, day) {
    const [row] = await getDb()
      .select({ payload: brainPatternDigest.payloadEncrypted })
      .from(brainPatternDigest)
      .where(and(eq(brainPatternDigest.userId, userId), eq(brainPatternDigest.day, day)))
      .limit(1)
    if (!row) return null
    const json = await decryptTenantValue({ userId, table: TABLE, column: COLUMN, ciphertext: row.payload })
    return JSON.parse(json) as OkView
  },

  async saveDigest(userId, day, view) {
    const payloadEncrypted = await encryptTenantValue({ userId, table: TABLE, column: COLUMN, plaintext: JSON.stringify(view), scope: 'person' })
    await getDb().insert(brainPatternDigest).values({ userId, day, payloadEncrypted }).onConflictDoNothing()
  },

  async loadRows(userId, since) {
    const rows = await getDb()
      .select({
        id: thought.id,
        category: thought.category,
        createdAt: thought.createdAt,
        primaryCommunityIds: thought.primaryCommunityIds,
        normalizedText: thought.normalizedText,
        normalizedTextEncrypted: thought.normalizedTextEncrypted,
      })
      .from(thought)
      .where(and(eq(thought.userId, userId), gte(thought.createdAt, since), ne(thought.lifecycleStatus, 'archived')))
      .orderBy(sql`${thought.createdAt} desc`)
      .limit(ROW_LIMIT)
    const out: PatternThoughtRow[] = []
    for (const [index, row] of rows.entries()) {
      out.push({
        id: row.id,
        category: row.category,
        createdAt: row.createdAt,
        communityIds: row.primaryCommunityIds ?? [],
        summary: index < PATTERNS_CATALOG_LIMIT ? await summarize(userId, row) : null,
      })
    }
    return out
  },

  async loadOverlays(userId) {
    const db = getDb()
    const communities = await db.select({ id: graphCommunity.id }).from(graphCommunity).where(eq(graphCommunity.userId, userId))
    if (communities.length === 0) return []
    const ids = communities.map((c) => c.id)
    const [summaries, members] = await Promise.all([
      db
        .select({ communityId: communitySummary.communityId, short: communitySummary.summaryShort, text: communitySummary.summaryText })
        .from(communitySummary)
        .where(and(eq(communitySummary.userId, userId), inArray(communitySummary.communityId, ids))),
      db
        .select({ communityId: communityMember.communityId, label: canonicalEntity.label })
        .from(communityMember)
        .innerJoin(canonicalEntity, eq(canonicalEntity.id, communityMember.canonicalEntityId))
        .where(and(eq(communityMember.userId, userId), inArray(communityMember.communityId, ids))),
    ])
    const summaryOf = new Map(summaries.map((s) => [s.communityId, s.short?.trim() || s.text?.trim() || '']))
    const labelsOf = new Map<string, string[]>()
    for (const m of members) labelsOf.set(m.communityId, [...(labelsOf.get(m.communityId) ?? []), m.label])
    // A community's name: its summary title, else its first member labels (structure, no meaning).
    return ids.flatMap((id) => {
      const name = summaryOf.get(id) || (labelsOf.get(id) ?? []).slice(0, 3).join(', ')
      return name ? [{ id, name: clampName(name) }] : []
    })
  },

  async loadThreadActivity(userId, since) {
    return getDb()
      .select({
        label: canonicalEntity.label,
        recentThoughtCount: sql<number>`count(distinct ${thoughtEntity.thoughtId})`.mapWith(Number),
      })
      .from(canonicalEntity)
      .innerJoin(thoughtEntity, and(eq(thoughtEntity.entityId, canonicalEntity.id), eq(thoughtEntity.userId, userId)))
      .innerJoin(
        thought,
        and(eq(thought.id, thoughtEntity.thoughtId), gte(thought.createdAt, since), ne(thought.lifecycleStatus, 'archived')),
      )
      .where(and(eq(canonicalEntity.userId, userId), isNotNull(canonicalEntity.projectStatus)))
      .groupBy(canonicalEntity.id, canonicalEntity.label)
  },

  judge: runBrainPatternsJudge,

  async loadMentions(userId, thoughtIds) {
    if (thoughtIds.length === 0) return []
    return getDb()
      .select({
        thoughtId: thoughtEntity.thoughtId,
        entityId: canonicalEntity.id,
        label: canonicalEntity.label,
        type: canonicalEntity.entityType,
      })
      .from(thoughtEntity)
      .innerJoin(canonicalEntity, and(eq(canonicalEntity.id, thoughtEntity.entityId), eq(canonicalEntity.userId, userId)))
      .where(and(eq(thoughtEntity.userId, userId), inArray(thoughtEntity.thoughtId, thoughtIds)))
  },

  loadRelations: (userId, entityIds) => fetchEntityRelationsAmong({ userId, entityIds }),
}
