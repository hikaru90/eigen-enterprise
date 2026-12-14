import type { DedupePair } from '$lib/server/brain/graph/dedupe'
import type { EntityDetail, EntitySummary } from '$lib/server/brain/graph/read'
import type { CompanyEvidence } from '$lib/server/brain/graph/search'
import type { BrainEmbeddingMap, BrainGraphMap } from '$lib/server/brain/overview'
import type { WikiSearchHit } from '$lib/server/brain/wiki/search'
import type { WikiIndex, WikiLogLine, WikiReadPage, WikiRevisionView } from '$lib/server/brain/wiki/types'

/**
 * Privacy mode on the company brain's reads (owner, 2026-12-14): what the brain stores stays as it
 * is (intake, the graph and the compiled wiki keep real names); what it SHOWS is masked. A hidden
 * member's brain entity reads "Hidden person" (and is left out of entity lists), their person page
 * is not there, and their name, sign-in address, the names the graph knows them by and their
 * person page's slug are replaced by "Hidden person" in every text a brain read returns (wiki
 * pages, the index, search hits, the log, history, evidence, activity, map labels).
 *
 * The replacement is exact: the identifiers the company holds for that member (structure, like a
 * redaction list), matched whole-word and case-insensitively — never a guess at who a text means.
 * No database here: `./brain-live.ts` gathers the identifiers.
 */

/** What the company knows a hidden member by, and where they appear in the brain. */
export type HiddenIdentity = {
  userId: string
  /** Name, sign-in address, the graph's label and aliases for them. */
  terms: readonly string[]
  /** Their brain entity (and any merged into it). */
  entityIds: readonly string[]
  /** Their person page (live), by slug and by id. */
  pageSlugs: readonly string[]
  pageIds: readonly string[]
}

export type BrainPrivacy = {
  readonly on: boolean
  /** Every identifier of a hidden member in this text replaced by "Hidden person". */
  text(s: string): string
  isHiddenEntity(entityId: string): boolean
  /** A hidden member's person page (by slug or id). */
  isHiddenPage(slugOrId: string): boolean
  readonly label: string
}

/** Shorter terms would hit ordinary words. */
const MIN_TERM = 3

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function brainPrivacy(hidden: readonly HiddenIdentity[], label: string): BrainPrivacy {
  const terms = [...new Set(hidden.flatMap((h) => [...h.terms, ...h.pageSlugs]).map((t) => t.trim()).filter((t) => t.length >= MIN_TERM))].sort(
    (a, b) => b.length - a.length,
  )
  const pattern = terms.length === 0 ? null : new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms.map(escape).join('|')})(?![\\p{L}\\p{N}])`, 'giu')
  const entities = new Set(hidden.flatMap((h) => h.entityIds))
  const pages = new Set(hidden.flatMap((h) => [...h.pageSlugs, ...h.pageIds]))
  return {
    on: true,
    label,
    text: (s) => (pattern === null ? s : s.replace(pattern, label)),
    isHiddenEntity: (id) => entities.has(id),
    isHiddenPage: (key) => pages.has(key),
  }
}

/** Privacy mode off: every read is shown as stored. */
export const BRAIN_PRIVACY_OFF: BrainPrivacy = {
  on: false,
  label: '',
  text: (s) => s,
  isHiddenEntity: () => false,
  isHiddenPage: () => false,
}

// ─── the reads, masked ─────────────────────────────────────────────────────────

/** brain.search: the evidence text. */
export function maskEvidence(bp: BrainPrivacy, evidence: CompanyEvidence[]): CompanyEvidence[] {
  if (!bp.on) return evidence
  return evidence.map((e) => ({ ...e, text: bp.text(e.text) }))
}

/** brain.entity_list: a hidden member's entity is left out (a people list); other labels masked. */
export function maskEntityList(bp: BrainPrivacy, list: EntitySummary[]): EntitySummary[] {
  if (!bp.on) return list
  return list.filter((e) => !bp.isHiddenEntity(e.id)).map((e) => ({ ...e, label: bp.text(e.label) }))
}

/** brain.entity_get: a hidden member's entity reads "Hidden person" with no names; elsewhere their names are masked. */
export function maskEntityDetail(bp: BrainPrivacy, e: EntityDetail): EntityDetail {
  if (!bp.on) return e
  const hidden = bp.isHiddenEntity(e.id)
  return {
    ...e,
    label: hidden ? bp.label : bp.text(e.label),
    aliases: hidden ? [] : e.aliases.map(bp.text),
    activity: e.activity.map((a) => ({ ...a, actor: bp.text(a.actor), object: bp.text(a.object) })),
  }
}

/** brain.dedupe_status / brain.dedupe_suggestions (admins): the two labels. */
export function maskDedupePair(bp: BrainPrivacy, p: DedupePair): DedupePair {
  if (!bp.on) return p
  const label = (id: string, l: string) => (bp.isHiddenEntity(id) ? bp.label : bp.text(l))
  return { ...p, aLabel: label(p.entityA, p.aLabel), bLabel: label(p.entityB, p.bLabel) }
}

/** brain.graph_map: a hidden member's node stays (the links keep their shape) as "Hidden person". */
export function maskGraphMap(bp: BrainPrivacy, map: BrainGraphMap): BrainGraphMap {
  if (!bp.on) return map
  return { ...map, nodes: map.nodes.map((n) => ({ ...n, label: bp.isHiddenEntity(n.id) ? bp.label : bp.text(n.label) })) }
}

/** brain.embedding_map: a hidden member's entity point reads "Hidden person", their person page's point is gone, labels masked. */
export function maskEmbeddingMap(bp: BrainPrivacy, map: BrainEmbeddingMap): BrainEmbeddingMap {
  if (!bp.on) return map
  const points = map.points
    .filter((p) => !(p.layer === 'wiki' && bp.isHiddenPage(p.id)))
    .map((p) => ({ ...p, label: p.layer === 'entity' && bp.isHiddenEntity(p.id) ? bp.label : bp.text(p.label) }))
  return { ...map, points }
}

/** brain.wiki_index: a hidden member's person page is not listed; titles, lines and the markdown masked. */
export function maskWikiIndex(bp: BrainPrivacy, index: WikiIndex): WikiIndex {
  if (!bp.on) return index
  const groups = index.groups
    .map((g) => ({
      ...g,
      entries: g.entries.filter((e) => !bp.isHiddenPage(e.slug)).map((e) => ({ ...e, title: bp.text(e.title), indexLine: bp.text(e.indexLine) })),
    }))
    .filter((g) => g.entries.length > 0)
  const markdown = index.markdown
    .split('\n')
    .filter((line) => !linksHiddenPage(bp, line))
    .map(bp.text)
    .join('\n')
  return { ...index, groups, markdown, pages: groups.reduce((n, g) => n + g.entries.length, 0) }
}

/** An index line (`- [[slug]] · …`) of a hidden member's person page. */
function linksHiddenPage(bp: BrainPrivacy, line: string): boolean {
  const slug = /^- \[\[([^\]]+)\]\]/.exec(line)?.[1]
  return slug !== undefined && bp.isHiddenPage(slug)
}

/** brain.wiki_read: a hidden member's person page reads as absent; every other page masked. */
export function maskWikiPages(bp: BrainPrivacy, pages: WikiReadPage[]): WikiReadPage[] {
  if (!bp.on) return pages
  return pages
    .filter((p) => !bp.isHiddenPage(p.slug))
    .map((p) => ({
      ...p,
      title: bp.text(p.title),
      indexLine: bp.text(p.indexLine),
      body: bp.text(p.body),
      sections: p.sections.map((s) => ({ ...s, heading: bp.text(s.heading), sources: s.sources.map((src) => ({ ...src, title: bp.text(src.title) })) })),
    }))
}

/** brain.wiki_search: no hit on a hidden member's person page; titles and lines masked. */
export function maskWikiHits(bp: BrainPrivacy, hits: WikiSearchHit[]): WikiSearchHit[] {
  if (!bp.on) return hits
  return hits.filter((h) => !bp.isHiddenPage(h.slug)).map((h) => ({ ...h, title: bp.text(h.title), indexLine: bp.text(h.indexLine) }))
}

/** brain.wiki_log: subjects and details masked. */
export function maskWikiLog(bp: BrainPrivacy, lines: WikiLogLine[]): WikiLogLine[] {
  if (!bp.on) return lines
  return lines.map((l) => ({ ...l, subject: bp.text(l.subject), detail: l.detail === null ? null : bp.text(l.detail), line: bp.text(l.line) }))
}

/** brain.wiki_history: a hidden member's person page has none to show (null, as an unknown page); others masked. */
export function maskWikiHistory(bp: BrainPrivacy, slug: string, revisions: WikiRevisionView[] | null): WikiRevisionView[] | null {
  if (!bp.on || revisions === null) return revisions
  if (bp.isHiddenPage(slug)) return null
  return revisions.map((r) => ({ ...r, title: bp.text(r.title), indexLine: bp.text(r.indexLine), body: bp.text(r.body) }))
}
