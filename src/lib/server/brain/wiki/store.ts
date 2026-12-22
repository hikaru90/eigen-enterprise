import type { WikiCitedSource, WikiIndexEntry, WikiLogLine, WikiLogOp, WikiPageKind, WikiPageView, WikiRevisionCause, WikiRevisionView } from './types'
import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { openBrainValue } from '$lib/server/brain/intake/seal'
import type { BrainItem, BrainQueueItem } from '$lib/server/brain/intake/types'
import { brainItem } from '$lib/server/db/brain-intake.schema'
import { brainWikiAlias, brainWikiCitation, brainWikiLintMark, brainWikiLog, brainWikiPage, brainWikiRevision, brainWikiSchema } from '$lib/server/db/company-wiki.schema'
import type { AppDatabase } from '$lib/server/db/context'
import { parsePage } from './markdown'
import { DEFAULT_WIKI_SCHEMA } from './schema-default'
import { isSealed, openWikiValue, sealWikiValue, type WikiSealedRow } from './seal'

/**
 * The company wiki's storage (plan/phase-brain-wiki.md §3.2). Writes run on the admin pool (the
 * compiler, the admin tools); reads run on whatever handle the caller passes (members read through
 * RLS). A page change is always: page row + one append-only revision + its citations replaced.
 *
 * Sealed at rest (W5, ./seal.ts): title, index line and body of pages and revisions are written
 * sealed and opened here on every read, so everything above this file sees plaintext only. Lexical
 * recall therefore runs over the opened index lines (lexicalCandidates), not over a stored tsvector.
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

/** A page row as stored (title, index line and body sealed). */
type PageRow = StoredPage

const pageRef = (id: string): WikiSealedRow => ({ table: 'brain_wiki_page', id })
const revisionRef = (id: string): WikiSealedRow => ({ table: 'brain_wiki_revision', id })

async function openPage(db: AppDatabase, row: PageRow): Promise<StoredPage> {
  const ref = pageRef(row.id)
  return {
    ...row,
    title: await openWikiValue(db, ref, 'title', row.title),
    indexLine: await openWikiValue(db, ref, 'index_line', row.indexLine),
    body: await openWikiValue(db, ref, 'body', row.body),
  }
}

async function openPages(db: AppDatabase, rows: PageRow[]): Promise<StoredPage[]> {
  const out: StoredPage[] = []
  for (const r of rows) out.push(await openPage(db, r))
  return out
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

export async function livePages(db: AppDatabase, where?: { slugs?: string[]; entityKeys?: string[]; ids?: string[] }): Promise<StoredPage[]> {
  if (where?.slugs && where.slugs.length === 0) return []
  if (where?.ids && where.ids.length === 0) return []
  if (where?.entityKeys && where.entityKeys.length === 0) return []
  const rows = (await db
    .select(pageCols)
    .from(brainWikiPage)
    .where(
      and(
        isNull(brainWikiPage.deletedAt),
        where?.slugs ? inArray(brainWikiPage.slug, where.slugs) : undefined,
        where?.entityKeys ? inArray(brainWikiPage.entityKey, where.entityKeys) : undefined,
        where?.ids ? inArray(brainWikiPage.id, where.ids) : undefined,
      ),
    )
    .orderBy(asc(brainWikiPage.slug))) as PageRow[]
  return openPages(db, rows)
}

export async function pageBySlugAny(db: AppDatabase, slug: string): Promise<StoredPage | null> {
  const [row] = await db.select(pageCols).from(brainWikiPage).where(eq(brainWikiPage.slug, slug)).limit(1)
  return row ? openPage(db, row as PageRow) : null
}

export async function liveSlugs(db: AppDatabase): Promise<Set<string>> {
  const rows = await db.select({ slug: brainWikiPage.slug }).from(brainWikiPage).where(isNull(brainWikiPage.deletedAt))
  return new Set(rows.map((r) => r.slug))
}

/** Live pages with a section citing this intake item. */
export async function pagesCiting(db: AppDatabase, itemId: string): Promise<StoredPage[]> {
  const rows = (await db
    .selectDistinct(pageCols)
    .from(brainWikiPage)
    .innerJoin(brainWikiCitation, eq(brainWikiCitation.pageId, brainWikiPage.id))
    .where(and(eq(brainWikiCitation.brainItemId, itemId), isNull(brainWikiPage.deletedAt)))) as PageRow[]
  return openPages(db, rows)
}

/**
 * Lexical recall over the index (plan §4.1 step 1): pages whose title or index line share words
 * with the item's title and opening text, best first. Candidates only — Clef decides.
 *
 * Titles and index lines are sealed at rest (W5), so no tsvector can be stored or indexed over
 * them. At company scale (hundreds of pages) the live lines are opened here and ranked by
 * Postgres's own full-text functions over the opened text passed as a query parameter — the same
 * `simple` config, OR-query and ts_rank as before sealing; nothing plain is written. (W4's
 * brain.wiki_search with embeddings is the path once the index outgrows this.)
 */
export async function lexicalCandidates(db: AppDatabase, text: string, limit: number): Promise<StoredPage[]> {
  const pages = await livePages(db)
  return (await rankOpened(db, pages.map((p) => `${p.title} ${p.indexLine}`), text))
    .map((r) => ({ page: pages[r.n]!, rank: r.rank }))
    .sort((a, b) => b.rank - a.rank || a.page.slug.localeCompare(b.page.slug))
    .slice(0, limit)
    .map((r) => r.page)
}

/**
 * Ranks opened (decrypted) texts against `text` with Postgres's full-text functions, the texts
 * passed as a query parameter (`simple` config, OR-joined plainto query, ts_rank): the only way to
 * rank sealed wiki text lexically — nothing plain is stored or indexed. Returns the matching texts'
 * positions (0-based) with their rank, unordered. Used by recall (title + index line) and by
 * brain.wiki_search (title + index line + body).
 */
export async function rankOpened(db: AppDatabase, docs: readonly string[], text: string): Promise<{ n: number; rank: number }[]> {
  if (docs.length === 0) return []
  const query = text.slice(0, 2_000)
  const ranked = await db.execute<{ n: number; rank: number }>(sql`
    select t.n::int as n, ts_rank(to_tsvector('simple', t.d), q.q) as rank
    from jsonb_array_elements_text(${JSON.stringify(docs)}::jsonb) with ordinality as t(d, n),
         (select nullif(replace(plainto_tsquery('simple', ${query})::text, '&', '|'), '')::tsquery as q) as q
    where to_tsvector('simple', t.d) @@ q.q`)
  return [...ranked].map((r) => ({ n: Number(r.n) - 1, rank: Number(r.rank) }))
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
  const pageId = existing?.id ?? randomUUID()
  const ref = pageRef(pageId)
  const fields = {
    kind: w.kind,
    title: await sealWikiValue(db, ref, 'title', w.title),
    indexLine: await sealWikiValue(db, ref, 'index_line', w.indexLine),
    body: await sealWikiValue(db, ref, 'body', w.body),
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
        .values({ ...fields, id: pageId, slug: w.slug, version: 1 })
        .returning(pageCols)
  const stored: StoredPage = { ...(page as PageRow), title: w.title, indexLine: w.indexLine, body: w.body }
  const revId = randomUUID()
  await db.insert(brainWikiRevision).values({
    id: revId,
    pageId: stored.id,
    version: stored.version,
    title: await sealWikiValue(db, revisionRef(revId), 'title', w.title),
    indexLine: await sealWikiValue(db, revisionRef(revId), 'index_line', w.indexLine),
    body: await sealWikiValue(db, revisionRef(revId), 'body', w.body),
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
  const revId = randomUUID()
  await db.insert(brainWikiRevision).values({
    id: revId,
    pageId: page.id,
    version: row!.version,
    title: await sealWikiValue(db, revisionRef(revId), 'title', page.title),
    indexLine: await sealWikiValue(db, revisionRef(revId), 'index_line', page.indexLine),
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

export type CitableItem = Pick<BrainItem, 'sourceModule' | 'sourceKind' | 'sourceId' | 'ownerUserId' | 'title' | 'text' | 'ref' | 'occurredAt'> & { id: string; version: number }

/** Of these intake items, the ones still live and shared with the whole company, title and text opened (sealed at rest, W1b). */
export async function citableItems(db: AppDatabase, all: readonly string[]): Promise<Map<string, CitableItem>> {
  // Code-built pages cite `profile:<id>` / `org-chart`, never an intake item.
  const ids = all.filter((id) => UUID.test(id))
  if (ids.length === 0) return new Map()
  const rows = await db
    .select({
      id: brainItem.id,
      version: brainItem.version,
      sourceModule: brainItem.sourceModule,
      sourceKind: brainItem.sourceKind,
      sourceId: brainItem.sourceId,
      ownerUserId: brainItem.ownerUserId,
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
      sourceModule: r.sourceModule,
      sourceKind: r.sourceKind,
      sourceId: r.sourceId,
      ownerUserId: r.ownerUserId,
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
  const rows = await db
    .select({
      id: brainWikiPage.id,
      slug: brainWikiPage.slug,
      kind: brainWikiPage.kind,
      title: brainWikiPage.title,
      indexLine: brainWikiPage.indexLine,
      sourceCount: brainWikiPage.sourceCount,
      updatedAt: brainWikiPage.updatedAt,
    })
    .from(brainWikiPage)
    .where(isNull(brainWikiPage.deletedAt))
  const out: WikiIndexEntry[] = []
  for (const { id, ...r } of rows) {
    out.push({ ...r, title: await openWikiValue(db, pageRef(id), 'title', r.title), indexLine: await openWikiValue(db, pageRef(id), 'index_line', r.indexLine) })
  }
  return out
}

export async function history(db: AppDatabase, slug: string): Promise<WikiRevisionView[] | null> {
  const page = await pageBySlugAny(db, slug)
  if (!page) return null
  const rows = await db.select().from(brainWikiRevision).where(eq(brainWikiRevision.pageId, page.id)).orderBy(desc(brainWikiRevision.version))
  const out: WikiRevisionView[] = []
  for (const r of rows) out.push(await openRevision(db, r))
  return out
}

async function openRevision(db: AppDatabase, r: typeof brainWikiRevision.$inferSelect): Promise<WikiRevisionView> {
  const ref = revisionRef(r.id)
  return {
    version: r.version,
    cause: r.cause,
    deleted: r.deleted,
    title: await openWikiValue(db, ref, 'title', r.title),
    indexLine: await openWikiValue(db, ref, 'index_line', r.indexLine),
    body: await openWikiValue(db, ref, 'body', r.body),
    brainItemId: r.brainItemId,
    brainItemVersion: r.brainItemVersion,
    runId: r.runId,
    costUsd: r.costUsd,
    createdAt: r.createdAt,
  }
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
      // Queued again in the order things happened (the queue drains oldest updated_at first), so a
      // correction (W5) compiles after the sources of the page it corrects, as it did the first time.
      sql`update brain_item_consumer_state s set status = 'pending', processed_version = null, attempts = 0, error = null, updated_at = least(i.occurred_at, now()) from brain_item i where i.id = s.item_id and s.consumer = 'wiki' returning s.item_id`,
    )
    await appendLog(t, 'rebuild', `${pages.length} pages`, `requested by ${requestedBy}; ${requeued.length} items queued again`)
    return { removedPages: pages.length, requeuedItems: requeued.length }
  })
}

// ─── sealing old rows (W5) ───────────────────────────────────────────────────

const SEALED_PREFIX = '{"v":1,"'
const plainIn = (col: unknown) => and(sql`${col} <> ''`, sql`left(${col}, 8) <> ${SEALED_PREFIX}`)

/**
 * Seals title, index line and body of pages and revisions written before the wiki sealed at rest
 * (W3 stored them plain). Idempotent; runs first on the wiki tick. Returns how many rows it sealed.
 */
export async function sealPlainWiki(db: AppDatabase, batch = 200): Promise<number> {
  let sealed = 0
  for (;;) {
    const rows = await db
      .select({ id: brainWikiPage.id, title: brainWikiPage.title, indexLine: brainWikiPage.indexLine, body: brainWikiPage.body })
      .from(brainWikiPage)
      .where(or(plainIn(brainWikiPage.title), plainIn(brainWikiPage.indexLine), plainIn(brainWikiPage.body)))
      .limit(batch)
    for (const r of rows) {
      const ref = pageRef(r.id)
      await db
        .update(brainWikiPage)
        .set({
          title: isSealed(r.title) ? r.title : await sealWikiValue(db, ref, 'title', r.title),
          indexLine: isSealed(r.indexLine) ? r.indexLine : await sealWikiValue(db, ref, 'index_line', r.indexLine),
          body: isSealed(r.body) ? r.body : await sealWikiValue(db, ref, 'body', r.body),
        })
        .where(eq(brainWikiPage.id, r.id))
    }
    sealed += rows.length
    if (rows.length < batch) break
  }
  for (;;) {
    const rows = await db
      .select({ id: brainWikiRevision.id, title: brainWikiRevision.title, indexLine: brainWikiRevision.indexLine, body: brainWikiRevision.body })
      .from(brainWikiRevision)
      .where(or(plainIn(brainWikiRevision.title), plainIn(brainWikiRevision.indexLine), plainIn(brainWikiRevision.body)))
      .limit(batch)
    for (const r of rows) {
      const ref = revisionRef(r.id)
      await db
        .update(brainWikiRevision)
        .set({
          title: isSealed(r.title) ? r.title : await sealWikiValue(db, ref, 'title', r.title),
          indexLine: isSealed(r.indexLine) ? r.indexLine : await sealWikiValue(db, ref, 'index_line', r.indexLine),
          body: isSealed(r.body) ? r.body : await sealWikiValue(db, ref, 'body', r.body),
        })
        .where(eq(brainWikiRevision.id, r.id))
    }
    sealed += rows.length
    if (rows.length < batch) return sealed
  }
}

// ─── slug aliases (W5: a renamed person page) ────────────────────────────────

/** `oldSlug` now lives at `slug`; aliases that pointed at `oldSlug` follow; an alias for a slug that is a page again goes. */
export async function addAlias(db: AppDatabase, oldSlug: string, slug: string): Promise<void> {
  if (oldSlug === slug) return
  await db.update(brainWikiAlias).set({ slug }).where(eq(brainWikiAlias.slug, oldSlug))
  await db.delete(brainWikiAlias).where(eq(brainWikiAlias.oldSlug, slug))
  await db.insert(brainWikiAlias).values({ oldSlug, slug }).onConflictDoUpdate({ target: brainWikiAlias.oldSlug, set: { slug, createdAt: sql`now()` } })
}

/** Old slug → current slug, for every alias whose target is a live page. */
export async function liveAliases(db: AppDatabase): Promise<Map<string, string>> {
  const rows = await db
    .select({ oldSlug: brainWikiAlias.oldSlug, slug: brainWikiAlias.slug })
    .from(brainWikiAlias)
    .innerJoin(brainWikiPage, and(eq(brainWikiPage.slug, brainWikiAlias.slug), isNull(brainWikiPage.deletedAt)))
  return new Map(rows.map((r) => [r.oldSlug, r.slug]))
}

// ─── lint marks (W5) ─────────────────────────────────────────────────────────

/** Records `mark` once; true = this call recorded it (the thing it stands for has not been done yet). */
export async function markOnce(db: AppDatabase, mark: string, night: string): Promise<boolean> {
  const rows = await db.insert(brainWikiLintMark).values({ mark, night }).onConflictDoNothing().returning({ mark: brainWikiLintMark.mark })
  return rows.length === 1
}

export async function hasMark(db: AppDatabase, mark: string): Promise<boolean> {
  const [row] = await db.select({ mark: brainWikiLintMark.mark }).from(brainWikiLintMark).where(eq(brainWikiLintMark.mark, mark)).limit(1)
  return !!row
}

// ─── revert (W5, admin) ──────────────────────────────────────────────────────

export class WikiRevertError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WikiRevertError'
  }
}

/**
 * brain.wiki_revert: writes revision `version` of page `slug` again as a new revision (cause
 * `revert`). Refused when that revision removed the page, or when it cites a source that is no
 * longer live and shared with the whole company — a revert never brings back what a deletion or a
 * narrowed dial took out (plan §4.1 step 5).
 */
export async function revertPage(db: AppDatabase, slug: string, version: number, requestedBy: string, runId: string): Promise<StoredPage> {
  return db.transaction(async (tx) => {
    const t = tx as unknown as AppDatabase
    const page = await pageBySlugAny(t, slug)
    if (!page) throw new WikiRevertError(`No wiki page "${slug}".`)
    const [row] = await t
      .select()
      .from(brainWikiRevision)
      .where(and(eq(brainWikiRevision.pageId, page.id), eq(brainWikiRevision.version, version)))
      .limit(1)
    if (!row) throw new WikiRevertError(`Wiki page "${slug}" has no version ${version}.`)
    const rev = await openRevision(t, row)
    if (rev.deleted) throw new WikiRevertError(`Version ${version} of "${slug}" removed the page; there is nothing to restore.`)
    const cites = [...new Set(parsePage(rev.body).sections.flatMap((s) => s.cites).filter((id) => UUID.test(id)))]
    const live = await citableItems(t, cites)
    const gone = cites.filter((id) => !live.has(id))
    if (gone.length) throw new WikiRevertError(`Version ${version} of "${slug}" cites sources that were withdrawn since (${gone.join(', ')}); it cannot be restored.`)
    const stored = await writePage(t, {
      slug,
      kind: page.kind,
      title: rev.title,
      indexLine: rev.indexLine,
      body: rev.body,
      entityKey: page.entityKey,
      cause: 'revert',
      item: null,
      runId,
      costUsd: null,
    })
    await appendLog(t, 'revert', slug, `to version ${version} by ${requestedBy}`)
    return stored
  })
}

// ─── duplicate pages (2026-12-10) ────────────────────────────────────────────

/** The base slug a `freeSlug` suffix (`-2`, `-3`, …) was added to; the slug itself when it has none. */
export function slugBase(slug: string): string {
  return slug.replace(/-[0-9]+$/, '')
}

/**
 * Merges pages the same source item opened twice (before ingest reused the item's page): live pages
 * of one kind whose slugs share a base up to a `-N` suffix AND that cite at least one common item
 * are one page. Structure only — no text is compared. Per group the page with the most sources is
 * kept (ties: the newest); the others are deleted through deletePage (revision + log stay) and their
 * slugs become aliases of the kept page, so `[[links]]` keep resolving. Returns removed → kept slug.
 */
export async function mergeDuplicatePages(db: AppDatabase, runId: string): Promise<Map<string, string>> {
  const pages = await livePages(db)
  const byBase = new Map<string, StoredPage[]>()
  for (const p of pages) byBase.set(slugBase(p.slug), [...(byBase.get(slugBase(p.slug)) ?? []), p])
  const groups = [...byBase.values()].filter((g) => g.length > 1)
  const merged = new Map<string, string>()
  if (groups.length === 0) return merged
  const rows = await db
    .select({ pageId: brainWikiCitation.pageId, itemId: brainWikiCitation.brainItemId })
    .from(brainWikiCitation)
    .where(inArray(brainWikiCitation.pageId, groups.flat().map((p) => p.id)))
  const cites = new Map<string, Set<string>>()
  for (const r of rows) cites.set(r.pageId, (cites.get(r.pageId) ?? new Set<string>()).add(r.itemId))
  const overlap = (a: StoredPage, b: StoredPage) => a.kind === b.kind && [...(cites.get(a.id) ?? [])].some((i) => cites.get(b.id)?.has(i))

  for (const group of groups) {
    // Connected components under "cite a common item" (base ~ -2 ~ -3 is one page).
    const left = [...group]
    while (left.length) {
      const comp = [left.shift()!]
      for (let n = 0; n < comp.length; n += 1) {
        for (let m = left.length - 1; m >= 0; m -= 1) if (overlap(comp[n]!, left[m]!)) comp.push(...left.splice(m, 1))
      }
      if (comp.length < 2) continue
      comp.sort((a, b) => b.sourceCount - a.sourceCount || b.updatedAt.getTime() - a.updatedAt.getTime() || a.slug.localeCompare(b.slug))
      const [keep, ...drop] = comp
      for (const d of drop) {
        await deletePage(db, d, { cause: 'lint', item: null, runId, costUsd: null })
        await addAlias(db, d.slug, keep!.slug)
        await appendLog(db, 'lint', `merge ${d.slug}`, `duplicate of [[${keep!.slug}]] (same source items)`)
        merged.set(d.slug, keep!.slug)
      }
    }
  }
  return merged
}
