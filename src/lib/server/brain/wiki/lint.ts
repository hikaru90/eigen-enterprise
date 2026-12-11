import type { WikiContradiction, WikiDeservesPageInput, WikiGap, WikiGapInput } from './decision-kinds'
import { randomUUID } from 'node:crypto'
import type { BrainQueueItem } from '$lib/server/brain/intake/types'
import type { AppDatabase } from '$lib/server/db/context'
import { applySections, parseOutput, type WikiWriteRequest, type WikiWriteResult } from './compile'
import { GAP_QUESTION, GAP_QUESTION_TAG, loadGapQuestions } from './gap-questions'
import { pageLinks, parsePage, renderPage, WikiValidationError } from './markdown'
import * as store from './store'
import { COMPANY_PAGE_SLUG, WIKI_CODE_BUILT_KINDS, WIKI_NEW_PAGE_KINDS, type WikiNewPageKind, type WikiPageKind, type WikiSection } from './types'

/**
 * The wiki's nightly lint (plan/phase-brain-wiki.md §4.3, W5). Decision shape picks the engine:
 *
 * Structure (code, no model):
 * - orphan pages (no inbound [[link]]; the company overview is exempt) and hubs (≥ WIKI_HUB_MIN_INBOUND
 *   inbound links): recorded in the log only;
 * - broken links: a link to a renamed page (brain_wiki_alias) is repointed by code; any other is
 *   resolved below (a new page, or the section rewritten without it);
 * - sections without a live citation: cites of withdrawn sources are dropped; a section left with
 *   none is removed (a page left with none goes), one left with some is rewritten from them only —
 *   the safety net behind the compiler's forget (a deleted source leaves no trace);
 * - index drift: a page whose stored source count is not what its sections cite, or whose index
 *   line is empty, is written again (the count is recomputed on write).
 *
 * Jev (closed sets, shadow and acted on — see decision-kinds.ts):
 * - `brain.wiki_deserves_page` for a missing slug linked from ≥ 2 pages (and of a kind the brain may
 *   open) → the LLM writes it from the linking sections' sources;
 * - `brain.wiki_contradicts` (W3's kind, reused): for linked pages, is a section superseded or
 *   disputed by a newer source cited on the page linking it / linked from it;
 * - `brain.wiki_gap` (owner | outcome | status | none) for project, outcome, product and stakeholder
 *   pages → a normal question to the person who owns the page's newest source, asked through the
 *   questions module as the company owner, once per page and never to someone still owing an answer
 *   or asked enough this week (./gap-questions.ts; the wiki itself is never shown).
 *
 * LLM (gateway, mode `lint`): rewrites only the sections lint resolved, validated like every write
 * (compile.ts applySections) and stored as revisions with cause `lint`; one log line per finding.
 * Spend cap per night: once the model writes cost `spendCapUsd`, the remaining rewrites wait for the
 * next night. Code-built pages (person, role) are never written by lint except link repairs.
 */

export const WIKI_HUB_MIN_INBOUND = 5
export const WIKI_LINT_SPEND_CAP_USD = 1
/** Most (source, section) pairs one night asks `brain.wiki_contradicts` about. */
export const WIKI_LINT_MAX_CLAIMS = 60
const GAP_KINDS: readonly WikiPageKind[] = ['project', 'outcome', 'product', 'stakeholder']

export type WikiLintJev = {
  deservesPage(inputs: WikiDeservesPageInput[]): Promise<boolean[]>
  contradicts(item: BrainQueueItem, claims: { slug: string; anchor: string; heading: string; text: string }[]): Promise<WikiContradiction[]>
  gap(inputs: WikiGapInput[]): Promise<WikiGap[]>
}

export type WikiLintDeps = {
  /** The admin pool (or a test transaction). */
  db: AppDatabase
  jev: WikiLintJev
  write(req: WikiWriteRequest): Promise<WikiWriteResult>
  /** Puts a question to one person (questions.ask as the company owner). */
  ask(q: { toUserId: string; text: string; tags: string[] }): Promise<void>
  /** Who asks (the company owner): never asked themselves. */
  askerId: string | null
  /** The night this lint runs for (YYYY-MM-DD, company time): marks what was done once. */
  night: string
  spendCapUsd?: number
  now?: () => Date
}

export type WikiLintReport = {
  orphans: string[]
  hubs: string[]
  repairedLinks: string[]
  brokenLinks: string[]
  uncitedSections: string[]
  drift: string[]
  newPages: string[]
  contradictions: string[]
  questions: string[]
  written: string[]
  removed: string[]
  spentUsd: number
  capped: boolean
}

type Work = {
  page: store.StoredPage
  sections: WikiSection[]
  /** Sections to rewrite: a dropped withdrawn cite, or a contradiction. */
  rewrite: Set<string>
  /** Sections linking a slug that is no page (rewritten unless lint creates the page tonight). */
  linkFix: Set<string>
  removed: Set<string>
  contradictions: Map<string, Exclude<WikiContradiction, 'consistent'>>
  /** Extra sources a rewrite may rest on (a contradicting newer source). */
  extraSources: Set<string>
  /** Code changed something (a repaired link, a dropped cite, a removed section, drift). */
  dirty: boolean
}

type Planned = { page: store.StoredPage | null; slug: string; kind: WikiPageKind; title: string; indexLine: string; sections: WikiSection[]; entityKey: string | null; costUsd: number | null }

export async function lintWiki(deps: WikiLintDeps): Promise<WikiLintReport> {
  const { db } = deps
  const cap = deps.spendCapUsd ?? WIKI_LINT_SPEND_CAP_USD
  const runId = randomUUID()
  const report: WikiLintReport = { orphans: [], hubs: [], repairedLinks: [], brokenLinks: [], uncitedSections: [], drift: [], newPages: [], contradictions: [], questions: [], written: [], removed: [], spentUsd: 0, capped: false }
  const log: { subject: string; detail: string | null }[] = []

  const pages = await store.livePages(db)
  const slugs = new Set(pages.map((p) => p.slug))
  const aliases = await store.liveAliases(db)
  const parsed = new Map(pages.map((p) => [p.slug, parsePage(p.body).sections]))
  const allCites = [...new Set([...parsed.values()].flat().flatMap((s) => s.cites))]
  const live = await store.citableItems(db, allCites)
  const codeBuilt = (k: WikiPageKind) => WIKI_CODE_BUILT_KINDS.includes(k)

  const work = new Map<string, Work>()
  const workFor = (page: store.StoredPage): Work => {
    let w = work.get(page.slug)
    if (!w) {
      w = { page, sections: parsed.get(page.slug)!.map((s) => ({ ...s, cites: [...s.cites] })), rewrite: new Set(), linkFix: new Set(), removed: new Set(), contradictions: new Map(), extraSources: new Set(), dirty: false }
      work.set(page.slug, w)
    }
    return w
  }

  // ── structure: links (orphans, hubs, broken, renamed) ──
  const inbound = new Map<string, Set<string>>()
  const broken = new Map<string, { page: store.StoredPage; anchor: string }[]>()
  for (const page of pages) {
    for (const s of parsed.get(page.slug)!) {
      for (const target of pageLinks(s.text)) {
        const to = slugs.has(target) ? target : aliases.get(target)
        if (to && to !== target) {
          const w = workFor(page)
          const sec = w.sections.find((x) => x.anchor === s.anchor)!
          sec.text = sec.text.split(`[[${target}]]`).join(`[[${to}]]`)
          w.dirty = true
          report.repairedLinks.push(`${page.slug} → ${to}`)
          log.push({ subject: `link ${page.slug}`, detail: `[[${target}]] → [[${to}]] (renamed)` })
        }
        if (to) {
          if (to !== page.slug) inbound.set(to, (inbound.get(to) ?? new Set()).add(page.slug))
          continue
        }
        broken.set(target, [...(broken.get(target) ?? []), { page, anchor: s.anchor }])
      }
    }
  }
  for (const page of pages) {
    const n = inbound.get(page.slug)?.size ?? 0
    if (n === 0 && page.slug !== COMPANY_PAGE_SLUG) {
      report.orphans.push(page.slug)
      log.push({ subject: `orphan ${page.slug}`, detail: 'no page links it' })
    }
    if (n >= WIKI_HUB_MIN_INBOUND) {
      report.hubs.push(page.slug)
      log.push({ subject: `hub ${page.slug}`, detail: `${n} pages link it` })
    }
  }

  // ── structure: sections without a live citation; index drift ──
  for (const page of pages) {
    if (codeBuilt(page.kind)) continue
    const sections = parsed.get(page.slug)!
    for (const s of sections) {
      const keep = s.cites.filter((id) => live.has(id))
      if (keep.length === s.cites.length) continue
      const w = workFor(page)
      const sec = w.sections.find((x) => x.anchor === s.anchor)!
      w.dirty = true
      report.uncitedSections.push(`${page.slug}#${s.anchor}`)
      if (keep.length === 0) {
        w.sections = w.sections.filter((x) => x.anchor !== s.anchor)
        w.removed.add(s.anchor)
        log.push({ subject: `uncited ${page.slug}#${s.anchor}`, detail: 'no live source left; section removed' })
      } else {
        sec.cites = keep
        w.rewrite.add(s.anchor)
        log.push({ subject: `uncited ${page.slug}#${s.anchor}`, detail: 'a withdrawn source dropped; rewritten from the rest' })
      }
    }
    const cited = new Set(sections.flatMap((s) => s.cites)).size
    if (page.sourceCount !== cited || page.indexLine.trim() === '') {
      workFor(page).dirty = true
      report.drift.push(page.slug)
      log.push({ subject: `drift ${page.slug}`, detail: `index entry out of date (${page.sourceCount} sources listed, ${cited} cited)` })
    }
  }

  // ── Jev: missing pages (deserves a page?) ──
  const eligible = [...broken.entries()].filter(([target, from]) => {
    const kind = target.split('/')[0] as WikiNewPageKind
    return target.includes('/') && WIKI_NEW_PAGE_KINDS.includes(kind) && new Set(from.map((f) => f.page.slug)).size >= 2
  })
  const deserving = new Set<string>()
  if (eligible.length) {
    const inputs: WikiDeservesPageInput[] = eligible.map(([slug, from]) => ({
      slug,
      mentions: from.map((f) => {
        const s = parsed.get(f.page.slug)!.find((x) => x.anchor === f.anchor)!
        return { slug: f.page.slug, heading: s.heading, text: s.text }
      }),
    }))
    const answers = await deps.jev.deservesPage(inputs)
    if (answers.length !== inputs.length) throw new Error('brain.wiki_deserves_page answered a different number of subjects than asked.')
    eligible.forEach(([slug], n) => answers[n] && deserving.add(slug))
  }

  // ── Jev: contradictions / stale claims across linked pages (brain.wiki_contradicts) ──
  const pairs: { source: string; page: store.StoredPage; s: WikiSection }[] = []
  const linked = new Map<string, Set<string>>()
  for (const [to, from] of inbound) for (const f of from) {
    linked.set(to, (linked.get(to) ?? new Set()).add(f))
    linked.set(f, (linked.get(f) ?? new Set()).add(to))
  }
  const bySlug = new Map(pages.map((p) => [p.slug, p]))
  for (const page of pages) {
    if (codeBuilt(page.kind)) continue
    for (const s of parsed.get(page.slug)!) {
      const own = s.cites.filter((id) => live.has(id))
      if (own.length === 0) continue
      const newest = Math.max(...own.map((id) => live.get(id)!.occurredAt.getTime()))
      const near = new Set<string>()
      for (const other of linked.get(page.slug) ?? []) {
        const op = bySlug.get(other)
        if (!op || codeBuilt(op.kind)) continue
        for (const x of parsed.get(other)!) for (const id of x.cites) if (live.has(id) && !s.cites.includes(id) && live.get(id)!.occurredAt.getTime() > newest) near.add(id)
      }
      for (const source of near) pairs.push({ source, page, s })
    }
  }
  const asked = pairs.slice(0, WIKI_LINT_MAX_CLAIMS)
  const bySource = new Map<string, typeof asked>()
  for (const p of asked) bySource.set(p.source, [...(bySource.get(p.source) ?? []), p])
  for (const [source, claims] of bySource) {
    const item = live.get(source)!
    const asItem: BrainQueueItem = { ...item, audience: { kind: 'company' }, deleted: false }
    const verdicts = await deps.jev.contradicts(asItem, claims.map((c) => ({ slug: c.page.slug, anchor: c.s.anchor, heading: c.s.heading, text: c.s.text })))
    if (verdicts.length !== claims.length) throw new Error('brain.wiki_contradicts answered a different number of claims than asked.')
    claims.forEach((c, n) => {
      const v = verdicts[n]!
      if (v === 'consistent') return
      const w = workFor(c.page)
      if (!w.sections.some((x) => x.anchor === c.s.anchor) || w.contradictions.has(c.s.anchor)) return
      w.contradictions.set(c.s.anchor, v)
      w.rewrite.add(c.s.anchor)
      w.extraSources.add(source)
      report.contradictions.push(`${c.page.slug}#${c.s.anchor}`)
      log.push({ subject: `${v === 'supersedes' ? 'stale' : 'contradiction'} ${c.page.slug}#${c.s.anchor}`, detail: `${v} by a newer source` })
    })
  }

  // ── Jev: data gaps → a question to the owner (once per page, few per person: ./gap-questions.ts) ──
  const book = await loadGapQuestions(db, deps.askerId, deps.now ? deps.now() : new Date())
  const gapMark = (slug: string, gap: string) => `gap:${slug}:${gap}`
  // The title is marked too (no migration: the lint's own mark table): a deleted question takes its
  // text out of the book, the mark keeps it asked — a page of the same title is not asked again.
  const titleMark = (title: string) => `gap-title:${title.replace(/\s+/g, ' ').trim()}`
  const askedTitle = async (title: string) => book.askedAbout(title) || (await store.hasMark(db, titleMark(title)))
  const gapPages: store.StoredPage[] = []
  for (const p of pages) {
    if (!GAP_KINDS.includes(p.kind) || (await askedTitle(p.title))) continue
    const marks = await Promise.all(Object.keys(GAP_QUESTION).map((gap) => store.hasMark(db, gapMark(p.slug, gap))))
    if (!marks.includes(true)) gapPages.push(p)
  }
  if (gapPages.length) {
    const inputs = gapPages.map((p) => ({ slug: p.slug, kind: p.kind, title: p.title, sections: parsed.get(p.slug)!.map((s) => ({ heading: s.heading, text: s.text })) }))
    const gaps = await deps.jev.gap(inputs)
    if (gaps.length !== inputs.length) throw new Error('brain.wiki_gap answered a different number of pages than asked.')
    for (const [n, page] of gapPages.entries()) {
      const gap = gaps[n]!
      if (gap === 'none') continue
      // The page's owner: whoever owns its newest live source (structure, from the intake).
      const owned = parsed.get(page.slug)!.flatMap((s) => s.cites).map((id) => live.get(id)).filter((i): i is store.CitableItem => !!i && !!i.ownerUserId)
      const target = owned.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())[0]?.ownerUserId ?? null
      if (!target || target === deps.askerId) {
        log.push({ subject: `gap ${page.slug}: ${gap}`, detail: 'no one to ask' })
        continue
      }
      // Asked about tonight already under a page of the same title, or this person has enough to answer: a later night.
      if ((await askedTitle(page.title)) || !book.mayAsk(target)) continue
      await deps.ask({ toUserId: target, text: GAP_QUESTION[gap](page.title), tags: [GAP_QUESTION_TAG] })
      book.asked(target, page.title)
      await store.markOnce(db, gapMark(page.slug, gap), deps.night)
      await store.markOnce(db, titleMark(page.title), deps.night)
      report.questions.push(`${page.slug}: ${gap}`)
      log.push({ subject: `gap ${page.slug}: ${gap}`, detail: `asked ${target}` })
    }
  }

  // ── broken links not repaired: a new page, or the linking sections rewritten without the link ──
  for (const [target, from] of broken) {
    if (deserving.has(target)) continue
    report.brokenLinks.push(target)
    for (const f of from) {
      if (codeBuilt(f.page.kind)) continue
      const w = workFor(f.page)
      if (!w.sections.some((x) => x.anchor === f.anchor)) continue
      w.linkFix.add(f.anchor)
      log.push({ subject: `broken-link ${f.page.slug}#${f.anchor}`, detail: `[[${target}]] is no page; rewritten without it` })
    }
  }

  // ── LLM: write what lint resolved, under the night's spend cap ──
  const schema = (await store.ensureSchema(db)).body
  const planned: Planned[] = []
  const created = new Set<string>()
  const overCap = () => report.spentUsd >= cap
  for (const target of deserving) {
    if (overCap()) break
    const from = broken.get(target)!
    const sourceIds = [...new Set(from.flatMap((f) => parsed.get(f.page.slug)!.find((x) => x.anchor === f.anchor)!.cites).filter((id) => live.has(id)))]
    if (sourceIds.length === 0) continue
    const kind = target.split('/')[0] as WikiNewPageKind
    const res = await deps.write({
      mode: 'lint',
      schema,
      page: { slug: null, kind },
      item: null,
      sources: sourceIds.map((id) => live.get(id)!).map((x) => ({ id: x.id, title: x.title, text: x.text })),
      rewrite: [],
      removed: [],
      contradictions: [],
      slugs: [...slugs, target],
      cites: sourceIds,
    })
    report.spentUsd += res.costUsd ?? 0
    const out = parseOutput(res.output)
    if (!out.title) throw new WikiValidationError('A new page needs a title.')
    const sections = applySections([], out, { slugs: new Set([...slugs, target]), itemIds: new Set(sourceIds) })
    planned.push({ page: null, slug: target, kind, title: out.title, indexLine: out.index_line, sections, entityKey: null, costUsd: res.costUsd })
    created.add(target)
    report.newPages.push(target)
    log.push({ subject: `new-page ${target}`, detail: `linked from ${[...new Set(from.map((f) => f.page.slug))].join(', ')}` })
  }
  const linkable = new Set([...slugs, ...created])
  for (const w of work.values()) {
    const has = (a: string) => w.sections.some((s) => s.anchor === a)
    const stillBroken = (a: string) => pageLinks(w.sections.find((s) => s.anchor === a)!.text).some((l) => !linkable.has(l))
    const needed = [...new Set([...[...w.rewrite].filter(has), ...[...w.linkFix].filter((a) => has(a) && stillBroken(a))])]
    if (needed.length === 0 || w.sections.length === 0) {
      if (w.dirty) planned.push({ page: w.page, slug: w.page.slug, kind: w.page.kind, title: w.page.title, indexLine: w.page.indexLine, sections: w.sections, entityKey: w.page.entityKey, costUsd: null })
      continue
    }
    // Over the cap: the page waits for the next night whole (a half-applied page could keep text a
    // withdrawn source wrote; the compiler's forget handles deletions meanwhile).
    if (overCap()) {
      report.capped = true
      continue
    }
    const sourceIds = [...new Set([...w.sections.filter((s) => needed.includes(s.anchor)).flatMap((s) => s.cites), ...w.extraSources].filter((id) => live.has(id)))]
    const allowed = new Set([...w.sections.flatMap((s) => s.cites).filter((id) => live.has(id)), ...w.extraSources])
    const res = await deps.write({
      mode: 'lint',
      schema,
      page: { slug: w.page.slug, kind: w.page.kind, title: w.page.title, indexLine: w.page.indexLine, sections: w.sections },
      item: null,
      sources: sourceIds.map((id) => live.get(id)!).map((x) => ({ id: x.id, title: x.title, text: x.text })),
      rewrite: needed,
      removed: [...w.removed],
      contradictions: [...w.contradictions].filter(([a]) => needed.includes(a)).map(([anchor, verdict]) => ({ anchor, verdict })),
      slugs: [...linkable],
      cites: [...allowed],
    })
    report.spentUsd += res.costUsd ?? 0
    const out = parseOutput(res.output)
    const stray = [...new Set([...out.sections.map((s) => s.anchor), ...out.remove])].filter((a) => !needed.includes(a))
    if (stray.length) throw new WikiValidationError(`Lint may only rewrite ${needed.join(', ')} on ${w.page.slug}; the model also wrote ${stray.join(', ')}.`)
    const sections = applySections(w.sections, out, { slugs: linkable, itemIds: allowed })
    planned.push({ page: w.page, slug: w.page.slug, kind: w.page.kind, title: w.page.title, indexLine: out.index_line, sections, entityKey: w.page.entityKey, costUsd: res.costUsd })
  }
  if (created.size < deserving.size) report.capped = true

  await db.transaction(async (tx) => {
    const t = tx as unknown as AppDatabase
    for (const p of planned) {
      if (p.sections.length === 0) {
        if (p.page) {
          await store.deletePage(t, p.page, { cause: 'lint', item: null, runId, costUsd: p.costUsd })
          report.removed.push(p.slug)
        }
        continue
      }
      await store.writePage(t, { slug: p.slug, kind: p.kind, title: p.title, indexLine: p.indexLine, body: renderPage(p.title, p.sections), entityKey: p.entityKey, cause: 'lint', item: null, runId, costUsd: p.costUsd })
      report.written.push(p.slug)
    }
    for (const l of log) await store.appendLog(t, 'lint', l.subject, l.detail)
    await store.appendLog(
      t,
      'lint',
      `night ${deps.night}`,
      `${report.written.length} written, ${report.removed.length} removed, ${report.newPages.length} new, ${report.questions.length} asked, $${report.spentUsd.toFixed(4)}${report.capped ? ' (spend cap reached)' : ''}`,
    )
  })
  return report
}
