import { and, desc, eq, gte, lt, lte, sql } from 'drizzle-orm'
import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import { decryptCompanyValueVia, encryptCompanyValueVia } from '$lib/server/crypto/tenant-encryption'
import { user } from '$lib/server/db/auth.schema'
import type { AppDatabase } from '$lib/server/db/context'
import { taskApplause, taskClosure, type TaskStore } from '$lib/server/db/task-closure.schema'
import { thoughtIsSharedSql } from '$lib/server/memory/shared-memory-keys'

/**
 * The task-closure record (migration 0257, plan/phase-projects-gtd.md): every completion path of
 * every task store calls recordClosure, every reopen calls removeClosure — so counts never drift
 * (closures.spec.ts walks the completion tools). Counts read every row; a title leaves this module
 * only for a shared row. Titles are company-sealed (AAD bound to the closer).
 */

export type { TaskStore }

export type ClosureInput = {
  principalId: string
  taskStore: TaskStore
  taskRef: string
  closedAt: Date
  projectEntityId: string | null
  shared: boolean
  /** Required when shared; never stored otherwise. */
  title: string | null
}

const SEAL = { table: 'task_closure', column: 'title' } as const

export class ClosureError extends Error {
  constructor(
    readonly code: 'not_found' | 'own_closure',
    message: string,
  ) {
    super(message)
  }
}

/** Writes the closure of one task (a second completion of the same task keeps the first). */
export async function recordClosure(db: AppDatabase, c: ClosureInput): Promise<void> {
  const title = c.title?.trim() ?? ''
  if (c.shared && !title) throw new Error(`recordClosure: shared closure ${c.taskStore}:${c.taskRef} needs its title`)
  const titleEncrypted = c.shared
    ? await encryptCompanyValueVia(db, { userId: c.principalId, ...SEAL, plaintext: title })
    : null
  await db
    .insert(taskClosure)
    .values({
      principalId: c.principalId,
      taskStore: c.taskStore,
      taskRef: c.taskRef,
      closedAt: c.closedAt,
      projectEntityId: c.projectEntityId,
      shared: c.shared,
      titleEncrypted,
    })
    .onConflictDoNothing({ target: [taskClosure.taskStore, taskClosure.taskRef] })
}

/** Reopened (or no longer done): its closure goes, applause with it. */
export async function removeClosure(db: AppDatabase, taskStore: TaskStore, taskRef: string): Promise<void> {
  await db.delete(taskClosure).where(and(eq(taskClosure.taskStore, taskStore), eq(taskClosure.taskRef, taskRef)))
}

/**
 * What a closure of this thought records: null when it is not a task. Shared = colleagues may read
 * the task (thoughtIsSharedSql: a task of a company-visible project, or an AI co-worker's).
 */
export async function thoughtClosureFacts(
  db: AppDatabase,
  userId: string,
  thoughtId: string,
): Promise<{ projectEntityId: string | null; shared: boolean } | null> {
  const rows = (await db.execute(sql`
    SELECT "thought"."category" AS category,
      ${thoughtIsSharedSql()} AS shared,
      (SELECT te.entity_id FROM thought_entity te JOIN canonical_entity ce ON ce.id = te.entity_id
        WHERE te.thought_id = "thought"."id" AND te.user_id = "thought"."user_id" AND ce.user_id = "thought"."user_id"
          AND ce.project_status IS NOT NULL AND ce.project_status <> 'dismissed'
        ORDER BY (ce.visibility = 'company') DESC LIMIT 1) AS project
    FROM "thought" WHERE "thought"."id" = ${thoughtId} AND "thought"."user_id" = ${userId}
  `)) as unknown as Array<{ category: string; shared: boolean; project: string | null }>
  const row = rows[0]
  if (!row || row.category !== 'task') return null
  return { projectEntityId: row.project ?? null, shared: row.shared === true }
}

/** A thought's lifecycle changed: completed records its closure, anything else removes it. */
export async function syncThoughtClosure(
  db: AppDatabase,
  input: { userId: string; thoughtId: string; completed: boolean; closedAt: Date; title: string },
): Promise<void> {
  if (!input.completed) return removeClosure(db, 'thought', input.thoughtId)
  const facts = await thoughtClosureFacts(db, input.userId, input.thoughtId)
  if (!facts) return
  await recordClosure(db, {
    principalId: input.userId,
    taskStore: 'thought',
    taskRef: input.thoughtId,
    closedAt: input.closedAt,
    ...facts,
    title: facts.shared ? input.title : null,
  })
}

export type ClosureView = {
  id: string
  /** name null: no longer a member of the company. */
  principal: { id: string; name: string | null }
  closedAt: string
  projectEntityId: string | null
  shared: boolean
  /** Only for a shared closure (and null for a shared one backfilled before titles were kept). */
  title: string | null
  applause: number
  applaudedByMe: boolean
}

export async function listClosures(
  db: AppDatabase,
  viewerId: string,
  opts: { since?: Date; before?: Date; limit: number },
): Promise<ClosureView[]> {
  const conds = [
    opts.since ? gte(taskClosure.closedAt, opts.since) : undefined,
    opts.before ? lt(taskClosure.closedAt, opts.before) : undefined,
  ].filter((c) => c !== undefined)
  const rows = await db
    .select({
      id: taskClosure.id,
      principalId: taskClosure.principalId,
      name: user.name,
      closedAt: taskClosure.closedAt,
      projectEntityId: taskClosure.projectEntityId,
      shared: taskClosure.shared,
      titleEncrypted: taskClosure.titleEncrypted,
      applause: sql<number>`(SELECT count(*)::int FROM task_applause a WHERE a.closure_id = ${taskClosure.id})`,
      mine: sql<boolean>`EXISTS (SELECT 1 FROM task_applause a WHERE a.closure_id = ${taskClosure.id} AND a.principal_id = ${viewerId})`,
    })
    .from(taskClosure)
    .leftJoin(user, eq(user.id, taskClosure.principalId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(taskClosure.closedAt), desc(taskClosure.id))
    .limit(opts.limit)
  // Privacy mode (phase-privacy-mode.md P3): a hidden person's closures stay, their name reads "Hidden person".
  const { livePrivacy } = await import('$lib/server/privacy')
  const privacy = await livePrivacy(viewerId)
  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      principal: { id: r.principalId, name: r.name === null ? null : privacy.on ? privacy.displayName({ id: r.principalId, name: r.name }) : r.name },
      closedAt: r.closedAt.toISOString(),
      projectEntityId: r.projectEntityId,
      shared: r.shared,
      title:
        r.shared && r.titleEncrypted
          ? await decryptCompanyValueVia(db, { userId: r.principalId, ...SEAL, ciphertext: r.titleEncrypted })
          : null,
      applause: Number(r.applause),
      applaudedByMe: r.mine === true,
    })),
  )
}

export type ApplauseNotice = { title: string; body: string; url: string; tag: string }

export type ApplauseDeps = {
  db: AppDatabase
  /** The closer is told (push + inbox channels of the notifications service). */
  notify: (userId: string, n: ApplauseNotice) => Promise<void>
  localeOf: (userId: string) => Promise<Locale>
  nameOf: (userId: string) => Promise<string>
}

async function closureById(db: AppDatabase, closureId: string) {
  const [row] = await db.select().from(taskClosure).where(eq(taskClosure.id, closureId)).limit(1)
  if (!row) throw new ClosureError('not_found', 'That closed task is not there (anymore): it may have been reopened.')
  return row
}

export async function applaud(d: ApplauseDeps, viewerId: string, closureId: string): Promise<{ applause: number }> {
  const c = await closureById(d.db, closureId)
  if (c.principalId === viewerId) throw new ClosureError('own_closure', 'You cannot applaud your own closed task.')
  const inserted = await d.db
    .insert(taskApplause)
    .values({ closureId, principalId: viewerId })
    .onConflictDoNothing()
    .returning({ closureId: taskApplause.closureId })
  if (inserted.length > 0) {
    const locale = await d.localeOf(c.principalId)
    const title =
      c.shared && c.titleEncrypted
        ? await decryptCompanyValueVia(d.db, { userId: c.principalId, ...SEAL, ciphertext: c.titleEncrypted })
        : null
    const who = await d.nameOf(viewerId)
    const text = title
      ? m.task_applause_notice({ name: who, title }, { locale })
      : m.task_applause_notice_private({ name: who }, { locale })
    await d.notify(c.principalId, { title: text, body: text, url: '/m/memory/projects#todos', tag: `task-applause-${closureId}` })
  }
  return { applause: await applauseCount(d.db, closureId) }
}

export async function unapplaud(db: AppDatabase, viewerId: string, closureId: string): Promise<{ applause: number }> {
  await closureById(db, closureId)
  await db.delete(taskApplause).where(and(eq(taskApplause.closureId, closureId), eq(taskApplause.principalId, viewerId)))
  return { applause: await applauseCount(db, closureId) }
}

async function applauseCount(db: AppDatabase, closureId: string): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(taskApplause)
    .where(eq(taskApplause.closureId, closureId))
  return Number(r?.n ?? 0)
}

export type ClosureCount = { principalId: string; closed: number; applauseReceived: number }

/** Per-principal numbers in `[since, until]`: every row, private ones included — numbers only, never titles. */
export async function closureCounts(
  db: AppDatabase,
  opts: { since?: Date; until?: Date } = {},
): Promise<ClosureCount[]> {
  const conds = [
    opts.since ? gte(taskClosure.closedAt, opts.since) : undefined,
    opts.until ? lte(taskClosure.closedAt, opts.until) : undefined,
  ].filter((c) => c !== undefined)
  const rows = await db
    .select({
      principalId: taskClosure.principalId,
      closed: sql<number>`count(DISTINCT ${taskClosure.id})::int`,
      applauseReceived: sql<number>`count(${taskApplause.closureId})::int`,
    })
    .from(taskClosure)
    .leftJoin(taskApplause, eq(taskApplause.closureId, taskClosure.id))
    .where(conds.length ? and(...conds) : undefined)
    .groupBy(taskClosure.principalId)
  return rows.map((r) => ({ principalId: r.principalId, closed: Number(r.closed), applauseReceived: Number(r.applauseReceived) }))
}

/**
 * The closure toasts (plan/phase-projects-gtd.md "Delivery of toasts"): each presence heartbeat
 * carries the tab's cursor and gets the closures since it. The first beat (cursor null) starts at
 * now and returns nothing, so a page load floods no backlog. Toasted: closes by people (never AI
 * co-workers), never the viewer's own, and only while the viewer's switch is on
 * (user_preference.task_closure_toasts_enabled). The cursor walks every row past it, toasted or
 * not, so a viewer who switches toasts back on gets no backlog either. One query on
 * task_closure_closed_at_idx.
 */
export type ClosureCursor = { at: string; id: string }

export type ClosureToast = {
  id: string
  who: { id: string; name: string; picture: string | null }
  /** Only for a shared closure; a private close toasts without its title. */
  title: string | null
  shared: boolean
}

const FEED_LIMIT = 50
const NIL_UUID = '00000000-0000-0000-0000-000000000000'

export function parseClosureCursor(raw: unknown): ClosureCursor | null {
  if (raw === null) return null
  const o = raw as Record<string, unknown> | undefined
  if (!o || typeof o !== 'object' || typeof o.at !== 'string' || typeof o.id !== 'string' || Number.isNaN(Date.parse(o.at)))
    throw new Error('closureCursor must be null or { at: ISO time, id: closure id }')
  if (!/^[0-9a-f-]{36}$/i.test(o.id)) throw new Error('closureCursor.id must be a closure id')
  return { at: o.at, id: o.id }
}

export async function closureToastsSince(
  db: AppDatabase,
  viewerId: string,
  cursor: ClosureCursor | null,
  now: Date = new Date(),
): Promise<{ closures: ClosureToast[]; cursor: ClosureCursor }> {
  if (!cursor) return { closures: [], cursor: { at: now.toISOString(), id: NIL_UUID } }
  const rows = (await db.execute(sql`
    SELECT c.id, c.principal_id, to_char(c.closed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at, c.shared, c.title_encrypted, u.name, u.image,
      (u.kind = 'human' AND c.principal_id <> ${viewerId}
        AND COALESCE((SELECT p.task_closure_toasts_enabled FROM user_preference p WHERE p.user_id = ${viewerId}), true)
      ) AS toast
    FROM task_closure c LEFT JOIN "user" u ON u.id = c.principal_id
    WHERE (c.closed_at, c.id) > (${cursor.at}::timestamptz, ${cursor.id}::uuid)
    ORDER BY c.closed_at, c.id
    LIMIT ${FEED_LIMIT}
  `)) as unknown as Array<{
    id: string
    principal_id: string
    /** Microseconds kept, so the cursor never re-delivers a row. */
    at: string
    shared: boolean
    title_encrypted: string | null
    name: string | null
    image: string | null
    toast: boolean | null
  }>
  const last = rows.at(-1)
  const next = last ? { at: last.at, id: last.id } : cursor
  const closures = await Promise.all(
    rows
      .filter((r) => r.toast === true && r.name !== null)
      .map(async (r) => ({
        id: r.id,
        who: { id: r.principal_id, name: r.name as string, picture: r.image },
        shared: r.shared,
        title:
          r.shared && r.title_encrypted
            ? await decryptCompanyValueVia(db, { userId: r.principal_id, ...SEAL, ciphertext: r.title_encrypted })
            : null,
      })),
  )
  return { closures, cursor: next }
}

export type ClosureDay = { principalId: string; projectEntityId: string | null; day: string; closed: number; lastClosedAt: Date }

/**
 * Closures in `[since, until]` per principal, UTC day and project: every row, private ones included —
 * numbers only, never titles (team sparklines, a project's closed count).
 */
export async function closureDays(
  db: AppDatabase,
  opts: { since?: Date; until?: Date } = {},
): Promise<ClosureDay[]> {
  const conds = [
    opts.since ? gte(taskClosure.closedAt, opts.since) : undefined,
    opts.until ? lte(taskClosure.closedAt, opts.until) : undefined,
  ].filter((c) => c !== undefined)
  const day = sql<string>`to_char(${taskClosure.closedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`
  const rows = await db
    .select({
      principalId: taskClosure.principalId,
      projectEntityId: taskClosure.projectEntityId,
      day,
      closed: sql<number>`count(*)::int`,
      lastClosedAt: sql<Date>`max(${taskClosure.closedAt})`,
    })
    .from(taskClosure)
    .where(conds.length ? and(...conds) : undefined)
    .groupBy(taskClosure.principalId, taskClosure.projectEntityId, day)
  return rows.map((r) => ({
    principalId: r.principalId,
    projectEntityId: r.projectEntityId,
    day: r.day,
    closed: Number(r.closed),
    lastClosedAt: r.lastClosedAt instanceof Date ? r.lastClosedAt : new Date(r.lastClosedAt),
  }))
}
