import type { WikiFileWorthyInput } from './decision-kinds'
import { randomUUID } from 'node:crypto'
import type { AppDatabase } from '$lib/server/db/context'
import { applySections, parseOutput, type WikiWriteRequest, type WikiWriteResult } from './compile'
import { parsePage, renderPage, slugPart, WikiValidationError } from './markdown'
import * as store from './store'

/**
 * Filing answers back (plan/phase-brain-wiki.md §4.2, W4) — `brain.wiki_file_answer`:
 *
 * 1. structure — every citation must be a live wiki page or a live intake item whose audience is
 *    the whole company; otherwise the filing is refused before any model runs. A cited page stands
 *    for the sources its sections cite;
 * 2. Clef — `brain.wiki_file_worthy`: is this durable company knowledge? (shadow, acted on);
 * 3. LLM — one write (gateway task `brain.wiki_file`) of a `topic` page citing only those sources,
 *    validated like the compiler's writes; slug `topic/<title>` (an existing topic page of that
 *    slug is updated: sections by anchor);
 * 4. store — revision cause `filed_answer`, citations, log line `query-filed`, one transaction.
 */

export type WikiFileCitation = { page: string } | { item: string }

export type WikiFileInput = { question: string; answer: string; citations: WikiFileCitation[] }

export type WikiFileDeps = {
  /** The admin pool (or a test transaction). */
  db: AppDatabase
  worthy(input: WikiFileWorthyInput): Promise<boolean>
  write(req: WikiWriteRequest): Promise<WikiWriteResult>
}

export type WikiFileResult = { filed: false; reason: 'not_durable' } | { filed: true; slug: string; created: boolean }

/** A filing the structure check refuses (no model was called). */
export class WikiFileRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WikiFileRefused'
  }
}

export async function fileAnswer(input: WikiFileInput, deps: WikiFileDeps): Promise<WikiFileResult> {
  const { db } = deps
  if (input.citations.length === 0) throw new WikiFileRefused('An answer is filed only with citations: name the wiki pages or sources it rests on.')

  // 1. structure
  const pageSlugs = input.citations.flatMap((c) => ('page' in c ? [c.page] : []))
  const itemIds = input.citations.flatMap((c) => ('item' in c ? [c.item] : []))
  const pages = await store.livePages(db, { slugs: [...new Set(pageSlugs)] })
  const missingPages = pageSlugs.filter((s) => !pages.some((p) => p.slug === s))
  if (missingPages.length) throw new WikiFileRefused(`Not wiki pages: ${missingPages.join(', ')}.`)
  const audiences = await store.itemAudiences(db, itemIds)
  const notCompany = itemIds.filter((id) => {
    const a = audiences.get(id)
    return !a || a.deleted || a.audience !== 'company'
  })
  if (notCompany.length) throw new WikiFileRefused(`Only sources shared with the whole company may be filed into the wiki; these are not: ${notCompany.join(', ')}.`)
  const viaPages = pages.flatMap((p) => parsePage(p.body).sections.flatMap((s) => s.cites))
  const sources = await store.citableItems(db, [...new Set([...itemIds, ...viaPages])])
  if (sources.size === 0) throw new WikiFileRefused('The cited pages rest on no live company source.')

  // 2. Clef
  if (!(await deps.worthy({ question: input.question, answer: input.answer, sources: [...sources.values()].map((s) => ({ title: s.title })) }))) {
    return { filed: false, reason: 'not_durable' }
  }

  // 3. LLM
  const schema = (await store.ensureSchema(db)).body
  const slugs = await store.liveSlugs(db)
  const res = await deps.write({
    mode: 'file',
    schema,
    page: { slug: null, kind: 'topic' },
    item: null,
    sources: [...sources.values()].map((s) => ({ id: s.id, title: s.title, text: s.text })),
    rewrite: [],
    removed: [],
    contradictions: [],
    slugs: [...slugs],
    cites: [...sources.keys()],
    answer: { question: input.question, answer: input.answer },
  })
  const out = parseOutput(res.output)
  if (!out.title) throw new WikiValidationError('A filed answer needs a title.')
  const slug = `topic/${slugPart(out.title)}`
  const existing = (await store.livePages(db, { slugs: [slug] }))[0] ?? null
  if (existing && existing.kind !== 'topic') throw new WikiValidationError(`${slug} exists and is not a topic page.`)
  const current = existing ? parsePage(existing.body).sections : []
  const live = existing ? await store.citableItems(db, current.flatMap((s) => s.cites)) : new Map()
  const sections = applySections(current, out, { slugs: new Set([...slugs, slug]), itemIds: new Set([...sources.keys(), ...live.keys()]) })
  if (sections.length === 0) throw new WikiValidationError('A filed answer wrote no section.')
  const title = existing?.title ?? out.title

  // 4. store
  const runId = randomUUID()
  await db.transaction(async (tx) => {
    const t = tx as unknown as AppDatabase
    await store.writePage(t, { slug, kind: 'topic', title, indexLine: out.index_line, body: renderPage(title, sections), entityKey: existing?.entityKey ?? null, cause: 'filed_answer', item: null, runId, costUsd: res.costUsd })
    await store.appendLog(t, 'query-filed', title, `${existing ? 'updated' : 'created'} ${slug}; ${sources.size} source${sources.size === 1 ? '' : 's'}`)
  })
  return { filed: true, slug, created: !existing }
}
