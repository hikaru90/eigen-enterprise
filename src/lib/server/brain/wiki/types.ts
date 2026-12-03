import type { BrainQueueItem } from '$lib/server/brain/intake/types'

/**
 * The company wiki's vocabulary (plan/phase-brain-wiki.md §3.2, W3). Closed sets in code: the
 * decision kinds that choose among them are frozen at definition, so the schema page
 * (brain_wiki_schema) describes conventions but never adds a kind.
 */

export const WIKI_PAGE_KINDS = [
  'company',
  'project',
  'outcome',
  'stakeholder',
  'topic',
  'product',
  'role',
  'person',
  'source',
  'glossary',
] as const
export type WikiPageKind = (typeof WIKI_PAGE_KINDS)[number]

/**
 * The kinds the brain may open a new page of from an item (`brain.wiki_new_page`). Not here:
 * `company` (one overview page, always a candidate), `source` (`brain.wiki_source_page`), and
 * `role` / `person`, which code builds from the org chart and profiles only (§3.1: the wiki tracks
 * the work; people appear only as owners and role holders).
 */
export const WIKI_NEW_PAGE_KINDS = ['project', 'outcome', 'stakeholder', 'topic', 'product', 'glossary'] as const
export type WikiNewPageKind = (typeof WIKI_NEW_PAGE_KINDS)[number]

/** Kinds whose pages only code writes (never a model). */
export const WIKI_CODE_BUILT_KINDS: readonly WikiPageKind[] = ['role', 'person']

export const WIKI_REVISION_CAUSES = ['ingest', 'lint', 'correction', 'revert', 'rebuild', 'filed_answer', 'profile'] as const
export type WikiRevisionCause = (typeof WIKI_REVISION_CAUSES)[number]

export const WIKI_LOG_OPS = ['ingest', 'forget', 'profile', 'rebuild', 'schema', 'lint', 'correction', 'revert', 'query-filed'] as const
export type WikiLogOp = (typeof WIKI_LOG_OPS)[number]

/** The overview page's slug. */
export const COMPANY_PAGE_SLUG = 'company'

/** One section of a page as stored in its body. */
export type WikiSection = {
  anchor: string
  heading: string
  /** Markdown, no headings of level ≤ 2. */
  text: string
  /** Intake item ids this section cites. */
  cites: string[]
}

export type WikiPageView = {
  slug: string
  kind: WikiPageKind
  title: string
  indexLine: string
  body: string
  version: number
  entityKey: string | null
  sourceCount: number
  updatedAt: Date
}

export type WikiIndexEntry = Pick<WikiPageView, 'slug' | 'kind' | 'title' | 'indexLine' | 'sourceCount' | 'updatedAt'>

export type WikiIndex = {
  /** Every page's line, grouped by kind in WIKI_PAGE_KINDS order (empty kinds left out). */
  groups: { kind: WikiPageKind; entries: WikiIndexEntry[] }[]
  /** The index as the brain reads it: `## kind` then `- [[slug]] · title — line (updated, n sources)`. */
  markdown: string
  pages: number
}

export type WikiLogLine = { at: Date; op: WikiLogOp; subject: string; detail: string | null; line: string }

export type WikiRevisionView = {
  version: number
  cause: WikiRevisionCause
  deleted: boolean
  title: string
  indexLine: string
  body: string
  brainItemId: string | null
  brainItemVersion: number | null
  runId: string
  costUsd: number | null
  createdAt: Date
}

/** Turns item → entity keys (`project:<id>` …). The graph lane (W2) brings the real resolver. */
export type WikiEntityResolver = {
  entityKeys(item: BrainQueueItem): Promise<string[]>
}

/** An intake item a page section cites, as far as the reader may see it (W4: an answer cites the original). */
export type WikiCitedSource = {
  itemId: string
  sourceModule: string
  sourceKind: string
  sourceId: string
  /** The item version the section was written from. */
  citedVersion: number
  ref: string
  title: string
}

export type WikiReadSection = { anchor: string; heading: string; sources: WikiCitedSource[] }

/** A page as brain.wiki_read returns it: the page plus, per section, the sources it cites. */
export type WikiReadPage = WikiPageView & { sections: WikiReadSection[] }
