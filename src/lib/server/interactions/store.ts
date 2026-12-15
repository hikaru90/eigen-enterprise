import { domainToUnicode } from 'node:url'
import { and, desc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { rowsFromDbExecute } from '$lib/server/db/execute-rows'
import { interaction, interactionBackfillRun, interactionOptOut, interactionParticipant } from '$lib/server/db/interactions.schema'
import {
  InteractionCursorError,
  type Interaction,
  type InteractionBackfillRun,
  type InteractionKeySummary,
  type InteractionKind,
  type InteractionPage,
  type InteractionParticipant,
  type InteractionReport,
  type InteractionSummary,
} from './types'

/**
 * The ledger's tables over Postgres (migration 0283). Company-level (no RLS): the ledger
 * (./ledger.ts) is the only writer; every member may read. Addresses arrive normalised
 * (parseInteractionReport) and queries normalise theirs the same way (ledger.ts).
 */

/** Upserts one report of `moduleId` and replaces its participants; `inserted` = the row is new. */
export async function upsertInteraction(db: AppDatabase, moduleId: string, r: InteractionReport): Promise<{ id: string; inserted: boolean }> {
  return db.transaction(async (tx) => {
    const now = new Date()
    const [row] = await tx
      .insert(interaction)
      .values({
        sourceModule: moduleId,
        sourceKind: r.sourceKind,
        sourceId: r.sourceId,
        occurredAt: r.occurredAt,
        direction: r.direction,
        memberUserId: r.memberUserId,
        via: r.via,
        exchangeId: r.exchangeId,
      })
      .onConflictDoUpdate({
        target: [interaction.sourceModule, interaction.sourceId],
        set: {
          sourceKind: r.sourceKind,
          occurredAt: r.occurredAt,
          direction: r.direction,
          memberUserId: r.memberUserId,
          via: r.via,
          exchangeId: r.exchangeId,
          updatedAt: now,
        },
      })
      // xmax is 0 only on a row this statement inserted (an update sets it).
      .returning({ id: interaction.id, inserted: sql<boolean>`(xmax = 0)` })
    if (!row) throw new Error(`interaction ${moduleId}/${r.sourceId} was not stored`)
    await tx.delete(interactionParticipant).where(eq(interactionParticipant.interactionId, row.id))
    await tx
      .insert(interactionParticipant)
      .values(r.participants.map((p) => ({ interactionId: row.id, address: p.address, role: p.role, occurredAt: r.occurredAt })))
    return { id: row.id, inserted: row.inserted === true }
  })
}

/** Removes `moduleId`'s interactions of these source ids (participants cascade). */
export async function withdrawInteractions(db: AppDatabase, moduleId: string, sourceIds: readonly string[]): Promise<number> {
  if (sourceIds.length === 0) return 0
  const gone = await db
    .delete(interaction)
    .where(and(eq(interaction.sourceModule, moduleId), inArray(interaction.sourceId, [...sourceIds])))
    .returning({ id: interaction.id })
  return gone.length
}

/** Removes every interaction a member was the one on our side of (they opted out). */
export async function deleteMemberInteractions(db: AppDatabase, userId: string): Promise<number> {
  const gone = await db.delete(interaction).where(eq(interaction.memberUserId, userId)).returning({ id: interaction.id })
  return gone.length
}

/** Which of these members keep their own sources out of the ledger. */
export async function optedOutAmong(db: AppDatabase, userIds: readonly string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set()
  const rows = await db
    .select({ userId: interactionOptOut.userId })
    .from(interactionOptOut)
    .where(inArray(interactionOptOut.userId, [...new Set(userIds)]))
  return new Set(rows.map((r) => r.userId))
}

/** Records the member's choice; `true` = they were not opted out before. */
export async function setOptedOut(db: AppDatabase, userId: string, out: boolean): Promise<boolean> {
  if (out) {
    const added = await db.insert(interactionOptOut).values({ userId }).onConflictDoNothing().returning({ userId: interactionOptOut.userId })
    return added.length > 0
  }
  const gone = await db.delete(interactionOptOut).where(eq(interactionOptOut.userId, userId)).returning({ userId: interactionOptOut.userId })
  return gone.length > 0
}

// ── reads ─────────────────────────────────────────────────────────────────────────────────────────

/** A page cursor: the last item's time and id. */
export function encodeCursor(at: Date, id: string): string {
  return `${at.toISOString()}~${id}`
}

export function decodeCursor(cursor: string): { at: Date; id: string } {
  const [iso, id, ...rest] = cursor.split('~')
  const at = new Date(iso ?? '')
  if (rest.length > 0 || !id || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/.test(id)) throw new InteractionCursorError()
  return { at, id }
}

async function participantsOf(db: AppDatabase, ids: string[]): Promise<Map<string, InteractionParticipant[]>> {
  const out = new Map<string, InteractionParticipant[]>()
  if (ids.length === 0) return out
  const rows = await db
    .select({ interactionId: interactionParticipant.interactionId, address: interactionParticipant.address, role: interactionParticipant.role })
    .from(interactionParticipant)
    .where(inArray(interactionParticipant.interactionId, ids))
    .orderBy(interactionParticipant.interactionId, interactionParticipant.role, interactionParticipant.address)
  for (const r of rows) out.set(r.interactionId, [...(out.get(r.interactionId) ?? []), { address: r.address, role: r.role }])
  return out
}

export type ListFilter = {
  /** Normalised, non-empty. */
  addresses: string[]
  kinds: InteractionKind[] | null
  since: Date | null
  until: Date | null
  limit: number
  cursor: string | null
}

/** Interactions with any of the addresses, newest first, `limit` per page. */
export async function listInteractions(db: AppDatabase, f: ListFilter): Promise<InteractionPage> {
  const after = f.cursor ? decodeCursor(f.cursor) : null
  const touching = db
    .selectDistinct({ id: interactionParticipant.interactionId })
    .from(interactionParticipant)
    .where(inArray(interactionParticipant.address, f.addresses))
  const rows = await db
    .select()
    .from(interaction)
    .where(
      and(
        inArray(interaction.id, touching),
        f.kinds ? inArray(interaction.sourceKind, f.kinds) : undefined,
        f.since ? gte(interaction.occurredAt, f.since) : undefined,
        f.until ? lt(interaction.occurredAt, f.until) : undefined,
        after ? sql`(${interaction.occurredAt}, ${interaction.id}) < (${after.at.toISOString()}::timestamptz, ${after.id}::uuid)` : undefined,
      ),
    )
    .orderBy(desc(interaction.occurredAt), desc(interaction.id))
    .limit(f.limit + 1)
  const page = rows.slice(0, f.limit)
  const people = await participantsOf(
    db,
    page.map((r) => r.id),
  )
  const items: Interaction[] = page.map((r) => ({
    id: r.id,
    sourceModule: r.sourceModule,
    sourceKind: r.sourceKind,
    sourceId: r.sourceId,
    occurredAt: r.occurredAt,
    direction: r.direction,
    memberUserId: r.memberUserId,
    via: r.via,
    exchangeId: r.exchangeId,
    participants: people.get(r.id) ?? [],
  }))
  const last = page.at(-1)
  return { items, next: rows.length > f.limit && last ? encodeCursor(last.occurredAt, last.id) : null }
}

const toDate = (v: unknown): Date | null => (v === null || v === undefined ? null : new Date(v as string | Date))

/** The aggregate columns of one key's matched interactions (see `summarizeMatches`). */
type KeyAggregate = Omit<InteractionSummary, 'address'>

/**
 * The aggregates of `matched` — rows (key, interaction_id) — per key at `now`. An exchange is one
 * interaction, or several of one kind sharing an exchange id (one mail in two colleagues' mailboxes):
 * totals count it once per key, `members` once per member. An interaction matched by several of a
 * key's addresses or domains is one hit (DISTINCT). Past = at or before `now`; a future meeting only
 * feeds `nextMeetingAt`. A key nothing matched has an empty aggregate.
 */
async function summarizeMatches(db: AppDatabase, matched: SQL, keys: readonly string[], now: Date): Promise<Map<string, KeyAggregate>> {
  const at = sql`${now.toISOString()}::timestamptz`
  const hits = sql`
    SELECT DISTINCT m.key, i.id, i.source_kind, i.occurred_at, i.direction, i.member_user_id,
      CASE WHEN i.exchange_id IS NULL THEN i.id::text ELSE i.source_kind || ':' || i.exchange_id END AS exchange
    FROM (${matched}) m JOIN interaction i ON i.id = m.interaction_id`
  const totals = rowsFromDbExecute<Record<string, unknown>>(
    await db.execute(sql`
      WITH hits AS (${hits})
      SELECT key,
        max(occurred_at) FILTER (WHERE occurred_at <= ${at}) AS last_at,
        min(occurred_at) FILTER (WHERE occurred_at > ${at} AND source_kind = 'meeting') AS next_meeting_at,
        count(DISTINCT exchange) FILTER (WHERE occurred_at <= ${at} AND occurred_at > ${at} - interval '30 days') AS d30,
        count(DISTINCT exchange) FILTER (WHERE occurred_at <= ${at} AND occurred_at > ${at} - interval '90 days') AS d90,
        count(DISTINCT exchange) FILTER (WHERE occurred_at <= ${at} AND direction = 'inbound') AS inbound,
        count(DISTINCT exchange) FILTER (WHERE occurred_at <= ${at} AND direction = 'outbound') AS outbound,
        count(DISTINCT exchange) FILTER (WHERE occurred_at <= ${at} AND direction = 'internal') AS internal,
        count(DISTINCT exchange) FILTER (WHERE occurred_at <= ${at} AND direction = 'meeting') AS meetings
      FROM hits GROUP BY key`),
  )
  const perMember = rowsFromDbExecute<Record<string, unknown>>(
    await db.execute(sql`
      WITH hits AS (${hits})
      SELECT key, member_user_id, count(DISTINCT exchange) AS n, max(occurred_at) AS last_at
      FROM hits WHERE occurred_at <= ${at} AND member_user_id IS NOT NULL
      GROUP BY key, member_user_id`),
  )
  const byKey = new Map(totals.map((r) => [String(r.key), r]))
  const members = new Map<string, InteractionSummary['members']>()
  for (const r of perMember) {
    const key = String(r.key)
    members.set(key, [...(members.get(key) ?? []), { memberUserId: String(r.member_user_id), count: Number(r.n), lastAt: toDate(r.last_at)! }])
  }
  return new Map(
    keys.map((key) => {
      const r = byKey.get(key)
      return [
        key,
        {
          lastInteractionAt: toDate(r?.last_at),
          nextMeetingAt: toDate(r?.next_meeting_at),
          last30Days: Number(r?.d30 ?? 0),
          last90Days: Number(r?.d90 ?? 0),
          inbound: Number(r?.inbound ?? 0),
          outbound: Number(r?.outbound ?? 0),
          internal: Number(r?.internal ?? 0),
          meetings: Number(r?.meetings ?? 0),
          members: (members.get(key) ?? []).sort(
            (a, b) => b.count - a.count || b.lastAt.getTime() - a.lastAt.getTime() || a.memberUserId.localeCompare(b.memberUserId),
          ),
        },
      ]
    }),
  )
}

/** One summary per address (normalised, non-empty) at `now` (summarizeMatches, each address its own key). */
export async function summarize(db: AppDatabase, addresses: string[], now: Date): Promise<InteractionSummary[]> {
  const list = sql.join(
    addresses.map((a) => sql`${a}`),
    sql`, `,
  )
  const matched = sql`SELECT p.address AS key, p.interaction_id FROM interaction_participant p WHERE p.address IN (${list})`
  const byKey = await summarizeMatches(db, matched, addresses, now)
  return addresses.map((address) => ({ address, ...byKey.get(address)! }))
}

/** One key of `summarizeKeys`, as the ledger checked it: normalised addresses, registrable domains. */
export type SummaryKeyQuery = { key: string; addresses: string[]; domains: string[] }

/** A domain's host forms as addresses may hold them: the ASCII (punycode) form and, when it differs, the Unicode one. */
export function domainHostForms(domain: string): string[] {
  return [...new Set([domain, domainToUnicode(domain)].filter((h) => h.length > 0))]
}

const reversed = (host: string) => [...host].reverse().join('')

/**
 * One aggregate per key at `now`: interactions with any of its addresses, or with an address at one
 * of its domains or a subdomain (structure: the reversed host is the domain's, or starts with it and
 * a dot — an index range, migration 0286). `exclude`: addresses that match no key (privacy mode's
 * hidden members, for a reader they are hidden from).
 */
export async function summarizeKeys(db: AppDatabase, keys: readonly SummaryKeyQuery[], now: Date, exclude: readonly string[]): Promise<InteractionKeySummary[]> {
  const byAddress = keys.flatMap((k) => k.addresses.map((a) => sql`(${k.key}::text, ${a}::text)`))
  const byDomain = keys.flatMap((k) => k.domains.flatMap((d) => domainHostForms(d).map((h) => sql`(${k.key}::text, ${reversed(h)}::text)`)))
  const notExcluded =
    exclude.length === 0
      ? sql``
      : sql` AND p.address NOT IN (${sql.join(
          exclude.map((a) => sql`${a}`),
          sql`, `,
        )})`
  const rhost = sql`reverse(split_part(p.address, '@', 2))`
  const branches: SQL[] = []
  if (byAddress.length > 0)
    branches.push(sql`SELECT w.key, p.interaction_id FROM (VALUES ${sql.join(byAddress, sql`, `)}) AS w(key, address)
      JOIN interaction_participant p ON p.address = w.address${notExcluded}`)
  if (byDomain.length > 0)
    branches.push(sql`SELECT w.key, p.interaction_id FROM (VALUES ${sql.join(byDomain, sql`, `)}) AS w(key, rhost)
      JOIN interaction_participant p ON (${rhost} = w.rhost OR (${rhost} ~>=~ (w.rhost || '.') AND ${rhost} ~<~ (w.rhost || '/')))${notExcluded}`)
  if (branches.length === 0) throw new Error('summarizeKeys: no key names an address or a domain')
  const matched = sql.join(branches, sql` UNION ALL `)
  const byKey = await summarizeMatches(
    db,
    matched,
    keys.map((k) => k.key),
    now,
  )
  return keys.map((k) => ({ key: k.key, ...byKey.get(k.key)! }))
}

// ── backfill runs ─────────────────────────────────────────────────────────────────────────────────

const toRun = (r: typeof interactionBackfillRun.$inferSelect): InteractionBackfillRun => ({ ...r })

export async function insertBackfillRun(db: AppDatabase, requestedBy: string, memberUserId: string | null): Promise<InteractionBackfillRun> {
  const [r] = await db.insert(interactionBackfillRun).values({ requestedBy, memberUserId }).returning()
  if (!r) throw new Error('the interactions backfill run was not recorded')
  return toRun(r)
}

export async function getBackfillRun(db: AppDatabase, id: string): Promise<InteractionBackfillRun | null> {
  const [r] = await db.select().from(interactionBackfillRun).where(eq(interactionBackfillRun.id, id)).limit(1)
  return r ? toRun(r) : null
}

export async function latestBackfillRuns(db: AppDatabase, limit: number): Promise<InteractionBackfillRun[]> {
  return (await db.select().from(interactionBackfillRun).orderBy(desc(interactionBackfillRun.createdAt)).limit(limit)).map(toRun)
}

/** Runs of this scope (null = company-wide) that are queued, or running and started after `runningSince`. */
export async function activeBackfillRuns(db: AppDatabase, memberUserId: string | null, runningSince: Date): Promise<InteractionBackfillRun[]> {
  const scope = memberUserId === null ? sql`${interactionBackfillRun.memberUserId} IS NULL` : eq(interactionBackfillRun.memberUserId, memberUserId)
  const rows = await db
    .select()
    .from(interactionBackfillRun)
    .where(
      and(
        scope,
        sql`(${interactionBackfillRun.status} = 'pending' OR (${interactionBackfillRun.status} = 'running' AND ${interactionBackfillRun.startedAt} > ${runningSince.toISOString()}::timestamptz))`,
      ),
    )
  return rows.map(toRun)
}

/** Marks runs that have been running since before `runningSince` failed: the process that ran them is gone. */
export async function failStaleBackfillRuns(db: AppDatabase, runningSince: Date): Promise<number> {
  const cut = await db
    .update(interactionBackfillRun)
    .set({ status: 'failed', error: 'The server stopped while this backfill ran. Start it again; it is safe to repeat.', finishedAt: new Date() })
    .where(and(eq(interactionBackfillRun.status, 'running'), lt(interactionBackfillRun.startedAt, runningSince)))
    .returning({ id: interactionBackfillRun.id })
  return cut.length
}

/** pending → running; false when the run is not pending (already taken or finished). */
export async function startBackfillRun(db: AppDatabase, id: string): Promise<boolean> {
  const taken = await db
    .update(interactionBackfillRun)
    .set({ status: 'running', startedAt: new Date() })
    .where(and(eq(interactionBackfillRun.id, id), eq(interactionBackfillRun.status, 'pending')))
    .returning({ id: interactionBackfillRun.id })
  return taken.length > 0
}

export async function finishBackfillRun(
  db: AppDatabase,
  id: string,
  outcome: { status: 'done'; counts: Record<string, Record<string, number>> } | { status: 'failed'; counts: Record<string, Record<string, number>>; error: string },
): Promise<void> {
  await db
    .update(interactionBackfillRun)
    .set({ status: outcome.status, counts: outcome.counts, error: outcome.status === 'failed' ? outcome.error : null, finishedAt: new Date() })
    .where(eq(interactionBackfillRun.id, id))
}
