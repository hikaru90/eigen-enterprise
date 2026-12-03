import { sql } from 'drizzle-orm'
import { bigint, boolean, doublePrecision, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, vector } from 'drizzle-orm/pg-core'
import type { WikiLogOp, WikiPageKind, WikiRevisionCause } from '$lib/server/brain/wiki/types'
import { brainItem } from './brain-intake.schema'

/**
 * The company wiki (migration 0229, plan/phase-brain-wiki.md §3.2, W3): Karpathy's "LLM Wiki" at
 * company scope. Pages are compiled by the brain from company-audience intake items
 * (src/lib/server/brain/wiki/), each change an append-only revision; citations tie a page section
 * to the intake item (+ version) it was written from; the log is append-only; the schema page is
 * versioned. For the brain only (no app page). RLS (enable_rls.sql): every signed-in member reads;
 * only the compiler and the admin tools write, through the admin pool.
 */

export const brainWikiPage = pgTable(
  'brain_wiki_page',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** `<kind>/<name>`, e.g. `project/website-relaunch`; `company` for the overview. */
    slug: text('slug').notNull(),
    kind: text('kind').$type<WikiPageKind>().notNull(),
    title: text('title').notNull(),
    /** The page's one sentence in the index. */
    indexLine: text('index_line').notNull(),
    /** Markdown: `# title`, then `## Heading {#anchor}` sections each ending in a `Sources:` line. */
    body: text('body').notNull(),
    version: integer('version').notNull().default(1),
    /** What the page is about (`project:<id>`, `person:<userId>`, `role:<slug>` …); null = no entity. */
    entityKey: text('entity_key'),
    /** Distinct live intake items cited on the page. */
    sourceCount: integer('source_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    /** Removed from the wiki (its revisions stay; the slug can come back). */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('brain_wiki_page_slug_uidx').on(t.slug),
    uniqueIndex('brain_wiki_page_entity_uidx').on(t.entityKey).where(sql`"entity_key" IS NOT NULL AND "deleted_at" IS NULL`),
  ],
)

export const brainWikiRevision = pgTable(
  'brain_wiki_revision',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    pageId: uuid('page_id')
      .notNull()
      .references(() => brainWikiPage.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    title: text('title').notNull(),
    indexLine: text('index_line').notNull(),
    body: text('body').notNull(),
    /** This revision removed the page. */
    deleted: boolean('deleted').notNull().default(false),
    cause: text('cause').$type<WikiRevisionCause>().notNull(),
    /** The intake item whose version caused it (null: profile, rebuild …). Not a foreign key: history outlives the item. */
    brainItemId: uuid('brain_item_id'),
    brainItemVersion: bigint('brain_item_version', { mode: 'number' }),
    /** One compile run (one intake item, or one profile pass). */
    runId: uuid('run_id').notNull(),
    /** The gateway's reported cost of the model write behind this revision (null: no model, or not reported). */
    costUsd: doublePrecision('cost_usd'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('brain_wiki_revision_page_version_uidx').on(t.pageId, t.version), index('brain_wiki_revision_run_idx').on(t.runId)],
)

export const brainWikiCitation = pgTable(
  'brain_wiki_citation',
  {
    pageId: uuid('page_id')
      .notNull()
      .references(() => brainWikiPage.id, { onDelete: 'cascade' }),
    /** The section's anchor on the page. */
    anchor: text('anchor').notNull(),
    brainItemId: uuid('brain_item_id')
      .notNull()
      .references(() => brainItem.id, { onDelete: 'cascade' }),
    itemVersion: bigint('item_version', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'brain_wiki_citation_pk', columns: [t.pageId, t.anchor, t.brainItemId] }),
    index('brain_wiki_citation_item_idx').on(t.brainItemId),
  ],
)

export const brainWikiLog = pgTable(
  'brain_wiki_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
    op: text('op').$type<WikiLogOp>().notNull(),
    subject: text('subject').notNull(),
    detail: text('detail'),
  },
  (t) => [index('brain_wiki_log_at_idx').on(t.at)],
)

export const brainWikiSchema = pgTable('brain_wiki_schema', {
  version: integer('version').primaryKey(),
  body: text('body').notNull(),
  /** The admin who set it; null = the seeded default. */
  setBy: text('set_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/** Old slug → current slug (migration 0231, W5): a person page renamed keeps old [[links]] resolving until lint repairs them. */
export const brainWikiAlias = pgTable(
  'brain_wiki_alias',
  {
    oldSlug: text('old_slug').primaryKey(),
    slug: text('slug').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('brain_wiki_alias_slug_idx').on(t.slug)],
)

/** What the nightly lint did once (migration 0231, W5): `night:<date>`, `gap:<slug>:<gap>:v<version>`. Admin pool only. */
export const brainWikiLintMark = pgTable('brain_wiki_lint_mark', {
  mark: text('mark').primaryKey(),
  night: text('night').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * brain.wiki_search's vector arm (migration 0230, W4): one embedding per page, computed from the page
 * version in `pageVersion`. A page whose version moved on is stale until the wiki pass embeds it
 * again (search then finds it lexically only). Members read; the wiki pass writes (admin pool).
 */
export const brainWikiPageEmbedding = pgTable('brain_wiki_page_embedding', {
  pageId: uuid('page_id')
    .primaryKey()
    .references(() => brainWikiPage.id, { onDelete: 'cascade' }),
  pageVersion: integer('page_version').notNull(),
  embedding: vector('embedding', { dimensions: 1536 }).notNull(),
  embeddedAt: timestamp('embedded_at', { withTimezone: true }).defaultNow().notNull(),
})
