import type { WikiCitedSource, WikiIndexEntry, WikiLogLine, WikiLogOp, WikiPageKind, WikiPageView, WikiRevisionCause, WikiRevisionView } from './types'
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { openBrainValue } from '$lib/server/brain/intake/seal'
import type { BrainItem, BrainQueueItem } from '$lib/server/brain/intake/types'
import { brainItem } from '$lib/server/db/brain-intake.schema'
import { brainWikiCitation, brainWikiLog, brainWikiPage, brainWikiRevision, brainWikiSchema } from '$lib/server/db/company-wiki.schema'
import type { AppDatabase } from '$lib/server/db/context'
import { parsePage } from './markdown'
import { DEFAULT_WIKI_SCHEMA } from './schema-default'

/**
 * The company wiki's storage (plan/phase-brain-wiki.md §3.2). Writes run on the admin pool (the
 * compiler, the admin tools); reads run on whatever handle the caller passes (members read through
 * RLS). A page change is always: page row + one append-only revision + its citations replaced.
 */

export type StoredPage = WikiPageView & { id: string; deletedAt: Date | null }

const pageCols = {
  id: brainWikiPage.id,
  slug: brainWikiPage.slug,
  kind: brainWikiPage.kind,
  title: brainWikiPage.title,
  indexLine: brainWikiPage.indexLine,
  body: brainWikiPage.body,
  version: brainWikiPage.version,
  entityKey: brainWikiPage.entityKey,
  sourceCount: brainWikiPage.sourceCount,
  updatedAt: brainWikiPage.updatedAt,
  deletedAt: brainWikiPage.deletedAt,
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// ─── schema page ─────────────────────────────────────────────────────────────

export async function currentSchema(db: AppDatabase): Promise<{ version: number; body: string; setBy: string | null } | null> {
  const [row] = await db.select().from(brainWikiSchema).orderBy(desc(brainWikiSchema.version)).limit(1)
  return row ? { version: row.version, body: row.body, setBy: row.setBy } : null
}

/** The current schema; seeds version 1 with the default the first time (admin pool). */
export async function ensureSchema(db: AppDatabase): Promise<{ version: number; body: string; setBy: string | null }> {
  const current = await currentSchema(db)
  if (current) return current
  await db.insert(brainWikiSchema).values({ version: 1, body: DEFAULT_WIKI_SCHEMA, setBy: null }).onConflictDoNothing()
  return (await currentSchema(db))!
}

export async function setSchema(db: AppDatabase, body: string, setBy: string): Promise<number> {
  const current = await ensureSchema(db)
  const version = current.version + 1
  await db.insert(brainWikiSchema).values({ version, body, setBy })
  await appendLog(db, 'schema', `version ${version}`, `set by ${setBy}`)
  return version
}

// ─── pages ───────────────────────────────────────────────────────────────────

export async function livePages(db: AppDatabase, where?: { slugs?: string[]; entityKeys?: string[] }): Promise<StoredPage[]> {
  if (where?.slugs && where.slugs.length === 0) return []
  if (where?.entityKeys && where.entityKeys.length === 0) return []
  return (await db
    .select(pageCols)
    .from(brainWikiPage)
    .where(
      and(
        isNull(brainWikiPage.deletedAt),
        where?.slugs ? inArray(brainWikiPage.slug, where.slugs) : undefined,
        where?.entityKeys ? inArray(brainWikiPage.entityKey, where.entityKeys) : undefined,
      ),
    )
    .orderBy(asc(brainWikiPage.slug))) as StoredPage[]
}

export async function pageBySlugAny(db: AppDatabase, slug: string): Promise<StoredPage | null> {
  const [row] = await db.select(pageCols).from(brainWikiPage).where(eq(brainWikiPage.slug, slug)).limit(1)
  return (row as StoredPage | undefined) ?? null
}

export async function liveSlugs(db: AppDatabase): Promise<Set<string>> {
  const rows = await db.select({ slug: brainWikiPage.slug }).from(brainWikiPage).where(isNull(brainWikiPage.deletedAt))
  return new Set(rows.map((r) => r.slug))
}

/** Live pages with a section citing this intake item. */
export async function pagesCiting(db: AppDatabase, itemId: string): Promise<StoredPage[]> {
  return (await db
    .selectDistinct(pageCols)
    .from(brainWikiPage)
    .innerJoin(brainWikiCitation, eq(brainWikiCitation.pageId, brainWikiPage.id))
    .where(and(eq(brainWikiCitation.brainItemId, itemId), isNull(brainWikiPage.deletedAt)))) as StoredPage[]
}

/**
 * Lexical recall over the index (plan §4.1 step 1): pages whose title or index line share words
 * with the item's title and opening text, best first. Candidates only — Jev decides.
 */
export async function lexicalCandidates(db: AppDatabase, text: string, limit: number): Promise<StoredPage[]> {
  const query = text.slice(0, 2_000)
  return (await db
    .select(pageCols)
    .from(brainWikiPage)
    .where(
      and(
        isNull(brainWikiPage.deletedAt),
        sql`to_tsvector('simple', ${brainWikiPage.title} || ' ' || ${brainWikiPage.indexLine}) @@ nullif(replace(plainto_tsquery('simple', ${query})::text, '&', '|'), '')::tsquery`,
      ),
    )
    .orderBy(
      desc(sql`ts_rank(to_tsvector('simple', ${brainWikiPage.title} || ' ' || ${brainWikiPage.indexLine}), nullif(replace(plainto_tsquery('simple', ${query})::text, '&', '|'), '')::tsquery)`),
      asc(brainWikiPage.slug),
    )
    .limit(limit)) as StoredPage[]
}

export type PageWrite = {
  slug: string
  kind: WikiPageKind
  title: string
  indexLine: string
  body: string
  entityKey: string | null
  cause: WikiRevisionCause
  item: { id: string; version: number } | null
  runId: string
  costUsd: number | null
}

/**
 * Creates, revives or updates the page `slug` (an existing row is matched by slug), appends a
 * revision and replaces its citations with the item ids the body's sections cite. Returns the page.
 */
export async function writePage(db: AppDatabase, w: PageWrite): Promise<StoredPage> {
  const { sections } = parsePage(w.body)
  const cites = sections.flatMap((s) => s.cites.filter((id) => UUID.test(id)).map((id) => ({ anchor: s.anchor, id })))
  const ids = [...new Set(cites.map((c) => c.id))]
  const versions = new Map<string, number>()
  if (ids.length) {
    const rows = await db.select({ id: brainItem.id, version: brainItem.version }).from(brainItem).where(inArray(brainItem.id, ids))
    for (const r of rows) versions.set(r.id, r.version)
    const missing = ids.filter((id) => !versions.has(id))
    if (missing.length) throw new Error(`Wiki page ${w.slug} cites unknown intake items: ${missing.join(', ')}`)
  }
  const existing = await pageBySlugAny(db, w.slug)
  const fields = {
    kind: w.kind,
    title: w.title,
    indexLine: w.indexLine,
    body: w.body,
    entityKey: w.entityKey,
    sourceCount: ids.length,
    updatedAt: sql`now()`,
    deletedAt: null,
  }
  const [page] = existing
    ? await db
        .update(brainWikiPage)
        .set({ ...fields, version: sql`${brainWikiPage.version} + 1` })
        .where(eq(brainWikiPage.id, existing.id))
        .returning(pageCols)
    : await db
        .insert(brainWikiPage)
        .values({ ...fields, slug: w.slug, version: 1 })
        .returning(pageCols)
  const stored = page as StoredPage
  await db.insert(brainWikiRevision).values({
    pageId: stored.id,
    version: stored.version,
    title: w.title,
    indexLine: w.indexLine,
    body: w.body,
    deleted: false,
    cause: w.cause,
    brainItemId: w.item?.id ?? null,
    brainItemVersion: w.item?.version ?? null,
    runId: w.runId,
    costUsd: w.costUsd,
  })
  await db.delete(brainWikiCitation).where(eq(brainWikiCitation.pageId, stored.id))
  const uniq = new Map(cites.map((c) => [`${c.anchor}\u0000${c.id}`, c]))
  if (uniq.size) {
    await db
      .insert(brainWikiCitation)
      .values([...uniq.values()].map((c) => ({ pageId: stored.id, anchor: c.anchor, brainItemId: c.id, itemVersion: versions.get(c.id)! })))
  }
  return stored
}

/** Removes a page from the wiki (soft: its revisions stay) with a `deleted` revision; drops its citations. */
export async function deletePage(
  db: AppDatabase,
  page: StoredPage,
  w: Pick<PageWrite, 'cause' | 'item' | 'runId' | 'costUsd'>,
): Promise<void> {
  const [row] = await db
    .update(brainWikiPage)
    .set({ deletedAt: sql`now()`, updatedAt: sql`now()`, version: sql`${brainWikiPage.version} + 1`, sourceCount: 0 })
    .where(eq(brainWikiPage.id, page.id))
    .returning({ version: brainWikiPage.version })
  await db.insert(brainWikiRevision).values({
    pageId: page.id,
    version: row!.version,
    title: page.title,
    indexLine: page.indexLine,
    body: '',
    deleted: true,
    cause: w.cause,
    brainItemId: w.item?.id ?? null,
    brainItemVersion: w.item?.version ?? null,
    runId: w.runId,
    costUsd: w.costUsd,
  })
  await db.delete(brainWikiCitation).where(eq(brainWikiCitation.pageId, page.id))
}

// ─── items the wiki may cite ─────────────────────────────────────────────────

export type CitableItem = Pick<BrainItem, 'title' | 'text' | 'ref' | 'occurredAt'> & { id: string; version: number }

/** Of these intake items, the ones still live and shared with the whole company, title and text opened (sealed at rest, W1b). */
export async function citableItems(db: AppDatabase, ids: readonly string[]): Promise<Map<string, CitableItem>> {
  if (ids.length === 0) return new Map()
  const rows = await db
    .select({
      id: brainItem.id,
      version: brainItem.version,
      sourceModule: brainItem.sourceModule,
      sourceKind: brainItem.sourceKind,
      sourceId: brainItem.sourceId,
      title: brainItem.title,
      text: brainItem.text,
      ref: brainItem.ref,
      occurredAt: brainItem.occurredAt,
    })
    .from(brainItem)
    .where(and(inArray(brainItem.id, [...ids]), isNull(brainItem.deletedAt), sql`${brainItem.audience}->>'kind' = 'company'`))
  const out = new Map<string, CitableItem>()
  for (const r of rows) {
    out.set(r.id, {
      id: r.id,
      version: r.version,
      title: await openBrainValue(db, r, 'title', r.title),
      text: await openBrainValue(db, r, 'text', r.text),
      ref: r.ref,
      occurredAt: r.occurredAt,
    })
  }
  return out
}

export function isCitable(item: BrainQueueItem): boolean {
  return !item.deleted && item.audience.kind === 'company'
}

// ─── log ─────────────────────────────────────────────────────────────────────

export async function appendLog(db: AppDatabase, op: WikiLogOp, subject: string, detail: string | null = null): Promise<void> {
  // clock_timestamp, not now(): lines written in one transaction keep their order.
  await db.insert(brainWikiLog).values({ at: sql`clock_timestamp()`, op, subject: subject.replace(/\s+/g, ' ').trim().slice(0, 300), detail })
}

/** Karpathy's log line: `[YYYY-MM-DD] op | subject`. */
export function logLine(at: Date, op: string, subject: string): string {
  return `[${at.toISOString().slice(0, 10)}] ${op} | ${subject}`
}

export async function readLog(db: AppDatabase, limit: number): Promise<WikiLogLine[]> {
  const rows = await db
    .select()
    .from(brainWikiLog)
    .orderBy(desc(brainWikiLog.at), desc(brainWikiLog.id))
    .limit(Math.max(1, Math.min(limit, 500)))
  return rows.map((r) => ({ at: r.at, op: r.op, subject: r.subject, detail: r.detail, line: logLine(r.at, r.op, r.subject) }))
}

// ─── reads ───────────────────────────────────────────────────────────────────

export async function indexEntries(db: AppDatabase): Promise<WikiIndexEntry[]> {
  return db
    .select({
      slug: brainWikiPage.slug,
      kind: brainWikiPage.kind,
      title: brainWikiPage.title,
      indexLine: brainWikiPage.indexLine,
      sourceCount: brainWikiPage.sourceCount,
      updatedAt: brainWikiPage.updatedAt,
    })
    .from(brainWikiPage)
    .where(isNull(brainWikiPage.deletedAt))
}

export async function history(db: AppDatabase, slug: string): Promise<WikiRevisionView[] | null> {
  const page = await pageBySlugAny(db, slug)
  if (!page) return null
  const rows = await db.select().from(brainWikiRevision).where(eq(brainWikiRevision.pageId, page.id)).orderBy(desc(brainWikiRevision.version))
  return rows.map((r) => ({
    version: r.version,
    cause: r.cause,
    deleted: r.deleted,
    title: r.title,
    indexLine: r.indexLine,
    body: r.body,
    brainItemId: r.brainItemId,
    brainItemVersion: r.brainItemVersion,
    runId: r.runId,
    costUsd: r.costUsd,
    createdAt: r.createdAt,
  }))
}

/**
 * The sources cited by these pages' sections, keyed `pageId \0 anchor \0 itemId`, titles opened.
 * Runs on the caller's handle: items the reader may not see are simply not returned (RLS).
 */
export async function citedSources(db: AppDatabase, pageIds: readonly string[]): Promise<Map<string, WikiCitedSource>> {
  if (pageIds.length === 0) return new Map()
  const rows = await db
    .select({
      pageId: brainWikiCitation.pageId,
      anchor: brainWikiCitation.anchor,
      citedVersion: brainWikiCitation.itemVersion,
      id: brainItem.id,
      sourceModule: brainItem.sourceModule,
      sourceKind: brainItem.sourceKind,
      sourceId: brainItem.sourceId,
      title: brainItem.title,
      ref: brainItem.ref,
    })
    .from(brainWikiCitation)
    .innerJoin(brainItem, eq(brainItem.id, brainWikiCitation.brainItemId))
    .where(and(inArray(brainWikiCitation.pageId, [...pageIds]), isNull(brainItem.deletedAt)))
  const out = new Map<string, WikiCitedSource>()
  for (const r of rows) {
    out.set(`${r.pageId}\u0000${r.anchor}\u0000${r.id}`, {
      itemId: r.id,
      sourceModule: r.sourceModule,
      sourceKind: r.sourceKind,
      sourceId: r.sourceId,
      citedVersion: r.citedVersion,
      ref: r.ref,
      title: await openBrainValue(db, r, 'title', r.title),
    })
  }
  return out
}

/** Intake items by id with their audience kind and liveness (the file-answer structure check). */
export async function itemAudiences(db: AppDatabase, ids: readonly string[]): Promise<Map<string, { audience: BrainItem['audience']['kind']; deleted: boolean }>> {
  if (ids.length === 0) return new Map()
  const rows = await db
    .select({ id: brainItem.id, kind: sql<BrainItem['audience']['kind']>`${brainItem.audience}->>'kind'`, deletedAt: brainItem.deletedAt })
    .from(brainItem)
    .where(inArray(brainItem.id, [...ids]))
  return new Map(rows.map((r) => [r.id, { audience: r.kind, deleted: r.deletedAt !== null }]))
}

// ─── rebuild ─────────────────────────────────────────────────────────────────

/**
 * brain.wiki_rebuild: removes every compiled page (a `rebuild` revision each; person and role pages
 * stay, code rebuilds them anyway) and puts every intake item back on the wiki's queue, so the
 * compiler builds the wiki again from its sources over the next ticks. Revisions and the log stay.
 */
export async function rebuildWiki(db: AppDatabase, requestedBy: string, runId: string): Promise<{ removedPages: number; requeuedItems: number }> {
  return db.transaction(async (tx) => {
    const t = tx as unknown as AppDatabase
    const pages = (await livePages(t)).filter((p) => p.kind !== 'person' && p.kind !== 'role')
    for (const page of pages) await deletePage(t, page, { cause: 'rebuild', item: null, runId, costUsd: null })
    const requeued = await t.execute<{ item_id: string }>(
      sql`update brain_item_consumer_state set status = 'pending', processed_version = null, attempts = 0, error = null, updated_at = now() where consumer = 'wiki' returning item_id`,
    )
    await appendLog(t, 'rebuild', `${pages.length} pages`, `requested by ${requestedBy}; ${requeued.length} items queued again`)
    return { removedPages: pages.length, requeuedItems: requeued.length }
  })
}
