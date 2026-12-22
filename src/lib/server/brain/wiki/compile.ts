import type { WikiContradiction, WikiNewPageChoice, WikiPageCard } from './decision-kinds'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { BrainQueueItem } from '$lib/server/brain/intake/types'
import type { AppDatabase } from '$lib/server/db/context'
import { parsePage, renderPage, slugPart, validateSection, WikiValidationError } from './markdown'
import { buildPeoplePages, type WikiOrgPerson } from './people'
import * as store from './store'
import { COMPANY_PAGE_SLUG, WIKI_CODE_BUILT_KINDS, type WikiEntityResolver, type WikiPageKind, type WikiSection } from './types'

/**
 * The wiki's ingest compiler (plan/phase-brain-wiki.md §4.1, W3), one intake item at a time:
 *
 * 1. structure — candidate pages: pages bound to the item's entity keys (WikiEntityResolver), pages
 *    already citing it, the index lines lexical recall finds, and the company overview;
 * 2. Clef — `brain.wiki_touches` (per candidate, one batch), `brain.wiki_new_page` (closed set of
 *    kinds or none), `brain.wiki_source_page` (yes/no), `brain.wiki_contradicts` (per section of each
 *    touched page, one batch);
 * 3. LLM — ONE write per page (gateway task `brain.wiki_compile`): the affected sections and the
 *    index line, citing the item. It writes; it decides nothing;
 * 4. post-model code — validates structure, `[[links]]` (existing slugs or pages made in this run)
 *    and citations (only items it was given), then stores revision + citations + a log line, all in
 *    one transaction (a failed item leaves no partial page).
 *
 * Only items whose audience is the whole company ever reach a page (§3.1). Any other item, and a
 * deleted one, makes the compiler forget it: every section citing it is rewritten from its remaining
 * live sources, a section left without one is removed, and a page left without sections is removed.
 */

export type WikiClef = {
  touches(item: BrainQueueItem, pages: WikiPageCard[]): Promise<boolean[]>
  newPage(item: BrainQueueItem, nearby: { slug: string; indexLine: string }[]): Promise<WikiNewPageChoice>
  sourcePage(item: BrainQueueItem): Promise<boolean>
  contradicts(item: BrainQueueItem, claims: { slug: string; anchor: string; heading: string; text: string }[]): Promise<WikiContradiction[]>
}

export type WikiWriteRequest = {
  /**
   * `ingest`: fold the item in; `forget`: rewrite the named sections from their remaining sources
   * only; `lint` (W5): write exactly the sections in `rewrite` (or a new page) from `sources` only,
   * resolving `contradictions` and dropping links that are no page; `file` (W4): write a filed answer
   * (`answer`) as a topic page from `sources` only.
   */
  mode: 'ingest' | 'forget' | 'lint' | 'file'
  /** The conventions page (brain_wiki_schema). */
  schema: string
  page: { slug: string; kind: WikiPageKind; title: string; indexLine: string; sections: WikiSection[] } | { slug: null; kind: WikiPageKind }
  /** The item being ingested (ingest only). */
  item: { id: string; title: string; text: string; ref: string; occurredAt: string } | null
  /** forget / lint: the live sources the sections to rewrite may rest on. */
  sources: { id: string; title: string; text: string }[]
  /** forget: the sections to rewrite without the forgotten source; removed: sections already dropped. */
  rewrite: string[]
  removed: string[]
  /** ingest: sections a newer source contradicts, as Clef decided. */
  contradictions: { anchor: string; verdict: Exclude<WikiContradiction, 'consistent'> }[]
  /** Pages a `[[link]]` may point to. */
  slugs: string[]
  /** Item ids a section may cite. */
  cites: string[]
  /** file: the question and the answer the brain gave. */
  answer?: { question: string; answer: string }
}

export type WikiWriteResult = { output: unknown; costUsd: number | null }

export type WikiCompileDeps = {
  /** The admin pool (or a test transaction): the compiler writes past RLS. */
  db: AppDatabase
  resolver: WikiEntityResolver
  clef: WikiClef
  write(req: WikiWriteRequest): Promise<WikiWriteResult>
}

/** What the model returns for one page (post-model code validates every field). */
export const wikiWriteOutputSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    index_line: z.string().trim().min(1).max(400),
    sections: z.array(z.object({ anchor: z.string(), heading: z.string(), text: z.string(), cites: z.array(z.string()) }).strict()),
    remove: z.array(z.string()).default([]),
  })
  .strict()

export type CompileResult = { pages: string[]; removed: string[]; costUsd: number; skipped?: 'not-company' }

export const LEXICAL_CANDIDATES = 8

export async function compileItem(item: BrainQueueItem, deps: WikiCompileDeps): Promise<CompileResult> {
  if (!store.isCitable(item)) return forgetItem(item, deps)
  return ingestItem(item, deps)
}

// ─── ingest ──────────────────────────────────────────────────────────────────

type Planned = { slug: string; kind: WikiPageKind; title: string; indexLine: string; sections: WikiSection[]; entityKey: string | null; costUsd: number | null }

async function ingestItem(item: BrainQueueItem, deps: WikiCompileDeps): Promise<CompileResult> {
  const { db } = deps
  const runId = randomUUID()
  const schema = (await store.ensureSchema(db)).body
  const keys = await deps.resolver.entityKeys(item)

  const byKey = await store.livePages(db, { entityKeys: keys })
  const citing = await store.pagesCiting(db, item.id)
  const lexical = await store.lexicalCandidates(db, `${item.title}\n${item.text}`, LEXICAL_CANDIDATES)
  const corrected = await correctedPage(db, item)
  const [company] = await store.livePages(db, { slugs: [COMPANY_PAGE_SLUG] })
  const seen = new Map<string, store.StoredPage | null>()
  for (const p of [...corrected, ...byKey, ...citing, ...lexical]) if (!WIKI_CODE_BUILT_KINDS.includes(p.kind)) seen.set(p.slug, p)
  seen.set(COMPANY_PAGE_SLUG, company ?? null)

  const cards: WikiPageCard[] = [...seen.entries()].map(([slug, p]) =>
    p
      ? { slug, kind: p.kind, title: p.title, indexLine: p.indexLine, headings: parsePage(p.body).sections.map((s) => s.heading) }
      : { slug, kind: 'company', title: 'Company overview', indexLine: 'Not written yet: what the company does, its customers, products and projects.', headings: [] },
  )
  const touched = await deps.clef.touches(item, cards)
  if (touched.length !== cards.length) throw new Error('brain.wiki_touches answered a different number of pages than asked.')
  const newKind = await deps.clef.newPage(item, cards.map((c) => ({ slug: c.slug, indexLine: c.indexLine })))
  const wantsSource = await deps.clef.sourcePage(item)

  const touchedPages = cards.filter((_c, n) => touched[n])
  const claims = touchedPages.flatMap((c) => {
    const p = seen.get(c.slug)
    return p ? parsePage(p.body).sections.map((s) => ({ slug: c.slug, anchor: s.anchor, heading: s.heading, text: s.text })) : []
  })
  const verdicts = claims.length ? await deps.clef.contradicts(item, claims) : []
  if (verdicts.length !== claims.length) throw new Error('brain.wiki_contradicts answered a different number of claims than asked.')

  const slugs = await store.liveSlugs(db)
  const planned: Planned[] = []
  const itemView = { id: item.id, title: item.title, text: item.text, ref: item.ref, occurredAt: item.occurredAt.toISOString() }

  // New pages first, so the touched pages may link them ("a page created in the same run").
  const fresh: { kind: WikiPageKind; entityKey: string | null; slug?: string }[] = []
  if (newKind !== 'none') {
    // Clef decided a page of this kind is needed; which page is structure. A page bound to the
    // item's entity is reused (above: it is a candidate via byKey). Without an entity, the page is
    // bound to the item itself (`<kind>:item:<itemId>`), so the next version of the same item
    // updates that page instead of opening `-2`, `-3` — as does a page of this kind that already
    // cites the item (pages written before the item key existed).
    const key = keys.find((k) => k.startsWith(`${newKind}:`)) ?? null
    const bound = key ? byKey.find((p) => p.entityKey === key) : undefined
    if (!bound) {
      const own = key ? undefined : await pageFromItem(db, newKind, item.id, citing)
      if (own) {
        if (!touchedPages.some((c) => c.slug === own.slug)) touchedPages.push({ slug: own.slug, kind: own.kind, title: own.title, indexLine: own.indexLine, headings: [] })
        seen.set(own.slug, own)
      } else fresh.push({ kind: newKind, entityKey: key ?? itemPageKey(newKind, item.id) })
    }
  }
  if (wantsSource) {
    const [existing] = await store.livePages(db, { entityKeys: [`source:${item.id}`] })
    if (existing) {
      if (!seen.has(existing.slug)) touchedPages.push({ slug: existing.slug, kind: 'source', title: existing.title, indexLine: existing.indexLine, headings: [] })
      seen.set(existing.slug, existing)
    } else fresh.push({ kind: 'source', entityKey: `source:${item.id}`, slug: await freeSlug(db, `source/${slugPart(item.title)}`, slugs) })
  }

  for (const f of fresh) {
    const res = await deps.write({
      mode: 'ingest',
      schema,
      page: { slug: null, kind: f.kind },
      item: itemView,
      sources: [],
      rewrite: [],
      removed: [],
      contradictions: [],
      slugs: [...slugs],
      cites: [item.id],
    })
    const out = parseOutput(res.output)
    if (!out.title) throw new WikiValidationError('A new page needs a title.')
    const slug = f.slug ?? (await freeSlug(db, `${f.kind}/${slugPart(out.title)}`, slugs))
    const sections = applySections([], out, { slugs: new Set([...slugs, slug]), itemIds: new Set([item.id]) })
    slugs.add(slug)
    planned.push({ slug, kind: f.kind, title: out.title, indexLine: out.index_line, sections, entityKey: f.entityKey, costUsd: res.costUsd })
  }

  for (const card of touchedPages) {
    const p = seen.get(card.slug) ?? null
    const current = p ? parsePage(p.body).sections : []
    const live = await store.citableItems(db, current.flatMap((s) => s.cites))
    const allowed = new Set([item.id, ...live.keys()])
    const contradictions = claims
      .map((c, n) => ({ c, v: verdicts[n]! }))
      .filter(({ c, v }) => c.slug === card.slug && v !== 'consistent')
      .map(({ c, v }) => ({ anchor: c.anchor, verdict: v as Exclude<WikiContradiction, 'consistent'> }))
    const res = await deps.write({
      mode: 'ingest',
      schema,
      page: p
        ? { slug: p.slug, kind: p.kind, title: p.title, indexLine: p.indexLine, sections: current }
        : { slug: COMPANY_PAGE_SLUG, kind: 'company', title: 'Company overview', indexLine: card.indexLine, sections: [] },
      item: itemView,
      sources: [],
      rewrite: [],
      removed: [],
      contradictions,
      slugs: [...slugs],
      cites: [...allowed],
    })
    const out = parseOutput(res.output)
    const sections = applySections(current, out, { slugs, itemIds: allowed })
    const title = p?.title ?? (card.slug === COMPANY_PAGE_SLUG ? (out.title ?? 'Company overview') : card.title)
    planned.push({ slug: card.slug, kind: p?.kind ?? 'company', title, indexLine: out.index_line, sections, entityKey: p?.entityKey ?? null, costUsd: res.costUsd })
  }

  const written: string[] = []
  const removed: string[] = []
  await db.transaction(async (tx) => {
    const t = tx as unknown as AppDatabase
    for (const p of planned) {
      if (p.sections.length === 0) {
        const old = seen.get(p.slug)
        if (old) {
          await store.deletePage(t, old, { cause: 'ingest', item: { id: item.id, version: item.version }, runId, costUsd: p.costUsd })
          removed.push(p.slug)
        }
        continue
      }
      await store.writePage(t, {
        slug: p.slug,
        kind: p.kind,
        title: p.title,
        indexLine: p.indexLine,
        body: renderPage(p.title, p.sections),
        entityKey: p.entityKey,
        cause: 'ingest',
        item: { id: item.id, version: item.version },
        runId,
        costUsd: p.costUsd,
      })
      written.push(p.slug)
    }
    await store.appendLog(t, 'ingest', item.title, written.length || removed.length ? `pages: ${[...written, ...removed.map((s) => `-${s}`)].join(', ')}` : 'no page changed')
  })
  return { pages: written, removed, costUsd: sumCost(planned.map((p) => p.costUsd)) }
}

/**
 * A correction (W5, `brain.wiki_correct`) names the page it corrects (entityHints.wikiSlug, a
 * structured field the tool sets): that page is always a candidate — Clef still decides whether the
 * correction changes it (`brain.wiki_touches`) and which claim it supersedes (`brain.wiki_contradicts`).
 * A page renamed since resolves through its alias.
 */
async function correctedPage(db: AppDatabase, item: BrainQueueItem): Promise<store.StoredPage[]> {
  const slug = item.entityHints?.wikiSlug
  if (!slug) return []
  const direct = await store.livePages(db, { slugs: [slug] })
  if (direct.length) return direct
  const moved = (await store.liveAliases(db)).get(slug)
  return moved ? store.livePages(db, { slugs: [moved] }) : []
}

// ─── forget (deleted item, or one no longer shared with the whole company) ───

async function forgetItem(item: BrainQueueItem, deps: WikiCompileDeps): Promise<CompileResult> {
  const { db } = deps
  const pages = await store.pagesCiting(db, item.id)
  if (pages.length === 0) return { pages: [], removed: [], costUsd: 0, ...(item.deleted ? {} : { skipped: 'not-company' as const }) }
  const runId = randomUUID()
  const schema = (await store.ensureSchema(db)).body
  const slugs = await store.liveSlugs(db)
  type Change = { page: store.StoredPage; sections: WikiSection[]; indexLine: string; costUsd: number | null }
  const changes: Change[] = []
  for (const page of pages) {
    const current = parsePage(page.body).sections
    const live = await store.citableItems(db, current.flatMap((s) => s.cites).filter((id) => id !== item.id))
    const keep: WikiSection[] = []
    const rewrite: string[] = []
    const removed: string[] = []
    for (const s of current) {
      if (!s.cites.includes(item.id)) {
        keep.push(s)
        continue
      }
      const rest = s.cites.filter((id) => id !== item.id && live.has(id))
      if (rest.length === 0) removed.push(s.anchor)
      else {
        rewrite.push(s.anchor)
        keep.push({ ...s, cites: rest })
      }
    }
    if (keep.length === 0) {
      changes.push({ page, sections: [], indexLine: page.indexLine, costUsd: null })
      continue
    }
    const sourcesNeeded = new Set(keep.filter((s) => rewrite.includes(s.anchor)).flatMap((s) => s.cites))
    const res = await deps.write({
      mode: 'forget',
      schema,
      page: { slug: page.slug, kind: page.kind, title: page.title, indexLine: page.indexLine, sections: keep },
      item: null,
      sources: [...sourcesNeeded].map((id) => live.get(id)!).map((s) => ({ id: s.id, title: s.title, text: s.text })),
      rewrite,
      removed,
      contradictions: [],
      slugs: [...slugs],
      cites: [...live.keys()],
    })
    const out = parseOutput(res.output)
    const touchedAnchors = new Set([...out.sections.map((s) => s.anchor), ...out.remove])
    const stray = [...touchedAnchors].filter((a) => !rewrite.includes(a))
    if (stray.length) throw new WikiValidationError(`Forgetting may only rewrite ${rewrite.join(', ') || 'no section'}; the model also wrote ${stray.join(', ')}.`)
    const sections = applySections(keep, out, { slugs, itemIds: new Set(live.keys()) })
    changes.push({ page, sections, indexLine: out.index_line, costUsd: res.costUsd })
  }
  const written: string[] = []
  const removedPages: string[] = []
  await db.transaction(async (tx) => {
    const t = tx as unknown as AppDatabase
    for (const c of changes) {
      const w = { cause: 'ingest' as const, item: { id: item.id, version: item.version }, runId, costUsd: c.costUsd }
      if (c.sections.length === 0) {
        await store.deletePage(t, c.page, w)
        removedPages.push(c.page.slug)
      } else {
        await store.writePage(t, { ...w, slug: c.page.slug, kind: c.page.kind, title: c.page.title, indexLine: c.indexLine, body: renderPage(c.page.title, c.sections), entityKey: c.page.entityKey })
        written.push(c.page.slug)
      }
    }
    await store.appendLog(t, 'forget', item.title.trim() || `${item.sourceModule}/${item.sourceKind}/${item.sourceId}`, `${item.deleted ? 'deleted' : 'no longer shared with the company'}; pages: ${[...written, ...removedPages.map((s) => `-${s}`)].join(', ')}`)
  })
  return { pages: written, removed: removedPages, costUsd: sumCost(changes.map((c) => c.costUsd)) }
}

// ─── people (code only) ──────────────────────────────────────────────────────

/**
 * Brings role and person pages in line with the org chart and profiles (code only, no model):
 * creates what is missing, rewrites what changed (cause `profile`), removes pages whose person left
 * or whose role nobody holds any more.
 */
export async function syncPeoplePages(db: AppDatabase, people: readonly WikiOrgPerson[]): Promise<{ written: string[]; removed: string[] }> {
  const runId = randomUUID()
  const wanted = buildPeoplePages(people)
  const written: string[] = []
  const removed: string[] = []
  await db.transaction(async (tx) => {
    const t = tx as unknown as AppDatabase
    const existing = (await store.livePages(t)).filter((p) => p.kind === 'person' || p.kind === 'role')
    const byEntity = new Map(existing.map((p) => [p.entityKey, p]))
    const keep = new Set(wanted.map((w) => w.entityKey))
    const renamed: [string, string][] = []
    for (const page of existing) {
      const want = page.entityKey && keep.has(page.entityKey) ? wanted.find((w) => w.entityKey === page.entityKey)! : null
      if (want && want.slug === page.slug) continue
      await store.deletePage(t, page, { cause: 'profile', item: null, runId, costUsd: null })
      await store.appendLog(t, 'profile', page.title, want ? `renamed ${page.slug} → ${want.slug}` : `removed ${page.slug}`)
      // Same person or role under a new slug (a profile rename): old [[links]] keep resolving until lint repairs them (W5).
      if (want) renamed.push([page.slug, want.slug])
      removed.push(page.slug)
    }
    for (const w of wanted) {
      const old = byEntity.get(w.entityKey)
      if (old && old.slug === w.slug && old.body === w.body && old.indexLine === w.indexLine && old.title === w.title) continue
      await store.writePage(t, { ...w, cause: 'profile', item: null, runId, costUsd: null })
      await store.appendLog(t, 'profile', w.title, `${old && old.slug === w.slug ? 'updated' : 'created'} ${w.slug}`)
      written.push(w.slug)
    }
    for (const [from, to] of renamed) await store.addAlias(t, from, to)
  })
  return { written, removed }
}

// ─── helpers ─────────────────────────────────────────────────────────────────

export function parseOutput(output: unknown) {
  const parsed = wikiWriteOutputSchema.safeParse(output)
  if (!parsed.success) throw new WikiValidationError(`The wiki write is not the expected shape: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  return parsed.data
}

/** Merges the model's sections into the page: replaced by anchor, new ones appended, removals applied. Validates each written section. */
export function applySections(current: readonly WikiSection[], out: z.infer<typeof wikiWriteOutputSchema>, check: { slugs: ReadonlySet<string>; itemIds: ReadonlySet<string> }): WikiSection[] {
  const anchors = out.sections.map((s) => s.anchor)
  if (new Set(anchors).size !== anchors.length) throw new WikiValidationError('The wiki write names a section twice.')
  for (const s of out.sections) validateSection(s, check)
  const next = current.map((s) => out.sections.find((o) => o.anchor === s.anchor) ?? s)
  for (const s of out.sections) if (!current.some((c) => c.anchor === s.anchor)) next.push(s)
  return next.filter((s) => !out.remove.includes(s.anchor)).map((s) => ({ anchor: s.anchor, heading: s.heading.trim(), text: s.text.trim(), cites: [...new Set(s.cites)] }))
}

/** The entity key of a page of `kind` created from an item that names no entity of that kind. */
export function itemPageKey(kind: WikiPageKind, itemId: string): string {
  return `${kind}:item:${itemId}`
}

/** The live page of `kind` this item created (its item key) or already feeds (it cites the item). */
async function pageFromItem(db: AppDatabase, kind: WikiPageKind, itemId: string, citing: readonly store.StoredPage[]): Promise<store.StoredPage | undefined> {
  const [bound] = await store.livePages(db, { entityKeys: [itemPageKey(kind, itemId)] })
  return bound ?? citing.filter((p) => p.kind === kind).sort((a, b) => b.sourceCount - a.sourceCount || b.updatedAt.getTime() - a.updatedAt.getTime())[0]
}

export async function freeSlug(db: AppDatabase, base: string, taken: ReadonlySet<string>): Promise<string> {
  let slug = base
  for (let n = 2; taken.has(slug) || (await store.pageBySlugAny(db, slug))?.deletedAt === null; n += 1) slug = `${base}-${n}`
  return slug
}

export function sumCost(costs: (number | null)[]): number {
  return costs.reduce<number>((a, c) => a + (c ?? 0), 0)
}
